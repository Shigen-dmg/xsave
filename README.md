# XSave

XSave is a fast, mobile-friendly web app for resolving and downloading video
from publicly accessible Twitter/X posts. It keeps the interaction focused:
paste a post URL, analyze it, choose an available MP4 quality, and download.

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Useful checks:

```bash
npm run build
npm run lint
npm test
```

## Architecture

- `app/components/xsave-app.tsx` contains the responsive client experience.
- `lib/x-url.ts` strictly validates and normalizes supported post URLs.
- `app/api/download/route.ts` resolves public post and media metadata on the server.
- `app/api/file/route.ts` re-resolves and streams a selected MP4 as an attachment.
- `lib/server/` contains the fixed-host extraction and request-safety layers.
- `worker/index.ts` adds browser security headers around the vinext handler.

Recent downloads are kept only in browser local storage. XSave does not require
an account and does not persist media in D1 or R2.

## Extraction and operational notes

The server uses a fixed, server-side metadata resolver for public posts and a
fixed X syndication fallback. Submitted URLs are never fetched directly. Both
sources are best-effort external dependencies and can change independently of
XSave; a commercial deployment should use a supported official data contract
and complete its own platform-terms and legal review.

Production abuse protection should pair the application-level checks with
Cloudflare edge rate limiting or WAF rules. Keep the site same-origin and do not
add arbitrary URL proxying, client-side extraction logic, cookies, X tokens, or
credential forwarding.

## Responsible use

Only download content you own or have permission to save. XSave does not bypass
private accounts, DRM, paywalls, or access controls and is not affiliated with
X Corp.
