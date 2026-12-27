/**
 * @ever-zero/plugin-runtime-flue · test/cache-commit.test.ts — T015: cache key + commit marking.
 *
 * Generated Flue `.ts` is keyed on `(target='runtime:flue', dataVersion, seed, artifactPath)` over the
 *   037 `CacheProviderRef` (Principle 4): the cache-only DEFAULT writes to the gitignored build cache
 *   (`runtime.codegen.outDir`, never under `.ever/`); `commit_generated:true` writes a CLEARLY-MARKED
 *   artifact (`@ever-generated` banner + `linguist-generated` + a dataVersion/seed drift line) that
 *   requires a golden eval (FR-007/Principle 10). A re-run with the same key is a HIT (no regenerate);
 *   a one-fact edit bumps only THAT artifact's dataVersion → only that artifact regenerates.
 *
 * Drives the U1 recording cache fake (REAL key/commit logic). Creds-free + deterministic. RED until T025/T030.
 */

import { describe, expect, it } from "vitest";

import { flueCacheKey, flueCacheKeyString, markGeneratedArtifact, resolveOutDir } from "../src/cache.js";
import { DEFAULT_FLUE_OUTPUT_DIR } from "../src/config.js";
import { makeFakeCache } from "./fixtures/flue-fakes.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

describe("flueCacheKey — (runtime:flue, dataVersion, seed, artifactPath)", () => {
  it("carries the Flue target id + the load-bearing key dimensions", () => {
    const key = flueCacheKey("dv-1", 7, "agents/support.ts");
    expect(key.target).toBe("runtime:flue");
    expect(key.dataVersion).toBe("dv-1");
    expect(key.seed).toBe(7);
    expect(key.artifactPath).toBe("agents/support.ts");
  });

  it("the string key is stable + distinct per artifact / dataVersion / seed", () => {
    const a = flueCacheKeyString("dv-1", 7, "agents/support.ts");
    expect(a).toBe(flueCacheKeyString("dv-1", 7, "agents/support.ts")); // stable
    expect(a).not.toBe(flueCacheKeyString("dv-2", 7, "agents/support.ts")); // dataVersion
    expect(a).not.toBe(flueCacheKeyString("dv-1", 8, "agents/support.ts")); // seed
    expect(a).not.toBe(flueCacheKeyString("dv-1", 7, "tools/search.ts")); // artifact
  });
});

describe("output dir — gitignored build cache, NEVER under .ever/", () => {
  it("defaults to the gitignored build cache, not the data repo", () => {
    expect(resolveOutDir({})).toBe(DEFAULT_FLUE_OUTPUT_DIR);
    expect(resolveOutDir({}).startsWith(".ever/")).toBe(false);
  });

  it("honors a configured codegen outDir", () => {
    expect(resolveOutDir({ outDir: ".ever-build/flue" })).toBe(".ever-build/flue");
  });
});

describe("markGeneratedArtifact — the clearly-marked committed artifact (commit_generated:true)", () => {
  it("prepends an @ever-generated banner + linguist-generated + a dataVersion/seed drift line", () => {
    const marked = markGeneratedArtifact(enc.encode("export default 1;"), {
      dataVersion: "dv-1",
      seed: 7,
    });
    const text = dec.decode(marked);
    expect(text).toMatch(/@ever-generated|@generated/);
    expect(text).toMatch(/linguist-generated/);
    expect(text).toContain("dv-1");
    expect(text).toContain("7");
    // The original source survives below the banner (reviewable, reversible — Principle 10).
    expect(text).toContain("export default 1;");
  });
});

describe("cache hit/miss locality over the recording CacheProvider", () => {
  it("a re-run with the same key is a HIT (no second set)", () => {
    const cache = makeFakeCache();
    const key = flueCacheKeyString("dv-1", 7, "agents/support.ts");
    // miss → set
    if (cache.get?.(key) === undefined) cache.set?.(key, enc.encode("a"));
    // re-run: hit → no set
    const before = cache.calls.filter((c) => c.op === "set").length;
    if (cache.get?.(key) === undefined) cache.set?.(key, enc.encode("a"));
    const after = cache.calls.filter((c) => c.op === "set").length;
    expect(after).toBe(before); // hit on re-run, no regeneration
  });

  it("a one-fact change bumps only THAT artifact's key (per-artifact regeneration)", () => {
    const agentV1 = flueCacheKeyString("agent-dv-1", 7, "agents/support.ts");
    const toolV1 = flueCacheKeyString("tool-dv-1", 7, "tools/search.ts");
    // edit one fact → only the agent's dataVersion changes.
    const agentV2 = flueCacheKeyString("agent-dv-2", 7, "agents/support.ts");
    const toolStill = flueCacheKeyString("tool-dv-1", 7, "tools/search.ts");
    expect(agentV2).not.toBe(agentV1); // the edited artifact regenerates
    expect(toolStill).toBe(toolV1); // the untouched artifact is a cache hit
  });
});
