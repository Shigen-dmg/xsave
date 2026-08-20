const SUPPORTED_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);

const HTTPS_PREFIX = "https://";
const STATUS_PATH_PATTERN = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,20})$/;

function containsControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);

    return codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f);
  });
}

export interface ParsedXUrl {
  canonicalUrl: string;
  statusId: string;
  username: string;
}

/**
 * Parses a public X/Twitter status URL without allowing the input to choose an
 * arbitrary server-side destination.
 *
 * Consumers that fetch metadata should use `canonicalUrl`, rather than the
 * original input. Query parameters and fragments are intentionally discarded.
 */
export function parseXUrl(input: unknown): ParsedXUrl | null {
  if (typeof input !== "string") {
    return null;
  }

  const value = input.trim();

  if (
    !value.toLowerCase().startsWith(HTTPS_PREFIX) ||
    containsControlCharacter(value)
  ) {
    return null;
  }

  const authorityStart = HTTPS_PREFIX.length;
  const authorityEndOffset = value.slice(authorityStart).search(/[/?#]/);
  const authorityEnd =
    authorityEndOffset === -1
      ? value.length
      : authorityStart + authorityEndOffset;
  const rawAuthority = value.slice(authorityStart, authorityEnd);

  // Comparing the complete authority rejects credentials, explicit ports,
  // trailing dots, IP literals, and encoded/lookalike hostnames.
  if (!SUPPORTED_HOSTNAMES.has(rawAuthority.toLowerCase())) {
    return null;
  }

  const pathAndSuffix = value.slice(authorityEnd);
  const pathEndOffset = pathAndSuffix.search(/[?#]/);
  const rawPath =
    pathEndOffset === -1
      ? pathAndSuffix
      : pathAndSuffix.slice(0, pathEndOffset);
  const match = STATUS_PATH_PATTERN.exec(rawPath);

  if (!match) {
    return null;
  }

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    !SUPPORTED_HOSTNAMES.has(parsed.hostname.toLowerCase())
  ) {
    return null;
  }

  const [, username, statusId] = match;

  return {
    canonicalUrl: `https://x.com/${username}/status/${statusId}`,
    statusId,
    username,
  };
}

export function isSupportedXUrl(input: unknown): input is string {
  return parseXUrl(input) !== null;
}
