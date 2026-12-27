/**
 * T044 — the latency/amplifier guard for the 037 materialization engine.
 * @ever-zero/runtime · packages/runtime/test/materialize-cost.test.ts
 *
 * Role: a perf/guardrail proving the cache makes generation a ONE-TIME, per-`dataVersion` charge — it
 * never re-pays the model on cosmetic churn and never amplifies a one-tool edit into N regenerations.
 * Two load-bearing claims:
 *   1. COSMETIC-STABLE: editing a fact in a way that does not change its canonicalized bytes (CRLF↔LF,
 *      trailing whitespace, surrounding blank lines) leaves the per-artifact `dataVersion` UNCHANGED,
 *      so the cache HITS and ZERO model calls happen (FR-014, NFR-003; acceptance #11). The git SHA may
 *      have moved; `dataVersion` is a content hash of the gathered fact subset, not the commit.
 *   2. NO AMPLIFICATION: with N AI tools cached, editing ONE tool's source fact misses ONLY that one
 *      artifact's cache entry → EXACTLY ONE regeneration (one model call), and the other N-1 tools stay
 *      cache HITS (FR-015; acceptance #10). Generation is per-artifact, never per-repo.
 *
 * The model-call lever is the OFFLINE AgentProvider's `onCall` spy (creds-free, deterministic). The
 * engine under build is NEVER mocked — only the consumed seams are scripted fakes. Negative-control:
 * making `dataVersion` whole-repo (so a cosmetic edit busts every entry) turns claim 1 RED; regenerating
 * the whole manifest on a one-tool edit turns claim 2 RED — the guard is not vacuous.
 *
 * FR/CON: FR-014 (content hash, not git SHA), FR-015 (per-artifact locality), NFR-003 (cache-first,
 *   generation is the exception). tasks.md T044. Edge case / perf.
 */

import { describe, it, expect } from "vitest";
import { unwrap } from "@ever-zero/core";
import type { FactBundle } from "@ever-zero/core";
import { materialize } from "../src/materialize/driver.js";
import { regenerateArtifact } from "../src/materialize/regenerate.js";
import { dataVersionFor, makeFactEntry as engineMakeFactEntry } from "../src/materialize/gather.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import {
  defaultLayout,
  makeFakeTarget,
  makeFakeAgent,
  makeFakeGrounding,
  makeFakeCache,
  makeFakePolicyGate,
  makeFakeRuntimeValidator,
  makeEmitSpy,
  makeFakeLayout,
  makeBundle,
  makeFactEntry,
  aiToolDescriptor,
  makeDescriptor,
} from "./fixtures/materialize-fakes.js";

// ---------------------------------------------------------------------------
// Claim 1 — cosmetic edits do not bust the cache (zero model calls).
// ---------------------------------------------------------------------------

/** The canonical tool YAML; the cosmetic variants below must hash to the same `dataVersion`. */
const TOOL_YAML = "name: search\ndescription: search the web\ninput: { q: string }\noutput: { hits: string[] }\n";
/** A cosmetically-edited variant: CRLF line endings, trailing spaces, and a wrapping blank line. */
const TOOL_YAML_COSMETIC = "\r\nname: search   \r\ndescription: search the web\t\r\ninput: { q: string }\r\noutput: { hits: string[] }\r\n\r\n";

function readFactFrom(text: Record<string, string>) {
  return (ref: { source: string; key: string }) => {
    const v = text[`${ref.source}:${ref.key}`];
    return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
  };
}

function makeCostDeps(factText: Record<string, string>, over: Record<string, unknown> = {}) {
  const spy = makeEmitSpy();
  const agentCalls: string[] = [];
  return {
    spy,
    agentCalls,
    deps: {
      // ONE AI tool so the model-call count is unambiguous.
      target: makeFakeTarget({ artifacts: [aiToolDescriptor()] }),
      agent: makeFakeAgent({ onCall: (w) => agentCalls.push(w) }),
      grounding: makeFakeGrounding(),
      cache: makeFakeCache(),
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      readFact: readFactFrom(factText),
      emit: spy.emit,
      log: () => {},
      ...over,
    },
  };
}

describe("materialize cost guard — cosmetic edits cost zero model calls (T044, FR-014/NFR-003)", () => {
  it("a cosmetic fact edit yields the SAME dataVersion (content hash, not git SHA)", () => {
    // Build the bundle through the ENGINE's gather.makeFactEntry (the real normalization path), so this
    // exercises the engine's cosmetic-stable hashing — not a fixture's separate normalizer.
    const ref = { source: "tool" as const, key: "tools/search" };
    const canonical: FactBundle = {
      entries: new Map([[`${ref.source}:${ref.key}`, engineMakeFactEntry(ref, TOOL_YAML, "fixture")]]),
    };
    const cosmetic: FactBundle = {
      entries: new Map([[`${ref.source}:${ref.key}`, engineMakeFactEntry(ref, TOOL_YAML_COSMETIC, "fixture")]]),
    };
    const desc = aiToolDescriptor();
    expect(dataVersionFor(desc, cosmetic)).toBe(dataVersionFor(desc, canonical));
  });

  it("a cosmetic edit re-run is a cache HIT → ZERO model calls (generation is paid once per dataVersion)", async () => {
    // First build over the canonical fact → exactly one model call (the one AI tool).
    const first = makeCostDeps({ "tool:tools/search": TOOL_YAML });
    await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, first.deps);
    expect(first.agentCalls).toEqual(["generate"]);

    // Second build over the SAME cache, but with a COSMETICALLY-edited fact → same dataVersion → hit.
    const second = makeCostDeps({ "tool:tools/search": TOOL_YAML_COSMETIC }, { cache: first.deps.cache });
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, second.deps);
    expect(unwrap(out).length).toBe(1);
    expect(second.agentCalls).toEqual([]); // ZERO model calls on the cosmetic re-run (FR-014/NFR-003)
  });
});

