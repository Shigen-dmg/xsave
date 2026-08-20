import {
  apiError,
  isAllowedRequestOrigin,
  safeRangeHeader,
  takeRateLimit,
} from "@/lib/server/request-security";
import {
  resolveXMedia,
  safeVideoUrl,
  type ResolvedXMediaFormat,
  type XMediaFailureReason,
} from "@/lib/server/x-media";

const FILE_RATE_LIMIT = 24;
const RATE_LIMIT_WINDOW_MS = 60_000;
const VIDEO_HEADER_TIMEOUT_MS = 10_000;
const STATUS_ID_PATTERN = /^\d{1,20}$/;
const ALLOWED_QUERY_KEYS = new Set(["status", "video", "bitrate", "height"]);

interface FileSelector {
  bitrate: number;
  height: number;
  statusId: string;
  videoIndex: number;
}

function parseUnsignedInteger(
  value: string | null,
  maximum: number,
): number | null {
  if (value === null || !/^\d{1,10}$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= maximum
    ? parsed
    : null;
}

function parseSelector(url: URL): FileSelector | null {
  for (const key of url.searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key) || url.searchParams.getAll(key).length !== 1) {
      return null;
    }
  }

  const statusId = url.searchParams.get("status");
  const videoIndex = parseUnsignedInteger(url.searchParams.get("video"), 15);
  const bitrate = parseUnsignedInteger(url.searchParams.get("bitrate"), 100_000_000);
  const height = parseUnsignedInteger(url.searchParams.get("height"), 32_768);

  if (
    !statusId ||
    !STATUS_ID_PATTERN.test(statusId) ||
    videoIndex === null ||
    bitrate === null ||
    height === null
  ) {
    return null;
  }

  return { bitrate, height, statusId, videoIndex };
}

function selectFormat(
  formats: ResolvedXMediaFormat[],
  selector: FileSelector,
): ResolvedXMediaFormat | null {
  if (selector.bitrate === 0 && selector.height === 0) {
    return formats.length === 1 ? formats[0] : null;
  }

  const matches = formats.filter((format) => {
    const bitrateMatches =
      selector.bitrate === 0 || format.bitrate === selector.bitrate;
    const heightMatches =
      selector.height === 0 || format.height === selector.height;

    return bitrateMatches && heightMatches;
  });

  return matches[0] ?? null;
}

function metadataError(reason: XMediaFailureReason, headers: Headers): Response {
  if (reason === "restricted") {
    return apiError(
      403,
      "NOT_PUBLIC",
      "This content isn't publicly accessible.",
      headers,
    );
  }

  if (reason === "upstream_timeout") {
    return apiError(
      504,
      "PROCESSING_TIMEOUT",
      "Something went wrong while preparing this download. Please try again.",
      headers,
    );
  }

  if (reason === "upstream_error") {
    return apiError(
      502,
      "PROCESSING_ERROR",
      "Something went wrong while preparing this download. Please try again.",
      headers,
    );
  }

  return apiError(
    404,
    "MEDIA_UNAVAILABLE",
    "This video is no longer available. Please analyze the post again.",
    headers,
  );
}

function safeContentLength(value: string | null): string | null {
  return value && /^\d{1,20}$/.test(value) ? value : null;
}

function safeContentRange(value: string | null): string | null {
  return value && /^bytes (?:\d+-\d+|\*)\/(?:\d+|\*)$/.test(value)
    ? value
    : null;
}

function attachmentHeaders(
  upstream: Response,
  statusId: string,
  format: ResolvedXMediaFormat,
  rateLimitHeaders: Headers,
): Headers {
  const quality = format.quality.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "video";
  const headers = new Headers(rateLimitHeaders);
  const contentLength = safeContentLength(upstream.headers.get("Content-Length"));
  const contentRange = safeContentRange(upstream.headers.get("Content-Range"));

  headers.set("Cache-Control", "private, no-store");
  headers.set(
    "Content-Disposition",
    `attachment; filename="xsave-${statusId}-${quality}.mp4"`,
  );
  headers.set("Content-Type", "video/mp4");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");

  if (contentLength) {
    headers.set("Content-Length", contentLength);
  }

  if (contentRange) {
    headers.set("Content-Range", contentRange);
  }

  if (upstream.headers.get("Accept-Ranges")?.toLowerCase() === "bytes") {
    headers.set("Accept-Ranges", "bytes");
  }

  return headers;
}

