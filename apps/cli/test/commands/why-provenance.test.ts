/**
 * `0 why <url>` now RESOLVES real provenance from the on-disk render trace (audit Tier-3: the verb
 * returned an empty note stub (trace wiring was deferred to M2). These tests assert REAL behavior:
 *   - a URL whose trace recorded grounding SourceRefs resolves into facts / skills / data-sources;
 *   - the data/model/kit version triple + tier + cache layer surface from the trace;
 *   - a URL with NO trace returns the distinct `found:false` empty provenance (never invented);
 *   - the command stays READ-ONLY (FR-015): it writes nothing to the repo.
 *
 * Creds-free: a {@link DiskTraceSink} writes the trace (the durable swap for the runtime's in-memory
 * sink); `0 why` reads it back in a SEPARATE step — exactly the shipped flow, no model, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RenderTier, type GenerationTrace } from "@ever-zero/runtime";
import {
  DiskTraceSink,
  explainUrl,
  normalizeRoute,
  bucketForSource,
  TRACE_LOG,
} from "../../src/provenance.js";
import { looksLikeArtifactPath } from "../../src/commands/why.js";
import Why from "../../src/commands/why.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Build a GenerationTrace pinning the given grounding sources + version triple (no model needed). */
function traceWith(sources: GenerationTrace["groundingSnapshot"]["sources"]): GenerationTrace {
  return {
    intent: { collection: "products", filters: { id: "42" }, locale: "en" },
    groundingSnapshot: { sources, dataVersion: "data-abc123" },
    dataVersion: "data-abc123",
    modelVersion: "model-v7",
    kitVersion: "kit-v2",
    seed: 7,
    tier: RenderTier.TemplateFill,
    cacheHit: "miss",
    audience: "human-html",
    timestamp: "2026-06-09T00:00:00.000Z",
  };
}

function makeCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function runWhy(ctx: CommandContext, url: string): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Why as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ args: { url } });
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("provenance helpers (pure)", () => {
  it("normalizeRoute strips origin/query/hash and collapses a trailing slash", () => {
    expect(normalizeRoute("https://example.com/products/42?ref=x#top")).toBe("/products/42");
    expect(normalizeRoute("/pricing/")).toBe("/pricing");
    expect(normalizeRoute("pricing")).toBe("/pricing");
    expect(normalizeRoute("/")).toBe("/");
  });

  it("buckets a SourceRef by kind + path: rag/query → dataSource, .ever/skills → skill, else fact", () => {
    expect(bucketForSource({ uri: "rows://orders", kind: "query" })).toBe("dataSource");
    expect(bucketForSource({ uri: "passage://kb#3", kind: "rag" })).toBe("dataSource");
    expect(bucketForSource({ uri: ".ever/skills/pricing/SKILL.md", kind: "collection" })).toBe("skill");
    expect(bucketForSource({ uri: "content/pricing.md#frontmatter", kind: "collection" })).toBe("fact");
    expect(bucketForSource({ uri: "assets/logo.svg", kind: "asset" })).toBe("fact");
  });
});

