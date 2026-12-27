/**
 * Mutation tests for `ops/bake-seam` — the GENERATED server entry's RUNTIME behavior.
 *
 * `bakeLocalBundle` writes a real, runtime-agnostic ESM `fetch` handler to disk. The existing suites
 * prove the FILE exists, is non-empty, and embeds the right manifest — but NOTHING executes the
 * handler, so its serve-time logic (200 for a known head, 404 for an unknown route) is untested.
 * Mutating `status: head ? 200 : 404` → `: 200` currently SURVIVES.
 *
 * NOT-FOUND CONTRACT: the handler resolves heads by EXACT path match only — an unknown route returns a
 * genuine 404 even when a "/" head exists (it does NOT fall back to the home head), while "/" itself
 * still serves 200. The tests below pin both arms.
 *
 * The baked entry lives in an out-of-root tmp dir the vite runner cannot `import()`-transform, so we
 * EXECUTE the genuine generated source in-process via `node:vm`: we strip its `export` keywords (the
 * only ESM-specific syntax) and evaluate the remainder against the real `URL`/`Response` globals, then
 * drive the produced `default.fetch`. This exercises the ACTUAL emitted code, not a re-implementation.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import vm from "node:vm";
import { artifactFromPlan, bakeLocalBundle } from "../../src/ops/bake-seam.js";
import type { PlannedRoute } from "../../src/ops/plan.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let repo: string;

beforeEach(async () => {
  repo = await makeTmpDir("ever-bake-handler-");
});
afterEach(async () => {
  await rmTmpDir(repo);
});

/**
 * Load the GENUINE generated server entry off disk and return its default export by executing the
 * real source in a vm sandbox (export keywords stripped so the CJS-style vm can evaluate it). We do
 * NOT re-implement the handler — we run exactly what the bake emitted.
 */
async function loadBakedHandler(entryPath: string): Promise<{ fetch(req: Request): Promise<Response> }> {
  const src = await fs.readFile(entryPath, "utf8");
  // Keep `export const X` as a real local binding (so the handler's bare `manifest` reference still
  // resolves), and capture only the default export onto module.exports.
  // The Node-only startup block (listen when run directly: top-level await, `import.meta`) is not
  // part of the handler and cannot run as a script; the listener has its own test that spawns `node`.
  const runnable = src
    .replace(/\/\/ --- ever: start when run directly[\s\S]*?\/\/ --- end ---\n/, "")
    .replace(/export const /g, "const ")
    .replace(/export default /g, "module.exports.default = ");
  const sandbox: { module: { exports: Record<string, unknown> }; URL: typeof URL; Response: typeof Response } = {
    module: { exports: {} },
    URL,
    Response,
  };
  vm.runInNewContext(runnable, sandbox, { filename: entryPath });
  return sandbox.module.exports.default as { fetch(req: Request): Promise<Response> };
}

const ROUTES: PlannedRoute[] = [
  { route: "/", source: "content/index.md", dir: "content" },
  { route: "/about", source: "content/about.md", dir: "content" },
];

describe("bake-seam · the baked server entry serves heads and 404s unknown routes", () => {
  it("returns 200 for a route that has a committed head", async () => {
    const artifact = artifactFromPlan({ routes: ROUTES });
    const outcome = await bakeLocalBundle(artifact, { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    const handler = await loadBakedHandler(outcome.bundle.runtimeBundleRef);
    const res = await handler.fetch(new Request("https://x.test/about"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ok:");
  });

  it("returns 404 for an UNKNOWN route with no head and no '/' present", async () => {
    const artifact = artifactFromPlan({
      routes: [{ route: "/about", source: "content/about.md", dir: "content" }],
    });
    const outcome = await bakeLocalBundle(artifact, { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    const handler = await loadBakedHandler(outcome.bundle.runtimeBundleRef);
    const res = await handler.fetch(new Request("https://x.test/does-not-exist"));
    expect(res.status).toBe(404); // mutation `: 404` → `: 200` makes this fail
    expect(await res.text()).toBe("not found");
  });

  it("404s an unknown path even WHEN a '/' head exists (exact-match only — no home-head fallback)", async () => {
    const artifact = artifactFromPlan({ routes: ROUTES }); // includes a "/" head
    const outcome = await bakeLocalBundle(artifact, { cwd: repo });
    expect(outcome.baked).toBe(true);
    if (!outcome.baked) return;

    const handler = await loadBakedHandler(outcome.bundle.runtimeBundleRef);
    // An unknown path has NO head and must NOT be rescued by the home head — it is a genuine 404.
    const unknown = await handler.fetch(new Request("https://x.test/unmapped"));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe("not found");

    // REGRESSION GUARD: "/" itself still serves its own head with a real 200.
    const home = await handler.fetch(new Request("https://x.test/"));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("ok:index.html");
  });
});