export async function GET(request: Request): Promise<Response> {
  if (!isAllowedRequestOrigin(request)) {
    return apiError(403, "FORBIDDEN", "This request isn't allowed.");
  }

  const rateLimit = takeRateLimit(
    request,
    "file",
    FILE_RATE_LIMIT,
    RATE_LIMIT_WINDOW_MS,
  );

  if (!rateLimit.allowed) {
    return apiError(
      429,
      "RATE_LIMITED",
      "Too many downloads. Please try again shortly.",
      rateLimit.headers,
    );
  }

  let requestUrl: URL;

  try {
    requestUrl = new URL(request.url);
  } catch {
    return apiError(
      400,
      "INVALID_DOWNLOAD",
      "That download link is invalid.",
      rateLimit.headers,
    );
  }

  const selector = parseSelector(requestUrl);

  if (!selector) {
    return apiError(
      400,
      "INVALID_DOWNLOAD",
      "That download link is invalid.",
      rateLimit.headers,
    );
  }

  const range = safeRangeHeader(request.headers.get("Range"));

  if (!range.ok) {
    return apiError(
      416,
      "INVALID_RANGE",
      "That byte range isn't supported.",
      rateLimit.headers,
    );
  }

  const result = await resolveXMedia(selector.statusId);

  if (!result.ok) {
    return metadataError(result.reason, rateLimit.headers);
  }

  const video = result.media.videos[selector.videoIndex];
  const format = video ? selectFormat(video.formats, selector) : null;

  if (!format) {
    return apiError(
      404,
      "MEDIA_UNAVAILABLE",
      "This video is no longer available. Please analyze the post again.",
      rateLimit.headers,
    );
  }

  // Revalidate even cached provider data immediately before the only fetch that
  // can carry a large response body.
  const source = safeVideoUrl(format.sourceUrl);

  if (!source) {
    return apiError(
      502,
      "PROCESSING_ERROR",
      "Something went wrong while preparing this download. Please try again.",
      rateLimit.headers,
    );
  }

  const upstreamHeaders = new Headers({
    Accept: "video/mp4",
    "User-Agent": "XSave/1.0",
  });

  if (range.value !== null) {
    upstreamHeaders.set("Range", range.value);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VIDEO_HEADER_TIMEOUT_MS);
  let upstream: Response;

  try {
    upstream = await fetch(source.toString(), {
      headers: upstreamHeaders,
      redirect: "manual",
      signal: controller.signal,
    });
  } catch {
    return apiError(
      controller.signal.aborted ? 504 : 502,
      controller.signal.aborted ? "DOWNLOAD_TIMEOUT" : "DOWNLOAD_FAILED",
      "Something went wrong while preparing this download. Please try again.",
      rateLimit.headers,
    );
  } finally {
    clearTimeout(timeout);
  }

  if (upstream.status === 416) {
    const contentRange = safeContentRange(upstream.headers.get("Content-Range"));
    const headers = new Headers(rateLimit.headers);

    if (contentRange) {
      headers.set("Content-Range", contentRange);
    }

    await upstream.body?.cancel();
    return apiError(
      416,
      "INVALID_RANGE",
      "That byte range isn't available.",
      headers,
    );
  }

  if (upstream.status === 403 || upstream.status === 404 || upstream.status === 410) {
    await upstream.body?.cancel();
    return apiError(
      410,
      "MEDIA_UNAVAILABLE",
      "This video is no longer available. Please analyze the post again.",
      rateLimit.headers,
    );
  }

  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel();
    return apiError(
      502,
      "DOWNLOAD_FAILED",
      "Something went wrong while preparing this download. Please try again.",
      rateLimit.headers,
    );
  }

  const mediaType = upstream.headers
    .get("Content-Type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();

  if (
    mediaType !== "video/mp4" ||
    upstream.body === null ||
    (upstream.status === 206 &&
      safeContentRange(upstream.headers.get("Content-Range")) === null)
  ) {
    await upstream.body?.cancel();
    return apiError(
      502,
      "DOWNLOAD_FAILED",
      "Something went wrong while preparing this download. Please try again.",
      rateLimit.headers,
    );
  }

  return new Response(upstream.body, {
    headers: attachmentHeaders(
      upstream,
      selector.statusId,
      format,
      rateLimit.headers,
    ),
    status: upstream.status,
  });
}
