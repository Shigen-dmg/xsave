import assert from "node:assert/strict";
import test from "node:test";

const siteOrigin = "https://xsave.test";

async function render(path = "/", init = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);

  const headers = new Headers(init.headers);
  if (!headers.has("accept")) {
    headers.set("accept", "text/html");
  }

  return worker.fetch(
    new Request(new URL(path, siteOrigin), {
      ...init,
      headers,
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

function assertSecurityHeaders(response) {
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(
    response.headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
  );
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.match(
    response.headers.get("strict-transport-security") ?? "",
    /max-age=31536000/i,
  );
}

test("server-renders the XSave downloader", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assertSecurityHeaders(response);

  const html = await response.text();
  assert.match(html, /<title>XSave — Download Twitter\/X Videos<\/title>/i);
  assert.match(html, /Download Twitter\/X videos/i);
  assert.match(html, /in seconds\./i);
  assert.match(html, /<form\b[^>]*class="download-panel"/i);
  assert.match(html, /placeholder="Paste a Twitter\/X video link here…"/i);
  assert.match(html, /Download Video/i);
  assert.match(
    html,
    /Download only content you own or have permission to save\./i,
  );

  assert.doesNotMatch(html, /codex-preview/i);
  assert.doesNotMatch(html, /_sites-preview|sites-skeleton/i);
  assert.doesNotMatch(html, /Building your site|Your site is taking shape/i);
  assert.doesNotMatch(html, /react-loading-skeleton/i);
});

test("server-renders the XSave privacy page", async () => {
  const response = await render("/privacy");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assertSecurityHeaders(response);

  const html = await response.text();
  assert.match(html, /<title>Privacy — XSave<\/title>/i);
  assert.match(html, /Privacy, kept simple\./i);
  assert.match(html, /No account required/i);
  assert.match(html, /How submitted links are processed/i);
  assert.match(html, /We do not sell submitted URLs or local download history\./i);
});

test("rejects an invalid X URL without making an external request", async () => {
  const originalFetch = globalThis.fetch;
  let externalFetches = 0;

  globalThis.fetch = async () => {
    externalFetches += 1;
    throw new Error("Unexpected external network request");
  };

  try {
    const response = await render("/api/download", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: siteOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ url: "https://example.com/not-an-x-post" }),
    });

    assert.equal(response.status, 400);
    assert.match(
      response.headers.get("content-type") ?? "",
      /^application\/json\b/i,
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assertSecurityHeaders(response);
    assert.deepEqual(await response.json(), {
      success: false,
      error: {
        code: "INVALID_URL",
        message: "That doesn't look like a valid Twitter/X link.",
      },
    });
    assert.equal(externalFetches, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("tries X syndication when the metadata provider rejects a post", async () => {
  const originalFetch = globalThis.fetch;
  const postId = "1234567890123456789";
  const requestedHosts = [];

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requestedHosts.push(url.hostname);

    if (url.hostname === "api.fxtwitter.com") {
      return Response.json(
        { code: 403, message: "Sensitive content" },
        { status: 403 },
      );
    }

    if (url.hostname === "cdn.syndication.twimg.com") {
      return Response.json({
        __typename: "Tweet",
        id_str: postId,
        user: { name: "Test User", screen_name: "test_user" },
        mediaDetails: [
          {
            type: "video",
            video_info: {
              variants: [
                {
                  content_type: "video/mp4",
                  bitrate: 832000,
                  url: "https://video.twimg.com/ext_tw_video/123/pu/vid/640x360/example.mp4",
                },
              ],
            },
          },
        ],
      });
    }

    throw new Error(`Unexpected external host: ${url.hostname}`);
  };

  try {
    const response = await render("/api/download", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: siteOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ url: `https://x.com/test_user/status/${postId}` }),
    });

    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
    assert.deepEqual(requestedHosts, [
      "api.fxtwitter.com",
      "cdn.syndication.twimg.com",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not try another provider for an explicitly protected post", async () => {
  const originalFetch = globalThis.fetch;
  const requestedHosts = [];

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    requestedHosts.push(url.hostname);
    return Response.json(
      {
        code: 403,
        status: { type: "tombstone", reason: "protected" },
      },
      { status: 403 },
    );
  };

  try {
    const response = await render("/api/download", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        origin: siteOrigin,
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ url: "https://x.com/test_user/status/123456789" }),
    });

    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "NOT_PUBLIC");
    assert.deepEqual(requestedHosts, ["api.fxtwitter.com"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
