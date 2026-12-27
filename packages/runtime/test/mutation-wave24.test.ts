/**
 * Mutation-killing tests for the runtime's behaviour-defining seams.
 *
 * Each `describe` below was driven by a SURVIVING mutant — a single representative source mutation
 * that the existing suites failed to catch (suite stayed green). The asserts here pin the EXACT
 * behaviour the mutant broke, so they now fail under that mutation = genuine, non-padding tests.
 *
 *  - SURVIVOR (tiers/select.ts · TemplateRegistry.prune): the version-mismatch predicate `model !==
 *    || kit !==` was flippable to `&&` (only prune when BOTH bump) and the return count was
 *    untested — `prune` had ZERO direct coverage. These tests pin the per-template OR semantics and
 *    the pruned-count return.
 *  - SURVIVOR (cache/policy.ts · PolicyResolver.policyFor): the longest-prefix boundary guard
 *    `startsWith(`${pattern}/`)` was flippable to a bare `startsWith(pattern)` — a sibling route
 *    sharing a string prefix (`/jobsearch` vs a `/jobs` policy) would leak the wrong policy. These
 *    tests pin the path-segment boundary.
 *  - SURVIVOR (pipeline/ground.ts · makeGround): the whole stage was untested — the row→ref mapping
 *    guard (`typeof uri === "string" && uri.length > 0`, the `uri ?? id` fallback), the query
 *    builder's `.filter(Boolean)`, the pre-Resolve throw, and the error wrapping. These tests drive
 *    the real async stage over a scripted GroundingProvider.
 *
 * Creds-free, offline-deterministic, no network — every input is a literal or a scripted fake.
 */

import { describe, it, expect, vi } from "vitest";
import {
  TemplateRegistry,
  intentShape,
  PolicyResolver,
  DEFAULT_POLICY,
  type DistilledTemplate,
  type GroundingRef,
} from "../src/index.js";
import { makeGround, computeDataVersion } from "../src/pipeline/ground.js";
import { initialContext } from "../src/pipeline/context.js";
import type { GroundingProvider } from "../src/providers.js";
import type { PipelineContext } from "../src/pipeline/context.js";
import type { RenderRequest } from "../src/types.js";

const versions = { modelVersion: "m0", kitVersion: "k0" };

function tpl(shape: string, v = versions): DistilledTemplate {
  return { id: `tpl_${shape}`, intentShape: shape, ...v };
}

// ---------------------------------------------------------------------------
// SURVIVOR: TemplateRegistry.prune — model/kit version pinning (§10) was untested.
// ---------------------------------------------------------------------------

