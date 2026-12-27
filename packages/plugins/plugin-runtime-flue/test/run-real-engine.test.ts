/**
 * @ever-zero/plugin-runtime-flue — the REAL in-process engine loader (FR-011).
 *
 * Drives {@link loadRealFlueEngine} + {@link adaptFlueAgent} against REAL on-disk ES modules (written
 * to a temp dir + dynamic-imported through Node's real loader) — NOT a stubbed engine. This proves the
 * seam the audit flagged as unrealized: nothing previously imported the generated entry module to
 * build an engine. The `@flue/runtime` peer stays ABSENT; the generated entry module is what carries
 * the `@flue/runtime` import in production, so exercising the loader over a real `createAgent`-shape
 * module (default-exporting an object with `run`/`stream`) faithfully covers the import→adapt→one-turn
 * path creds-free. The real-@flue leg lives in flue-substrate.live.test.ts (skipIf).
 *
 * Verified: (1) a run-only agent → runOnce delegates + streamOnce wraps as a lone `done`; (2) a
 * stream-only agent → streamOnce delegates + runOnce drains to the terminal event; (3) the whole
 * provider request-path facet resolves the REAL loader over `entryModule` and serves one turn as a
 * born-Untrusted Output; (4) an entry module with no usable default export FAILS LOUD (FR-022).
 */

import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadRealFlueEngine,
  adaptFlueAgent,
  makeFlueRuntime,
} from "../src/index.js";
import { isOutputPayload, unwrap, type Output } from "@ever-zero/core";

// Stage the temp entry modules INSIDE the package tree (test/.tmp) so the module runner's fs allow-
// list permits importing them — an OS-temp path outside the project is rejected by Vite's resolver.
const TMP_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), ".tmp");
mkdirSync(TMP_ROOT, { recursive: true });

const dirs: string[] = [];
function tempModule(basename: string, source: string): string {
  const dir = mkdtempSync(join(TMP_ROOT, "flue-engine-"));
  dirs.push(dir);
  const file = join(dir, basename);
  writeFileSync(file, source, "utf8");
  // Return the ABSOLUTE path — exactly what the kernel threads as the staged entry (the loader
  // normalizes it to a portable file: URL). This exercises toImportSpecifier's real path.
  return file;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("loadRealFlueEngine — imports a REAL entry module + adapts createAgent to one turn (FR-011)", () => {
  it("adapts a RUN-only agent: runOnce delegates; streamOnce wraps the result as a lone `done`", async () => {
    // A createAgent()-shape default export with only `run` (the common Flue agent surface).
    const specifier = tempModule(
      "agent-run.mjs",
      `export default { run: async (input) => ({ type: "done", output: { echoed: input.prompt } }) };`,
    );
    const engine = await loadRealFlueEngine(specifier);

    const ran = await engine.runOnce({ prompt: "hello" });
    expect(ran).toEqual({ type: "done", output: { echoed: "hello" } });

    const events: unknown[] = [];
    for await (const e of engine.streamOnce({ prompt: "hi" })) events.push(e);
    expect(events).toEqual([{ type: "done", output: { type: "done", output: { echoed: "hi" } } }]);
  });

  it("adapts a STREAM-only agent: streamOnce delegates; runOnce drains to the terminal event", async () => {
    const specifier = tempModule(
      "agent-stream.mjs",
      `export default { stream: async function* (input) {
         yield { type: "text", text: "partial-" + input.prompt };
         yield { type: "done", output: { final: input.prompt } };
       } };`,
    );
    const engine = await loadRealFlueEngine(specifier);

    const streamed: unknown[] = [];
    for await (const e of engine.streamOnce({ prompt: "x" })) streamed.push(e);
    expect(streamed).toEqual([
      { type: "text", text: "partial-x" },
      { type: "done", output: { final: "x" } },
    ]);

    // runOnce over a stream-only agent resolves the LAST (terminal) event.
    const ran = await engine.runOnce({ prompt: "y" });
    expect(ran).toEqual({ type: "done", output: { final: "y" } });
  });

  it("the runtime request facet resolves the REAL loader over `entryModule` and serves one turn", async () => {
    let runs = 0;
    // The provider needs a default agent injected (AI codegen path); it never runs here.
    const agent = {
      generate: () => Promise.reject(new Error("unused")),
      stream: () => ({ async *[Symbol.asyncIterator]() {} }),
    } as never;
    const specifier = tempModule(
      "agent-facet.mjs",
      `export default { run: async () => { globalThis.__flueRuns = (globalThis.__flueRuns ?? 0) + 1;
         return { type: "done", output: { text: "Staff Software Engineer" } }; } };`,
    );
    (globalThis as { __flueRuns?: number }).__flueRuns = 0;

    // NO engine injected — the real loader is the ONLY way requestFacet answers (FR-011).
    const runtime = makeFlueRuntime({ agent, entryModule: specifier });
    const handle = await runtime.boot({} as never);
    const facet = runtime.requestFacet(handle);

    const out: Output = await facet.generate("Render the careers detail page");
    runs = (globalThis as { __flueRuns?: number }).__flueRuns ?? 0;
    expect(runs).toBe(1); // exactly one real in-process turn served the render
    expect(isOutputPayload(out)).toBe(true);
    // Born Untrusted — it crosses the trust boundary via unwrap (the policy gate clears it later).
    expect(isOutputPayload(unwrap(out))).toBe(true);
  });

  it("fails LOUD when the entry module has no usable createAgent default export (FR-022)", async () => {
    const specifier = tempModule("agent-bad.mjs", `export const notDefault = 42;`);
    await expect(loadRealFlueEngine(specifier)).rejects.toThrow(/did not default-export a usable/);
  });

  it("adaptFlueAgent over a RUN+STREAM agent prefers the native method on each path", async () => {
    const engine = adaptFlueAgent({
      run: async () => ({ type: "done", output: "R" }),
      stream: async function* () {
        yield { type: "done", output: "S" };
      },
    });
    expect(await engine.runOnce({})).toEqual({ type: "done", output: "R" });
    const got: unknown[] = [];
    for await (const e of engine.streamOnce({})) got.push(e);
    expect(got).toEqual([{ type: "done", output: "S" }]);
  });
});
