import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = await readFile(
  new URL("../lib/x-url.ts", import.meta.url),
  "utf8",
);
const executableSource = stripTypeScriptTypes(source, { mode: "strip" });
const moduleUrl = `data:text/javascript;base64,${Buffer.from(executableSource).toString("base64")}`;
const { isSupportedXUrl, parseXUrl } = await import(moduleUrl);

test("parses each supported X/Twitter hostname", () => {
  for (const hostname of [
    "x.com",
    "www.x.com",
    "mobile.x.com",
    "twitter.com",
    "www.twitter.com",
    "mobile.twitter.com",
  ]) {
    assert.deepEqual(
      parseXUrl(`https://${hostname}/Example_User/status/123456789`),
      {
        canonicalUrl: "https://x.com/Example_User/status/123456789",
        statusId: "123456789",
        username: "Example_User",
      },
    );
  }
});

test("normalizes the host and removes harmless query parameters and fragments", () => {
  assert.deepEqual(
    parseXUrl(
      "  HTTPS://WWW.TWITTER.COM/xsave/status/00123?s=20&redirect=https%3A%2F%2F127.0.0.1#video  ",
    ),
    {
      canonicalUrl: "https://x.com/xsave/status/00123",
      statusId: "00123",
      username: "xsave",
    },
  );
});

test("rejects unsupported protocols and non-absolute URL forms", () => {
  for (const value of [
    "http://x.com/user/status/123",
    "ftp://x.com/user/status/123",
    "//x.com/user/status/123",
    "x.com/user/status/123",
    "https:x.com/user/status/123",
  ]) {
    assert.equal(parseXUrl(value), null, value);
  }
});

test("rejects IPs, credentials, ports, and hostname lookalikes", () => {
  for (const value of [
    "https://127.0.0.1/user/status/123",
    "https://[::1]/user/status/123",
    "https://user@x.com/user/status/123",
    "https://user:password@x.com/user/status/123",
    "https://x.com@evil.example/user/status/123",
    "https://x.com:443/user/status/123",
    "https://x.com:8443/user/status/123",
    "https://api.x.com/user/status/123",
    "https://www.mobile.x.com/user/status/123",
    "https://x.com.evil.example/user/status/123",
    "https://twitter.com.evil.example/user/status/123",
    "https://x.com./user/status/123",
    "https://x\u3002com/user/status/123",
    "https://xn--x-7sb.com/user/status/123",
  ]) {
    assert.equal(parseXUrl(value), null, value);
  }
});

test("rejects unexpected, encoded, or normalized paths", () => {
  for (const value of [
    "https://x.com/",
    "https://x.com/user/status",
    "https://x.com/user/status/",
    "https://x.com/user/status/not-a-number",
    "https://x.com/user/status/123456789012345678901",
    "https://x.com/user/status/123/",
    "https://x.com/user/status/123/video/1",
    "https://x.com/user/status/123/photo/1",
    "https://x.com/user/status/123/../456",
    "https://x.com/user/other/../status/123",
    "https://x.com//user/status/123",
    "https://x.com/user%2Fother/status/123",
    "https://x.com/user/status/%31%32%33",
    "https://x.com/user-name/status/123",
    "https://x.com/@user/status/123",
    "https://x.com/sixteen_chars___/status/123",
  ]) {
    assert.equal(parseXUrl(value), null, value);
  }
});

test("rejects parser ambiguities and control-character injection", () => {
  for (const value of [
    "https://x.com\\user\\status\\123",
    "https://x.com/user/status/123\n.evil.example",
    "https://x.com/user/status/123?ok=yes\r\nHost: evil.example",
    "https://x.com\u0000.evil.example/user/status/123",
    "",
    "   ",
    null,
    undefined,
    123,
  ]) {
    assert.equal(parseXUrl(value), null, String(value));
  }
});

test("provides a boolean validation helper", () => {
  assert.equal(
    isSupportedXUrl("https://mobile.x.com/user_1/status/987654321"),
    true,
  );
  assert.equal(
    isSupportedXUrl("https://example.com/user_1/status/987654321"),
    false,
  );
});