describe("0 why <url> — resolves real provenance from the render trace (FR-015)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("resolves SourceRefs into facts / skills / dataSources + the version triple", async () => {
    const sink = new DiskTraceSink(dir);
    await sink.write({
      route: "/products/42",
      trace: traceWith([
        { uri: "content/products/42.md#frontmatter", kind: "collection" },
        { uri: ".ever/skills/pricing/SKILL.md", kind: "collection" },
        { uri: "rows://inventory?id=42", kind: "query" },
      ]),
    });

    const prov = await explainUrl(dir, "https://example.com/products/42?utm=ad");
    expect(prov).toMatchObject({
      url: "/products/42",
      readOnly: true,
      found: true,
      facts: ["content/products/42.md#frontmatter"],
      skills: [".ever/skills/pricing/SKILL.md"],
      dataSources: ["rows://inventory?id=42"],
      triple: { dataVersion: "data-abc123", modelVersion: "model-v7", kitVersion: "kit-v2" },
      tier: "TemplateFill",
      cacheHit: "miss",
    });
  });

  it("returns the most recent trace when a URL was rendered more than once", async () => {
    const sink = new DiskTraceSink(dir);
    await sink.write({ route: "/pricing", trace: traceWith([{ uri: "content/old.md", kind: "collection" }]) });
    await sink.write({ route: "/pricing", trace: traceWith([{ uri: "content/new.md", kind: "collection" }]) });
    const prov = await explainUrl(dir, "/pricing");
    expect(prov.facts).toEqual(["content/new.md"]);
  });

  it("returns found:false (never invented) for a URL with no trace", async () => {
    const prov = await explainUrl(dir, "/never-rendered");
    expect(prov.found).toBe(false);
    expect(prov.facts).toEqual([]);
    expect(prov.triple).toEqual({ dataVersion: null, modelVersion: null, kitVersion: null });
    expect(prov.note).toMatch(/no render trace/i);
  });

  it("the command returns the provenance and writes nothing (READ-ONLY, FR-015)", async () => {
    const sink = new DiskTraceSink(dir);
    await sink.write({ route: "/about", trace: traceWith([{ uri: "content/about.md", kind: "collection" }]) });
    // Snapshot the trace log so we can assert `why` did not mutate it.
    const before = await fs.readFile(path.join(dir, TRACE_LOG), "utf8");

    const res = await runWhy(makeCtx(dir), "/about");
    expect(res.ok).toBe(true);
    expect((res.output as { found: boolean; facts: string[] })).toMatchObject({
      found: true,
      facts: ["content/about.md"],
    });

    const after = await fs.readFile(path.join(dir, TRACE_LOG), "utf8");
    expect(after).toBe(before); // `why` opened no write path.
  });

  it("fails with not-an-ever-repo outside an Ever Zero repo", async () => {
    const ctx = makeCtx(dir);
    ctx.isEverRepo = false;
    const res = await runWhy(ctx, "/x");
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
  });
});

describe("looksLikeArtifactPath — discriminates an artifact path from a render URL/route", () => {
  it("treats code-file paths + build-cache paths as artifacts", () => {
    expect(looksLikeArtifactPath(".ever-build/agent/entry.ts")).toBe(true);
    expect(looksLikeArtifactPath("src/tools/search.tsx")).toBe(true);
    expect(looksLikeArtifactPath("dist/x.mjs")).toBe(true);
    expect(looksLikeArtifactPath(".ever-build/anything")).toBe(true);
  });

  it("treats URLs + routes as render targets (NOT artifacts)", () => {
    expect(looksLikeArtifactPath("https://example.com/products/42")).toBe(false);
    expect(looksLikeArtifactPath("/pricing")).toBe(false);
    expect(looksLikeArtifactPath("pricing")).toBe(false);
    expect(looksLikeArtifactPath("/")).toBe(false);
  });
});

describe("0 why <artifact> — renders materialized-artifact provenance (FR-022, additive)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("explains a committed artifact's provenance (target/strategy/seed/dataVersion/model)", async () => {
    const artifact = ".ever-build/agent/entry.ts";
    const abs = path.join(dir, artifact);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(
      abs,
      [
        "// @ever-generated — build artifact, never a fact; regenerated from facts. DO NOT EDIT.",
        "// @ever-provenance target=runtime:a artifact=.ever-build/agent/entry.ts",
        "// @ever-drift dataVersion=abc123 seed=7 path=ai generator=model:offline-fake",
        "// @ever-source tool:search, agent.model",
        "// DO NOT EDIT.",
        "",
        "export const entry = 1;",
        "",
      ].join("\n"),
      "utf8",
    );

    const res = await runWhy(makeCtx(dir), artifact);
    expect(res.ok).toBe(true);
    expect(res.output).toMatchObject({
      artifact,
      readOnly: true,
      found: true,
      target: "runtime:a",
      strategy: "ai",
      seed: 7,
      dataVersion: "abc123",
      model: "model:offline-fake",
      sourceFacts: ["tool:search", "agent.model"],
      status: "Trusted",
    });
  });

  it("returns found:false (never invented) for an artifact with no provenance record", async () => {
    const res = await runWhy(makeCtx(dir), ".ever-build/never/generated.ts");
    expect(res.ok).toBe(true);
    expect((res.output as { found: boolean; note?: string }).found).toBe(false);
    expect((res.output as { note?: string }).note).toMatch(/materialize provenance/i);
  });
});
