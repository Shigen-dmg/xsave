const DEFAULT_MAX_BODY_BYTES = 2_048;
const MAX_RATE_BUCKETS = 4_096;

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  headers: Headers;
}

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | {
      ok: false;
      status: number;
      code: "INVALID_REQUEST" | "PAYLOAD_TOO_LARGE";
      message: string;
    };

export type RangeHeaderResult =
  | { ok: true; value: string | null }
  | { ok: false };

const rateBuckets = new Map<string, RateBucket>();
let rateLimitChecks = 0;

function securityHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);

  headers.set("Cache-Control", "no-store");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");

  return headers;
}

export function jsonResponse(
  body: unknown,
  init: ResponseInit = {},
): Response {
  return Response.json(body, {
    ...init,
    headers: securityHeaders(init.headers),
  });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return jsonResponse(
    {
      success: false,
      error: { code, message },
    },
    { status, headers },
  );
}

/**
 * Rejects browser requests initiated by another origin while still permitting
 * non-browser clients, which normally omit Origin and Fetch Metadata headers.
 */
export function isAllowedRequestOrigin(request: Request): boolean {
  let ownOrigin: string;

  try {
    ownOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const origin = request.headers.get("Origin");

  if (origin !== null && origin !== ownOrigin) {
    return false;
  }

  const fetchSite = request.headers.get("Sec-Fetch-Site")?.toLowerCase();

  return (
    fetchSite === undefined ||
    fetchSite === "same-origin" ||
    fetchSite === "none"
  );
}

function clientKey(request: Request): string {
  const connectingIp = request.headers.get("CF-Connecting-IP")?.trim();

  // CF-Connecting-IP is set by Cloudflare at the edge. Keep the fallback shared
  // rather than trusting a caller-controlled forwarding header.
  if (
    connectingIp &&
    connectingIp.length <= 64 &&
    /^[0-9A-Fa-f:.]+$/.test(connectingIp)
  ) {
    return connectingIp;
  }

  return "anonymous";
}

function sweepExpiredBuckets(now: number): void {
  rateLimitChecks += 1;

  if (rateLimitChecks % 128 !== 0 && rateBuckets.size < MAX_RATE_BUCKETS) {
    return;
  }

  for (const [key, bucket] of rateBuckets) {
    if (bucket.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }

  while (rateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldestKey = rateBuckets.keys().next().value as string | undefined;

    if (oldestKey === undefined) {
      break;
    }

    rateBuckets.delete(oldestKey);
  }
}

/**
 * Best-effort fixed-window limiter. It deliberately has no correctness claims
 * across Cloudflare isolates; platform WAF/rate-limit rules should supplement
 * this for a high-traffic deployment.
 */
export function takeRateLimit(
  request: Request,
  scope: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  sweepExpiredBuckets(now);

  const key = `${scope}:${clientKey(request)}`;
  let bucket = rateBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
  }

  bucket.count += 1;

  const remaining = Math.max(0, limit - bucket.count);
  const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1_000));
  const headers = new Headers({
    "RateLimit-Limit": String(limit),
    "RateLimit-Remaining": String(remaining),
    "RateLimit-Reset": String(Math.ceil(bucket.resetAt / 1_000)),
  });

  if (bucket.count > limit) {
    headers.set("Retry-After", String(resetSeconds));
  }

  return { allowed: bucket.count <= limit, headers };
}

async function readBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const declaredLength = request.headers.get("Content-Length");

  if (declaredLength !== null) {
    const length = Number(declaredLength);

    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) {
      return { ok: false };
    }
  }

  if (request.body === null) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";

  try {
    while (true) {
      const chunk = await reader.read();

      if (chunk.done) {
        text += decoder.decode();
        return { ok: true, text };
      }

      size += chunk.value.byteLength;

      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }

      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return { ok: true, text: "" };
  } finally {
    reader.releaseLock();
  }
}

export async function readLimitedJsonBody(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<JsonBodyResult> {
  const mediaType = request.headers
    .get("Content-Type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();

  if (mediaType !== "application/json") {
    return {
      ok: false,
      status: 415,
      code: "INVALID_REQUEST",
      message: "Please send a JSON request.",
    };
  }

  const body = await readBodyWithLimit(request, maxBytes);

  if (!body.ok) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "That request is too large.",
    };
  }

  try {
    return { ok: true, value: JSON.parse(body.text) as unknown };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_REQUEST",
      message: "Please send a valid request.",
    };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasFilledHoneypot(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  const honeypot = value.website;

  if (honeypot === undefined || honeypot === null) {
    return false;
  }

  return typeof honeypot !== "string" || honeypot.trim().length > 0;
}

/** Accept one RFC 9110 byte range only; multipart ranges are unnecessary here. */
export function safeRangeHeader(value: string | null): RangeHeaderResult {
  if (value === null) {
    return { ok: true, value: null };
  }

  if (value.length > 64) {
    return { ok: false };
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());

  if (!match || (match[1] === "" && match[2] === "")) {
    return { ok: false };
  }

  const start = match[1] === "" ? null : Number(match[1]);
  const end = match[2] === "" ? null : Number(match[2]);

  if (
    (start !== null && (!Number.isSafeInteger(start) || start < 0)) ||
    (end !== null && (!Number.isSafeInteger(end) || end < 0)) ||
    (start !== null && end !== null && start > end)
  ) {
    return { ok: false };
  }

  return { ok: true, value: `bytes=${match[1]}-${match[2]}` };
}
