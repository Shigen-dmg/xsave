const FXTWITTER_STATUS_ORIGIN = "https://api.fxtwitter.com";
const X_SYNDICATION_ORIGIN = "https://cdn.syndication.twimg.com";
const X_VIDEO_ORIGIN = "https://video.twimg.com";
const X_IMAGE_ORIGIN = "https://pbs.twimg.com";
const METADATA_TIMEOUT_MS = 7_000;
const MAX_METADATA_BYTES = 768 * 1_024;
const METADATA_CACHE_TTL_MS = 45_000;
const MAX_METADATA_CACHE_ENTRIES = 128;
const STATUS_ID_PATTERN = /^\d{1,20}$/;

export type XMediaFailureReason =
  | "not_found"
  | "restricted"
  | "no_video"
  | "upstream_timeout"
  | "upstream_error";

export interface XMediaFailure {
  ok: false;
  reason: XMediaFailureReason;
}

export interface ResolvedXMediaFormat {
  bitrate: number | null;
  height: number | null;
  quality: string;
  qualityHeight: number | null;
  sourceUrl: string;
  width: number | null;
}

export interface ResolvedXVideo {
  duration: number | null;
  formats: ResolvedXMediaFormat[];
  thumbnail: string | null;
}

export interface ResolvedXMedia {
  author: string;
  caption: string;
  statusId: string;
  username: string;
  videos: ResolvedXVideo[];
}

export interface ClientXMediaFormat {
  bitrate?: number;
  format: "mp4";
  height?: number;
  quality: string;
  url: string;
  width?: number;
}

export interface ClientXVideo {
  author: string;
  caption: string;
  duration: number | null;
  formats: ClientXMediaFormat[];
  thumbnail: string;
  username: string;
}

export type ResolveXMediaResult =
  | { ok: true; media: ResolvedXMedia }
  | XMediaFailure;

type ProviderResult = ResolveXMediaResult;

type JsonFetchResult =
  | { ok: true; status: number; value: unknown }
  | {
      ok: false;
      status: number | null;
      reason: "timeout" | "network" | "invalid_response";
    };

interface MetadataCacheEntry {
  expiresAt: number;
  media: ResolvedXMedia;
}

const metadataCache = new Map<string, MetadataCacheEntry>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed === "") {
    return null;
  }

  return Array.from(trimmed).slice(0, maxLength).join("");
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveInteger(value: unknown, maximum = 100_000): number | null {
  const number = finiteNumber(value);

  return number !== null && Number.isInteger(number) && number > 0 && number <= maximum
    ? number
    : null;
}

function positiveDuration(value: unknown): number | null {
  const number = finiteNumber(value);

  return number !== null && number > 0 && number <= 604_800
    ? Math.round(number * 1_000) / 1_000
    : null;
}

async function readResponseText(
  response: Response,
  maximumBytes: number,
): Promise<string | null> {
  const declaredLength = response.headers.get("Content-Length");

  if (declaredLength !== null) {
    const length = Number(declaredLength);

    if (Number.isFinite(length) && length > maximumBytes) {
      await response.body?.cancel();
      return null;
    }
  }

  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";

  try {
    while (true) {
      const chunk = await reader.read();

      if (chunk.done) {
        text += decoder.decode();
        return text;
      }

      received += chunk.value.byteLength;

      if (received > maximumBytes) {
        await reader.cancel();
        return null;
      }

      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function fetchJson(url: string): Promise<JsonFetchResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), METADATA_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "XSave/1.0",
      },
      redirect: "manual",
      signal: controller.signal,
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return { ok: false, status: response.status, reason: "invalid_response" };
    }

    const mediaType = response.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();

    if (mediaType !== "application/json") {
      await response.body?.cancel();

      // Syndication returns an HTML error page for a missing post.
      if (response.status === 404) {
        return { ok: true, status: 404, value: null };
      }

      return { ok: false, status: response.status, reason: "invalid_response" };
    }

    const text = await readResponseText(response, MAX_METADATA_BYTES);

    if (text === null) {
      return { ok: false, status: response.status, reason: "invalid_response" };
    }

    try {
      return {
        ok: true,
        status: response.status,
        value: JSON.parse(text) as unknown,
      };
    } catch {
      return { ok: false, status: response.status, reason: "invalid_response" };
    }
  } catch {
    return {
      ok: false,
      status: null,
      reason: controller.signal.aborted ? "timeout" : "network",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function safeVideoUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 8_192) {
    return null;
  }

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (
    parsed.origin !== X_VIDEO_ORIGIN ||
    parsed.protocol !== "https:" ||
    parsed.hostname !== "video.twimg.com" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.hash !== "" ||
    !parsed.pathname.toLowerCase().endsWith(".mp4")
  ) {
    return null;
  }

  return parsed;
}

function safeThumbnailUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 8_192) {
    return null;
  }

  try {
    const parsed = new URL(value);

    if (
      parsed.origin !== X_IMAGE_ORIGIN ||
      parsed.protocol !== "https:" ||
      parsed.hostname !== "pbs.twimg.com" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function dimensionsFromUrl(url: URL): { width: number; height: number } | null {
  const matches = Array.from(
    url.pathname.matchAll(/(?:^|\/)(\d{2,5})x(\d{2,5})(?:\/|$)/g),
  );
  const match = matches.at(-1);

  if (!match) {
    return null;
  }

  const width = Number(match[1]);
  const height = Number(match[2]);

  return width > 0 && height > 0 && width <= 32_768 && height <= 32_768
    ? { width, height }
    : null;
}

function normalizeFormat(
  value: unknown,
  fallbackDimensions: { width: number; height: number } | null,
): ResolvedXMediaFormat | null {
  if (!isRecord(value)) {
    return null;
  }

  const container = stringValue(value.container, 32)?.toLowerCase() ?? null;
  const contentType =
    stringValue(value.content_type ?? value.type, 64)?.toLowerCase() ?? null;

  if (
    (container !== null && container !== "mp4") ||
    (contentType !== null && contentType !== "video/mp4")
  ) {
    return null;
  }

  const url = safeVideoUrl(value.url ?? value.src);

  if (!url) {
    return null;
  }

  const urlDimensions = dimensionsFromUrl(url);
  const explicitWidth = positiveInteger(value.width, 32_768);
  const explicitHeight = positiveInteger(value.height, 32_768);
  const width = explicitWidth ?? urlDimensions?.width ?? fallbackDimensions?.width ?? null;
  const height = explicitHeight ?? urlDimensions?.height ?? fallbackDimensions?.height ?? null;
  const bitrateValue = finiteNumber(value.bitrate ?? value.bit_rate);
  const bitrate =
    bitrateValue !== null &&
    Number.isInteger(bitrateValue) &&
    bitrateValue >= 0 &&
    bitrateValue <= 100_000_000
      ? bitrateValue
      : null;
  const qualityHeight = width !== null && height !== null ? Math.min(width, height) : null;
  const quality =
    qualityHeight !== null
      ? `${qualityHeight}p`
      : bitrate !== null && bitrate > 0
        ? `${Math.round(bitrate / 1_000)} kbps`
        : "MP4";

  return {
    bitrate,
    height,
    quality,
    qualityHeight,
    sourceUrl: url.toString(),
    width,
  };
}

function normalizeFormats(
  values: unknown[],
  mainUrl: unknown,
  parentWidth: number | null,
  parentHeight: number | null,
): ResolvedXMediaFormat[] {
  const fallbackDimensions =
    parentWidth !== null && parentHeight !== null && values.length <= 1
      ? { width: parentWidth, height: parentHeight }
      : null;
  const formats = values
    .map((value) => normalizeFormat(value, fallbackDimensions))
    .filter((value): value is ResolvedXMediaFormat => value !== null);

  const mainFormat = normalizeFormat(
    { container: "mp4", type: "video/mp4", url: mainUrl },
    parentWidth !== null && parentHeight !== null
      ? { width: parentWidth, height: parentHeight }
      : null,
  );

  if (mainFormat && !formats.some((format) => format.sourceUrl === mainFormat.sourceUrl)) {
    formats.push(mainFormat);
  }

  const uniqueFormats = Array.from(
    new Map(formats.map((format) => [format.sourceUrl, format])).values(),
  );

  return uniqueFormats.sort((left, right) => {
    const heightDifference = (right.qualityHeight ?? -1) - (left.qualityHeight ?? -1);

    return heightDifference !== 0
      ? heightDifference
      : (right.bitrate ?? -1) - (left.bitrate ?? -1);
  });
}

function normalizeUsername(value: unknown): string {
  const username = stringValue(value, 64);

  return username && /^[A-Za-z0-9_]{1,64}$/.test(username) ? username : "unknown";
}

function fxTombstoneReason(value: Record<string, unknown>): XMediaFailureReason {
  const reason = stringValue(value.reason, 64)?.toLowerCase() ?? "";

  return /private|protected|blocked|suspended/.test(reason)
    ? "restricted"
    : "not_found";
}

function normalizeFxPost(statusId: string, value: unknown): ProviderResult {
  if (!isRecord(value)) {
    return { ok: false, reason: "upstream_error" };
  }

  if (value.type === "tombstone") {
    return { ok: false, reason: fxTombstoneReason(value) };
  }

  if (stringValue(value.id, 20) !== statusId) {
    return { ok: false, reason: "upstream_error" };
  }

  const authorValue = isRecord(value.author) ? value.author : {};
  const mediaValue = isRecord(value.media) ? value.media : null;
  const videoValues = mediaValue && Array.isArray(mediaValue.videos) ? mediaValue.videos : [];
  const videos: ResolvedXVideo[] = [];

  for (const rawVideo of videoValues) {
    if (!isRecord(rawVideo)) {
      continue;
    }

    const type = stringValue(rawVideo.type, 32)?.toLowerCase();

    if (type !== "video" && type !== "gif") {
      continue;
    }

    const width = positiveInteger(rawVideo.width, 32_768);
    const height = positiveInteger(rawVideo.height, 32_768);
    const rawFormats = Array.isArray(rawVideo.formats) ? rawVideo.formats : [];
    const formats = normalizeFormats(rawFormats, rawVideo.url, width, height);

    if (formats.length === 0) {
      continue;
    }

    videos.push({
      duration: positiveDuration(rawVideo.duration),
      formats,
      thumbnail: safeThumbnailUrl(rawVideo.thumbnail_url),
    });
  }

  if (videos.length === 0) {
    return { ok: false, reason: "no_video" };
  }

  return {
    ok: true,
    media: {
      author: stringValue(authorValue.name, 200) ?? "X user",
      caption: stringValue(value.text, 4_000) ?? "",
      statusId,
      username: normalizeUsername(authorValue.screen_name),
      videos,
    },
  };
}

function isExplicitRestriction(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  const fxStatus = isRecord(value.status) ? value.status : value;

  if (
    fxStatus.type === "tombstone" &&
    fxTombstoneReason(fxStatus) === "restricted"
  ) {
    return true;
  }

  return (
    value.__typename === "TweetTombstone" &&
    syndicationTombstoneReason(value) === "restricted"
  );
}

function mapHttpFailure(
  status: number,
  value?: unknown,
): XMediaFailureReason | null {
  if (status === 401 || status === 403) {
    return isExplicitRestriction(value) ? "restricted" : "upstream_error";
  }

  if (status === 404) {
    return "not_found";
  }

  if (status === 429 || status >= 500) {
    return "upstream_error";
  }

  return status >= 400 ? "upstream_error" : null;
}

async function fetchFromFxTwitter(statusId: string): Promise<ProviderResult> {
  const endpoint = new URL(`/2/status/${statusId}`, FXTWITTER_STATUS_ORIGIN);
  const response = await fetchJson(endpoint.toString());

  if (!response.ok) {
    return {
      ok: false,
      reason: response.reason === "timeout" ? "upstream_timeout" : "upstream_error",
    };
  }

  if (!isRecord(response.value)) {
    return {
      ok: false,
      reason: response.status === 404 ? "not_found" : "upstream_error",
    };
  }

  const transportFailure = mapHttpFailure(response.status, response.value);

  if (transportFailure) {
    return { ok: false, reason: transportFailure };
  }

  const bodyCode = finiteNumber(response.value.code);
  const effectiveStatus = bodyCode !== null && Number.isInteger(bodyCode)
    ? bodyCode
    : response.status;
  const failure = mapHttpFailure(effectiveStatus, response.value);

  if (failure) {
    return { ok: false, reason: failure };
  }

  return normalizeFxPost(statusId, response.value.status);
}

function syndicationTombstoneReason(value: Record<string, unknown>): XMediaFailureReason {
  const tombstone = isRecord(value.tombstone) ? value.tombstone : {};
  const textValue = isRecord(tombstone.text) ? tombstone.text.text : tombstone.text;
  const text = stringValue(textValue, 500)?.toLowerCase() ?? "";

  return /private|protected|blocked|suspended|withheld/.test(text)
    ? "restricted"
    : "not_found";
}

function syndicationCaption(value: Record<string, unknown>): string {
  const text = typeof value.text === "string" ? value.text : "";
  const range = Array.isArray(value.display_text_range) ? value.display_text_range : null;

  if (
    range &&
    range.length === 2 &&
    Number.isInteger(range[0]) &&
    Number.isInteger(range[1]) &&
    Number(range[0]) >= 0 &&
    Number(range[1]) >= Number(range[0]) &&
    Number(range[1]) <= text.length
  ) {
    return Array.from(text.slice(Number(range[0]), Number(range[1])))
      .slice(0, 4_000)
      .join("")
      .trim();
  }

  return Array.from(text).slice(0, 4_000).join("").trim();
}

function normalizeSyndicationVideo(value: unknown): ResolvedXVideo | null {
  if (!isRecord(value)) {
    return null;
  }

  const type = stringValue(value.type, 32)?.toLowerCase();

  if (type !== "video" && type !== "animated_gif") {
    return null;
  }

  const videoInfo = isRecord(value.video_info) ? value.video_info : {};
  const originalInfo = isRecord(value.original_info) ? value.original_info : {};
  const width = positiveInteger(originalInfo.width, 32_768);
  const height = positiveInteger(originalInfo.height, 32_768);
  const rawFormats = Array.isArray(videoInfo.variants) ? videoInfo.variants : [];
  const formats = normalizeFormats(rawFormats, null, width, height);

  if (formats.length === 0) {
    return null;
  }

  const durationMillis = finiteNumber(videoInfo.duration_millis);

  return {
    duration:
      durationMillis !== null ? positiveDuration(durationMillis / 1_000) : null,
    formats,
    thumbnail: safeThumbnailUrl(value.media_url_https),
  };
}

function normalizeTopLevelSyndicationVideo(value: unknown): ResolvedXVideo | null {
  if (!isRecord(value)) {
    return null;
  }

  const rawVariants = Array.isArray(value.variants) ? value.variants : [];
  const formats = normalizeFormats(rawVariants, null, null, null);

  if (formats.length === 0) {
    return null;
  }

  const durationMillis = finiteNumber(value.durationMs);

  return {
    duration:
      durationMillis !== null ? positiveDuration(durationMillis / 1_000) : null,
    formats,
    thumbnail: safeThumbnailUrl(value.poster),
  };
}

function normalizeSyndicationPost(statusId: string, value: unknown): ProviderResult {
  if (!isRecord(value)) {
    return { ok: false, reason: "upstream_error" };
  }

  const typename = stringValue(value.__typename, 64);

  if (typename === "TweetTombstone") {
    return { ok: false, reason: syndicationTombstoneReason(value) };
  }

  if (typename !== "Tweet" || stringValue(value.id_str, 20) !== statusId) {
    return { ok: false, reason: "upstream_error" };
  }

  const user = isRecord(value.user) ? value.user : {};
  const mediaDetails = Array.isArray(value.mediaDetails) ? value.mediaDetails : [];
  const videos = mediaDetails
    .map(normalizeSyndicationVideo)
    .filter((video): video is ResolvedXVideo => video !== null);

  if (videos.length === 0) {
    const topLevelVideo = normalizeTopLevelSyndicationVideo(value.video);

    if (topLevelVideo) {
      videos.push(topLevelVideo);
    }
  }

  if (videos.length === 0) {
    return { ok: false, reason: "no_video" };
  }

  return {
    ok: true,
    media: {
      author: stringValue(user.name, 200) ?? "X user",
      caption: syndicationCaption(value),
      statusId,
      username: normalizeUsername(user.screen_name),
      videos,
    },
  };
}

async function fetchFromSyndication(statusId: string): Promise<ProviderResult> {
  const endpoint = new URL("/tweet-result", X_SYNDICATION_ORIGIN);
  endpoint.searchParams.set("id", statusId);
  endpoint.searchParams.set("lang", "en");
  // This is an embed routing value, not a credential. X currently accepts 0.
  endpoint.searchParams.set("token", "0");

  const response = await fetchJson(endpoint.toString());

  if (!response.ok) {
    return {
      ok: false,
      reason: response.reason === "timeout" ? "upstream_timeout" : "upstream_error",
    };
  }

  const failure = mapHttpFailure(response.status, response.value);

  if (failure) {
    return { ok: false, reason: failure };
  }

  return normalizeSyndicationPost(statusId, response.value);
}

function readCachedMetadata(statusId: string): ResolvedXMedia | null {
  const cached = metadataCache.get(statusId);

  if (!cached) {
    return null;
  }

  if (cached.expiresAt <= Date.now()) {
    metadataCache.delete(statusId);
    return null;
  }

  return cached.media;
}

function cacheMetadata(media: ResolvedXMedia): void {
  if (metadataCache.size >= MAX_METADATA_CACHE_ENTRIES) {
    const oldestKey = metadataCache.keys().next().value as string | undefined;

    if (oldestKey !== undefined) {
      metadataCache.delete(oldestKey);
    }
  }

  metadataCache.set(media.statusId, {
    expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
    media,
  });
}

export async function resolveXMedia(statusId: string): Promise<ResolveXMediaResult> {
  if (!STATUS_ID_PATTERN.test(statusId)) {
    return { ok: false, reason: "not_found" };
  }

  const cached = readCachedMetadata(statusId);

  if (cached) {
    return { ok: true, media: cached };
  }

  const primary = await fetchFromFxTwitter(statusId);

  if (primary.ok) {
    cacheMetadata(primary.media);
    return primary;
  }

  // A positive post lookup with no direct video is authoritative, and explicit
  // private-post tombstones must never be probed through additional providers.
  if (primary.reason === "no_video" || primary.reason === "restricted") {
    return primary;
  }

  const fallback = await fetchFromSyndication(statusId);

  if (fallback.ok) {
    cacheMetadata(fallback.media);
    return fallback;
  }

  if (
    fallback.reason === "not_found" ||
    fallback.reason === "restricted" ||
    fallback.reason === "no_video"
  ) {
    return fallback;
  }

  if (primary.reason === "not_found") {
    return primary;
  }

  return {
    ok: false,
    reason:
      primary.reason === "upstream_timeout" || fallback.reason === "upstream_timeout"
        ? "upstream_timeout"
        : "upstream_error",
  };
}

export function toClientVideo(media: ResolvedXMedia): ClientXVideo | null {
  const selectedVideo = media.videos[0];

  if (!selectedVideo) {
    return null;
  }

  const formats = selectedVideo.formats.map((format) => {
    const search = new URLSearchParams({
      bitrate: String(format.bitrate ?? 0),
      height: String(format.height ?? 0),
      status: media.statusId,
      video: "0",
    });
    const clientFormat: ClientXMediaFormat = {
      format: "mp4",
      quality: format.quality,
      url: `/api/file?${search.toString()}`,
    };

    if (format.bitrate !== null) {
      clientFormat.bitrate = format.bitrate;
    }

    if (format.width !== null) {
      clientFormat.width = format.width;
    }

    if (format.height !== null) {
      clientFormat.height = format.height;
    }

    return clientFormat;
  });

  return {
    author: media.author,
    caption: media.caption,
    duration: selectedVideo.duration,
    formats,
    thumbnail: selectedVideo.thumbnail ?? "",
    username: media.username,
  };
}
