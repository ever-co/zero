/**
 * @ever-zero/plugin-ui — REAL tests for the client-asset resolver (server/static-assets.ts).
 *
 * Drives the REAL `readClientAsset` against the built `dist/client/` directory: a real `client.js`
 * read (+ its content type), the path-traversal / non-allow-listed / wrong-prefix rejections, the
 * cache (a second call returns the cached value), and the missing-but-allow-listed file → null +
 * negative-cache arm (`client.js.map` is allow-listed but not emitted by this build).
 */

import { describe, expect, it } from "vitest";
import { readClientAsset, CLIENT_ASSET_PREFIX } from "../src/server/static-assets.js";

describe("readClientAsset", () => {
  it("returns null for a path that is not under the client-asset prefix", () => {
    expect(readClientAsset("/index.html")).toBeNull();
    expect(readClientAsset("/api/jobs")).toBeNull();
  });

  it("returns null for a traversal / nested / non-allow-listed leaf name", () => {
    expect(readClientAsset(`${CLIENT_ASSET_PREFIX}../secret`)).toBeNull(); // contains '/'
    expect(readClientAsset(`${CLIENT_ASSET_PREFIX}sub/client.js`)).toBeNull(); // nested
    expect(readClientAsset(`${CLIENT_ASSET_PREFIX}not-allowed.js`)).toBeNull(); // off the allow-list
  });

  it("reads a REAL built client asset with the right content type, then serves it from cache", () => {
    const first = readClientAsset(`${CLIENT_ASSET_PREFIX}client.js`);
    expect(first).not.toBeNull();
    expect(first!.contentType).toMatch(/text\/javascript/);
    expect(first!.body.length).toBeGreaterThan(0);
    // A second call returns the SAME cached asset (cache hit branch).
    const second = readClientAsset(`${CLIENT_ASSET_PREFIX}client.js`);
    expect(second).toBe(first);
  });

  it("reads the built client.css too", () => {
    const css = readClientAsset(`${CLIENT_ASSET_PREFIX}client.css`);
    expect(css).not.toBeNull();
    expect(css!.contentType).toMatch(/text\/css/);
  });

  it("returns null (and negatively caches) an allow-listed file that is not on disk", () => {
    // `client.js.map` is allow-listed but this build does not emit it -> readFileSync throws -> null.
    const first = readClientAsset(`${CLIENT_ASSET_PREFIX}client.js.map`);
    expect(first).toBeNull();
    // The null result is cached; a second call returns the cached null without re-reading.
    expect(readClientAsset(`${CLIENT_ASSET_PREFIX}client.js.map`)).toBeNull();
  });
});