describe("TemplateRegistry.prune (version-pinning sweep — §10)", () => {
  it("prunes a template when EITHER the model OR the kit bumped (per-template OR semantics)", () => {
    // Mutant `model !== || kit !==` → `model !== && kit !==` would keep partially-stale templates.
    const reg = new TemplateRegistry();
    const onlyModelStale = intentShape("/a", ["x"]); // distilled under an OLD model, current kit
    const onlyKitStale = intentShape("/b", ["x"]); // distilled under an OLD kit, current model
    const current = intentShape("/c", ["x"]); // distilled under the current model+kit
    reg.register(tpl(onlyModelStale, { modelVersion: "OLD", kitVersion: "k0" }));
    reg.register(tpl(onlyKitStale, { modelVersion: "m0", kitVersion: "OLD" }));
    reg.register(tpl(current, versions));

    const removed = reg.prune(versions.modelVersion, versions.kitVersion);

    // BOTH partially-stale templates must be swept — a single-axis bump is enough to invalidate.
    expect(removed).toBe(2);
    expect(reg.has(onlyModelStale)).toBe(false);
    expect(reg.has(onlyKitStale)).toBe(false);
    // The matching-version template SURVIVES the prune.
    expect(reg.has(current)).toBe(true);
    expect(reg.size()).toBe(1);
  });

  it("returns 0 and keeps everything when nothing is stale", () => {
    // Mutant returning a constant / mis-counting would diverge from the real pruned count here.
    const reg = new TemplateRegistry();
    reg.register(tpl(intentShape("/a", ["x"])));
    reg.register(tpl(intentShape("/b", ["x"])));
    expect(reg.prune(versions.modelVersion, versions.kitVersion)).toBe(0);
    expect(reg.size()).toBe(2);
  });

  it("prunes EVERY template when both axes bump, returning the full count", () => {
    const reg = new TemplateRegistry();
    reg.register(tpl(intentShape("/a", ["x"])));
    reg.register(tpl(intentShape("/b", ["x"])));
    reg.register(tpl(intentShape("/c", ["x"])));
    expect(reg.prune("m1", "k1")).toBe(3);
    expect(reg.size()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// SURVIVOR: PolicyResolver.policyFor — the longest-prefix PATH-BOUNDARY guard.
// ---------------------------------------------------------------------------

describe("PolicyResolver.policyFor (path-boundary longest-prefix — FR-022)", () => {
  it("does NOT leak a prefix policy to a sibling route that merely shares the string prefix", () => {
    // Mutant `startsWith(`${pattern}/`)` → `startsWith(pattern)` would match `/jobsearch` to `/jobs`.
    const resolver = new PolicyResolver({
      "/jobs": { exactMatchOnly: true, namespace: "per-visitor" },
    });
    // The declared route + a true child segment DO match.
    expect(resolver.policyFor("/jobs").exactMatchOnly).toBe(true);
    expect(resolver.policyFor("/jobs/123").exactMatchOnly).toBe(true);
    // A sibling sharing the string prefix but NOT a path segment must fall through to the default.
    expect(resolver.policyFor("/jobsearch")).toBe(DEFAULT_POLICY);
    expect(resolver.policyFor("/jobs-archive")).toBe(DEFAULT_POLICY);
  });

  it("resolves the LONGEST matching path-boundary prefix, not the first or shortest", () => {
    const resolver = new PolicyResolver({
      "/jobs": { exactMatchOnly: false, namespace: "shared" },
      "/jobs/secret": { exactMatchOnly: true, namespace: "per-visitor" },
    });
    // The deeper prefix wins for a route under it…
    expect(resolver.policyFor("/jobs/secret/x").namespace).toBe("per-visitor");
    // …while a route under only the shallow prefix keeps the shallow policy.
    expect(resolver.policyFor("/jobs/public").namespace).toBe("shared");
    // And `/jobs/secretly` (string-prefix of `/jobs/secret`, not a child) gets the SHALLOW policy,
    // never the deep one — the boundary guard applies at every level.
    expect(resolver.policyFor("/jobs/secretly").namespace).toBe("shared");
  });
});

// ---------------------------------------------------------------------------
// SURVIVOR: makeGround — the entire grounding STAGE was untested.
// ---------------------------------------------------------------------------

function resolvedCtx(req: Partial<RenderRequest> = {}): PipelineContext {
  const request: RenderRequest = {
    route: "/jobs",
    intent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" },
    audience: "human-html" as RenderRequest["audience"],
    visitorClass: { locale: "en-US" } as RenderRequest["visitorClass"],
    requester: "human",
    seed: 1,
    ...req,
  };
  return { ...initialContext(new Request("https://x.local/jobs")), request };
}

/** A scripted GroundingProvider returning a fixed row list (SourceRef-shaped: { id, uri? }). */
function scriptedGrounding(rows: Array<{ id?: string; uri?: string }>): {
  provider: GroundingProvider;
  calls: Array<{ query: string; filters: unknown }>;
} {
  const calls: Array<{ query: string; filters: unknown }> = [];
  const provider: GroundingProvider = {
    async retrieve(query: string, filters?: unknown) {
      calls.push({ query, filters });
      return rows as unknown as Awaited<ReturnType<GroundingProvider["retrieve"]>>;
    },
  };
  return { provider, calls };
}

describe("makeGround (stage 3 · §7 step 3, §13.1)", () => {
  it("maps each row to a provenance ref via `uri ?? id`, preferring uri when present", async () => {
    const { provider } = scriptedGrounding([
      { uri: "jobs/a.md", id: "id-a" }, // uri wins over id
      { id: "jobs/b" }, // falls back to id
    ]);
    const out = await makeGround(provider)(resolvedCtx());
    expect(out.snapshot?.sources).toEqual([
      { uri: "jobs/a.md", kind: "collection" },
      { uri: "jobs/b", kind: "collection" },
    ]);
  });

  it("SKIPS a row carrying no provenance pointer (no uri AND no id) — never mints an undefined ref", async () => {
    // Mutant on `uri.length > 0` (→ `>= 0`) or dropping the typeof guard would admit a hole.
    const { provider } = scriptedGrounding([
      { uri: "jobs/keep.md" },
      {}, // no uri, no id → must be skipped
      { uri: "" }, // empty-string uri → no pointer → must be skipped
      { id: "" }, // empty-string id → no pointer → must be skipped
    ]);
    const out = await makeGround(provider)(resolvedCtx());
    expect(out.snapshot?.sources).toEqual([{ uri: "jobs/keep.md", kind: "collection" }]);
    // Every emitted ref carries a non-empty uri (the no-hole guarantee, FR-010).
    for (const s of out.snapshot!.sources) {
      expect(typeof s.uri).toBe("string");
      expect(s.uri.length).toBeGreaterThan(0);
    }
  });

  it("computes the snapshot dataVersion as computeDataVersion over the kept refs", async () => {
    const rows = [{ uri: "jobs/a.md" }, { uri: "jobs/b.md" }];
    const { provider } = scriptedGrounding(rows);
    const out = await makeGround(provider)(resolvedCtx());
    const expectedRefs: GroundingRef[] = [
      { uri: "jobs/a.md", kind: "collection" },
      { uri: "jobs/b.md", kind: "collection" },
    ];
    expect(out.snapshot?.dataVersion).toBe(computeDataVersion(expectedRefs));
  });

  it("builds the retrieval query from route + collection + filter VALUES, dropping falsy parts", async () => {
    // Mutant removing `.filter(Boolean)` would leak empty strings into the joined query.
    const { provider, calls } = scriptedGrounding([{ uri: "x.md" }]);
    await makeGround(provider)(
      resolvedCtx({
        route: "/jobs",
        intent: { collection: "jobs", filters: { team: "robotics", loc: "" }, locale: "en-US" },
      }),
    );
    expect(calls).toHaveLength(1);
    // route, collection, the non-empty filter value — joined by single spaces, empties dropped.
    expect(calls[0]!.query).toBe("/jobs jobs robotics");
    expect(calls[0]!.filters).toEqual({ team: "robotics", loc: "" });
  });

  it("throws a `grounding-failed` RuntimeError when Ground runs before Resolve produced a request", async () => {
    // Mutant flipping `if (!ctx.request)` would silently proceed with an undefined request.
    const { provider } = scriptedGrounding([{ uri: "x.md" }]);
    const bare = initialContext(new Request("https://x.local/"));
    await expect(makeGround(provider)(bare)).rejects.toMatchObject({ code: "grounding-failed" });
  });

  it("wraps a provider error as a `grounding-failed` RuntimeError (never leaks the raw throw)", async () => {
    const provider: GroundingProvider = {
      async retrieve() {
        throw new Error("backend exploded");
      },
    };
    await expect(makeGround(provider)(resolvedCtx())).rejects.toMatchObject({
      code: "grounding-failed",
    });
  });

  it("does not mutate the input context (returns a new ctx with the snapshot added)", async () => {
    const { provider } = scriptedGrounding([{ uri: "x.md" }]);
    const ctx = resolvedCtx();
    const out = await makeGround(provider)(ctx);
    expect(ctx.snapshot).toBeUndefined(); // original untouched
    expect(out).not.toBe(ctx);
    expect(out.request).toBe(ctx.request);
  });
});
