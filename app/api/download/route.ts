import {
  apiError,
  hasFilledHoneypot,
  isAllowedRequestOrigin,
  isRecord,
  jsonResponse,
  readLimitedJsonBody,
  takeRateLimit,
} from "@/lib/server/request-security";
import {
  resolveXMedia,
  toClientVideo,
  type XMediaFailureReason,
} from "@/lib/server/x-media";
import { parseXUrl } from "@/lib/x-url";

const ANALYSIS_RATE_LIMIT = 12;
const RATE_LIMIT_WINDOW_MS = 60_000;
const STATUS_ID_PATTERN = /^\d{1,20}$/;

function extractionError(reason: XMediaFailureReason, headers: Headers): Response {
  switch (reason) {
    case "restricted":
      return apiError(
        403,
        "NOT_PUBLIC",
        "This content isn't publicly accessible.",
        headers,
      );
    case "not_found":
      return apiError(
        404,
        "NOT_FOUND",
        "This content isn't publicly accessible.",
        headers,
      );
    case "no_video":
      return apiError(
        422,
        "NO_VIDEO",
        "We couldn't find a downloadable video in this post.",
        headers,
      );
    case "upstream_timeout":
      return apiError(
        504,
        "PROCESSING_TIMEOUT",
        "Something went wrong while processing this link. Please try again.",
        headers,
      );
    case "upstream_error":
      return apiError(
        502,
        "PROCESSING_ERROR",
        "Something went wrong while processing this link. Please try again.",
        headers,
      );
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedRequestOrigin(request)) {
    return apiError(403, "FORBIDDEN", "This request isn't allowed.");
  }

  const rateLimit = takeRateLimit(
    request,
    "analyze",
    ANALYSIS_RATE_LIMIT,
    RATE_LIMIT_WINDOW_MS,
  );

  if (!rateLimit.allowed) {
    return apiError(
      429,
      "RATE_LIMITED",
      "Too many requests. Please try again shortly.",
      rateLimit.headers,
    );
  }

  const body = await readLimitedJsonBody(request);

  if (!body.ok) {
    return apiError(body.status, body.code, body.message, rateLimit.headers);
  }

  if (!isRecord(body.value) || hasFilledHoneypot(body.value)) {
    return apiError(
      400,
      "INVALID_REQUEST",
      "Please send a valid request.",
      rateLimit.headers,
    );
  }

  const parsed = parseXUrl(body.value.url);

  if (!parsed || !STATUS_ID_PATTERN.test(parsed.statusId)) {
    return apiError(
      400,
      "INVALID_URL",
      "That doesn't look like a valid Twitter/X link.",
      rateLimit.headers,
    );
  }

  const result = await resolveXMedia(parsed.statusId);

  if (!result.ok) {
    return extractionError(result.reason, rateLimit.headers);
  }

  const video = toClientVideo(result.media);

  if (!video || video.formats.length === 0) {
    return extractionError("no_video", rateLimit.headers);
  }

  return jsonResponse(
    {
      success: true,
      video,
    },
    { headers: rateLimit.headers },
  );
}

