/**
 * @ever-zero/deploy-cloudflare — tests over the BODY-PARSING branches of the framework-owned
 * `handleRevalidateRequest` (src/revalidate-receiver.ts `parseRevalidateAction`, lines 197-209).
 *
 * The existing suite drives the receiver with a Uint8Array body (the Worker `request.arrayBuffer()`
 * shape). `handleRevalidateRequest` ALSO accepts a STRING body (e.g. an already-decoded payload) and
 * tolerates a body where `tags`/`paths` are not arrays — these branches were uncovered. A malformed
 * body must NEVER throw out of the receiver; it degrades to an empty purge → 400 (defensive, NFR-007).
 *
 * Pure decision function — no secrets, no network, no KV (CR-3/CR-4, FR-007). Instant.
 */

import { describe, expect, it } from "vitest";

import { handleRevalidateRequest, REVALIDATE_TOKEN_HEADER } from "./revalidate-receiver.js";

const TOKEN = "s3cret-bypass-token";
const auth = { [REVALIDATE_TOKEN_HEADER]: TOKEN } as Record<string, string>;
const opts = { expectedToken: TOKEN } as const;

describe("handleRevalidateRequest — STRING body parse path (revalidate-receiver.ts 197-203)", () => {
  it("parses a valid JSON STRING body into a precise action → 200 (198-199)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: ["t:home"], paths: ["/about"], dataVersion: "v1" });
    const d = handleRevalidateRequest(auth, body, opts);
    expect(d.status).toBe(200);
    // tags(1) + paths(1) = 2 precise keys.
    expect(d.body).toEqual({ revalidated: true, count: 2 });
    expect(d.action?.tags).toEqual(["t:home"]);
    expect(d.action?.paths).toEqual(["/about"]);
  });

  it("treats a malformed JSON STRING body as an empty purge → 400, never throwing (200-202 catch)", () => {
    const d = handleRevalidateRequest(auth, "not{valid json", opts);
    expect(d.status).toBe(400);
    expect(d.body).toEqual({ error: "empty-revalidate" });
  });
});

describe("handleRevalidateRequest — defensive field coercion (revalidate-receiver.ts 206-210)", () => {
  it("ignores a non-array `paths` (keeps the array `tags`) — the paths branch falls back to [] (209)", () => {
    // `tags` is a valid non-empty array; `paths` is a STRING, not an array → coerced to []. The action
    // is still precise via its one tag, so this is a 200 with count === 1 (only the tag survives).
    const body = JSON.stringify({ kind: "revalidate", tags: ["t:only"], paths: "/not-an-array", dataVersion: "v1" });
    const d = handleRevalidateRequest(auth, body, opts);
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 1 });
    expect(d.action?.tags).toEqual(["t:only"]);
    expect(d.action?.paths).toEqual([]);
  });

  it("ignores a non-array `tags` while keeping array `paths` (symmetric coercion)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: 42, paths: ["/p"], dataVersion: "v1" });
    const d = handleRevalidateRequest(auth, body, opts);
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 1 });
    expect(d.action?.tags).toEqual([]);
    expect(d.action?.paths).toEqual(["/p"]);
  });

  it("a body with neither usable tags nor paths is an empty purge → 400 (no blanket purge, FR-007)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: "x", paths: 7, dataVersion: "v1" });
    const d = handleRevalidateRequest(auth, body, opts);
    expect(d.status).toBe(400);
    expect(d.body).toEqual({ error: "empty-revalidate" });
  });

  it("filters non-string members out of array tags/paths (only string members count)", () => {
    const body = JSON.stringify({
      kind: "revalidate",
      tags: ["t:a", 1, null, "t:b"],
      paths: ["/x", true],
      dataVersion: "v1",
    });
    const d = handleRevalidateRequest(auth, body, opts);
    expect(d.status).toBe(200);
    // tags → ["t:a","t:b"] (2), paths → ["/x"] (1) = 3.
    expect(d.body).toEqual({ revalidated: true, count: 3 });
    expect(d.action?.tags).toEqual(["t:a", "t:b"]);
    expect(d.action?.paths).toEqual(["/x"]);
  });
});