// ---------------------------------------------------------------------------
// Claim 2 — editing one of N tools regenerates exactly ONE artifact, not N.
// ---------------------------------------------------------------------------

const N = 5;

/** N AI-tool descriptors, each fed by its OWN source fact (`tool:tools/t<i>`). */
function nToolDescriptors() {
  return Array.from({ length: N }, (_v, i) =>
    makeDescriptor("tool-module", `tools/t${i}.ts`, [{ source: "tool" as const, key: `tools/t${i}` }], { generatorHint: "ai" }),
  );
}

/** A FactBundle with N tool facts; `editedIndex` (if given) gets a changed body (a new dataVersion). */
function nToolBundle(editedIndex?: number): FactBundle {
  return makeBundle(
    Array.from({ length: N }, (_v, i) =>
      makeFactEntry(
        "tool",
        `tools/t${i}`,
        i === editedIndex
          ? `name: t${i}\ndescription: EDITED body for t${i}\ninput: { q: string }\n`
          : `name: t${i}\ndescription: tool number ${i}\ninput: { q: string }\n`,
      ),
    ),
  );
}

/** A layout resolving every `tool:tools/t<i>` to a recognized origin. */
function nToolLayout() {
  const origins: Record<string, string> = {};
  for (let i = 0; i < N; i += 1) origins[`tool:tools/t${i}`] = `tools/t${i}.yaml`;
  return makeFakeLayout(origins);
}

describe("materialize cost guard — editing one of N tools regenerates exactly ONE (T044, FR-015)", () => {
  it("after N tools are cached, editing ONE source fact regenerates exactly ONE artifact (not N)", async () => {
    const cache = makeFakeCache();
    const descriptors = nToolDescriptors();

    // --- Phase 1: first build of all N tools (each is a model call once). ---
    const firstCalls: string[] = [];
    const firstAgent = makeFakeAgent({ onCall: (w) => firstCalls.push(w) });
    const baseDeps = {
      target: makeFakeTarget({ artifacts: descriptors }),
      agent: firstAgent,
      grounding: makeFakeGrounding(),
      cache,
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      readFact: readFactFrom(
        Object.fromEntries(
          Array.from({ length: N }, (_v, i) => [`tool:tools/t${i}`, `name: t${i}\ndescription: tool number ${i}\ninput: { q: string }\n`]),
        ),
      ),
      emit: makeEmitSpy().emit,
      log: () => {},
    };
    await materialize("runtime:a", nToolLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, baseDeps);
    expect(firstCalls.length).toBe(N); // N tools → N model calls on the cold build

    // --- Phase 2: edit ONE tool's fact, regenerate each artifact surgically over the SAME cache. ---
    const editedIndex = 2;
    const editedBundle = nToolBundle(editedIndex);
    let regenCalls = 0;
    const regenAgent = makeFakeAgent({ onCall: () => { regenCalls += 1; } });

    const results: { path: string; regenerated: boolean }[] = [];
    for (const descriptor of descriptors) {
      const result = await regenerateArtifact(descriptor, editedBundle, cache, {
        target: "runtime:a",
        seed: 7,
        agent: regenAgent,
        requireGolden: false,
        maxRetries: 1,
        strictness: "baseline",
        typecheck: async () => ({ ok: true }),
        runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
        commit: false,
        log: () => {},
      });
      results.push({ path: descriptor.path, regenerated: result.regenerated });
    }

    // EXACTLY ONE artifact regenerated — the edited one. The other N-1 stayed cache hits.
    const regenerated = results.filter((r) => r.regenerated).map((r) => r.path);
    expect(regenerated).toEqual([`tools/t${editedIndex}.ts`]);
    expect(regenCalls).toBe(1); // exactly ONE model call, not N (no amplification, FR-015)

    // The unaffected artifacts are all hits (no regeneration).
    const hits = results.filter((r) => !r.regenerated).map((r) => r.path);
    expect(hits.length).toBe(N - 1);
  });

  it("re-running with NO edit regenerates ZERO artifacts (every dataVersion is unchanged → all hits)", async () => {
    const cache = makeFakeCache();
    const descriptors = nToolDescriptors();
    const factText = Object.fromEntries(
      Array.from({ length: N }, (_v, i) => [`tool:tools/t${i}`, `name: t${i}\ndescription: tool number ${i}\ninput: { q: string }\n`]),
    );
    const baseDeps = {
      target: makeFakeTarget({ artifacts: descriptors }),
      agent: makeFakeAgent(),
      grounding: makeFakeGrounding(),
      cache,
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      readFact: readFactFrom(factText),
      emit: makeEmitSpy().emit,
      log: () => {},
    };
    await materialize("runtime:a", nToolLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, baseDeps);

    // Regenerate every artifact over the UNCHANGED facts → all hits, zero model calls.
    const unchanged = nToolBundle(); // no edited index
    let regenCalls = 0;
    let regeneratedCount = 0;
    for (const descriptor of descriptors) {
      const result = await regenerateArtifact(descriptor, unchanged, cache, {
        target: "runtime:a",
        seed: 7,
        agent: makeFakeAgent({ onCall: () => { regenCalls += 1; } }),
        requireGolden: false,
        maxRetries: 1,
        strictness: "baseline",
        typecheck: async () => ({ ok: true }),
        runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
        commit: false,
        log: () => {},
      });
      if (result.regenerated) regeneratedCount += 1;
    }
    expect(regeneratedCount).toBe(0);
    expect(regenCalls).toBe(0);
  });
});
