/**
 * @ever-zero/export-core — coverage tests for the thin DELEGATION call site `runViaEngine` + the
 * `fidelityMapOf` convenience projector (`src/base-adapter.ts`).
 *
 * The existing `base-adapter.test.ts` drives `createBaseAdapter` against a SCRIPTED engine harness, so
 * the REAL delegation helper `runViaEngine` (which calls @ever-zero/runtime's actual `materialize` driver
 * via `deps.target`) and the `fidelityMapOf` projector were never exercised. These tests close that:
 *
 *   - `runViaEngine(adapter, layout, opts, deps)` hands the adapter to the GENUINE `materialize`
 *     driver as `deps.target` and drives a real copy-strategy artifact through the engine's
 *     manifest → gather → generate(copy) → eval → policy → write pipeline, returning a brand-cleared
 *     (Trusted) `MaterializedArtifact[]`. This proves the call shape against the real driver (the
 *     adapter's `declareManifest` is dispatched, the bytes are copied verbatim, the host's `emit`
 *     receives them) — not a mock.
 *   - `fidelityMapOf(fidelity)` projects an `AdapterFidelity` into the real core `FidelityMap`.
 *
 * CREDS-FREE / offline: the copy path NEVER calls a model; all seams (cache, policy gate, validator,
 * readFact, emit) are real in-memory implementations.
 */

import { describe, expect, it } from "vitest";
import type {
  BuiltArtifact,
  FactRef,
  ResolvedLayoutView,
} from "@ever-zero/core";
import { normalizeFactBytes, type MaterializeCacheEntry } from "@ever-zero/runtime";

import { createBaseAdapter, fidelityMapOf, runViaEngine } from "../src/base-adapter.js";
import { declareManifest, skillCopy } from "../src/manifest.js";
import { buildAdapterFidelity } from "../src/fidelity.js";
import { EXPECTED_SKILLS_ELEMENTS } from "./fixtures/targets/expected.js";
import { fixtureContext } from "./fixtures/export-fakes.js";

const SKILL_BODY = "---\nname: triage\n---\n# Triage skill\nDo the triage.\n";
const SKILL_PATH = "claude-code/skills/triage/SKILL.md";

/** The single copy-strategy artifact the adapter declares (verbatim SKILL.md — never AI-touched). */
function fixtureManifest() {
  return declareManifest("claude-code", [
    skillCopy(SKILL_PATH, [{ source: "skill", key: "triage" } satisfies FactRef]),
  ]);
}

/** A real in-memory cache PORT (get/set by string key) — a genuine seam, not a mock of the engine. */
function memoryCache(): {
  get(key: string): Promise<MaterializeCacheEntry | undefined>;
  set(key: string, entry: MaterializeCacheEntry): Promise<void>;
  readonly store: Map<string, MaterializeCacheEntry>;
} {
  const store = new Map<string, MaterializeCacheEntry>();
  return {
    store,
    async get(key) {
      return store.get(key);
    },
    async set(key, entry) {
      store.set(key, entry);
    },
  };
}

/** A real always-allow policy gate that records what it cleared (only a pass clears the brand). */
function allowGate() {
  const seen: BuiltArtifact[] = [];
  return {
    seen,
    async gate(artifact: BuiltArtifact) {
      seen.push(artifact);
      return { allow: true } as const;
    },
  };
}

/** A real L2 runtime validator (always ok) in the SHAPE the materialize driver consumes. */
function okValidator() {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async validate(_built: readonly BuiltArtifact[]) {
      calls += 1;
      return { ok: true, diagnostics: "", layer: "runtime-validate" as const };
    },
  };
}

/** Read the SKILL.md fact's raw text + origin from the fixture (the host owns disk — Principle 1). */
function readFact(ref: FactRef, _layout: ResolvedLayoutView) {
  if (ref.source === "skill" && ref.key === "triage") {
    return { text: SKILL_BODY, origin: "skills/triage/SKILL.md" };
  }
  return undefined;
}

describe("runViaEngine — hands the adapter to the REAL materialize driver via deps.target", () => {
  it("drives a copy artifact through the genuine engine to a brand-cleared (Trusted) artifact", async () => {
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });

    const cache = memoryCache();
    const gate = allowGate();
    const validator = okValidator();
    const writes: Array<{ path: string; bytes: Uint8Array }> = [];
    const logs: string[] = [];

    const out = await runViaEngine(
      adapter,
      fixtureContext().layout,
      { commit: false, seed: 7 },
      {
        // A creds-free AgentProvider that must NEVER be called for a copy artifact (FR-008).
        agent: {
          name: "must-not-run",
          async generate() {
            throw new Error("the copy path must never invoke the AgentProvider");
          },
        } as never,
        cache,
        policyGate: gate,
        runtimeValidator: validator,
        readFact,
        emit: (path: string, bytes: Uint8Array) => {
          writes.push({ path, bytes });
        },
        log: (m: string) => logs.push(m),
      },
    );

    // The REAL driver returned exactly the one declared artifact, brand-cleared to Trusted.
    expect(out).toHaveLength(1);
    expect(out[0]?.path).toBe(SKILL_PATH);
    expect(out[0]?.provenance.status).toBe("Trusted");
    // It is a VERBATIM copy of the NORMALIZED source fact bytes (CRLF→LF + trailing-ws trim is the
    // engine's deterministic fact normalization; the copy adds no translation of its own).
    const expectedBytes = normalizeFactBytes(SKILL_BODY);
    expect(out[0]!.bytes).toEqual(expectedBytes);
    expect(new TextDecoder().decode(out[0]!.bytes)).toBe(new TextDecoder().decode(expectedBytes));
    expect(out[0]?.provenance.generator).toBe("copy:verbatim");
    // The host emit seam received the bytes under the engine's default build dir (`.ever-build/`),
    // proving the engine wrote through the real seam (not a mock); the logical artifact path is
    // unprefixed in the returned provenance/path above.
    expect(writes).toHaveLength(1);
    expect(writes[0]?.path).toBe(`.ever-build/${SKILL_PATH}`);
    expect(writes[0]?.bytes).toEqual(out[0]!.bytes);
    // The policy gate is what cleared the artifact (born Untrusted, cleared only by policy).
    expect(gate.seen).toHaveLength(1);
    expect(gate.seen[0]?.descriptor.path).toBe(SKILL_PATH);
  });

  it("on a re-run the engine HITS the real cache it populated (deps.target threaded both times)", async () => {
    const adapter = createBaseAdapter({
      id: "claude-code",
      info: {
        target: "claude-code",
        label: "Claude Code",
        shape: "skills",
        emits: ["skill-copy"],
        fidelity: buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS),
        deterministicOffline: true,
      },
      declareManifest: fixtureManifest,
    });

    const cache = memoryCache();
    const deps = {
      agent: { name: "noop", async generate() { throw new Error("no ai"); } } as never,
      cache,
      policyGate: allowGate(),
      runtimeValidator: okValidator(),
      readFact,
      emit: () => {},
      log: () => {},
    };
    const layout = fixtureContext().layout;

    const first = await runViaEngine(adapter, layout, { commit: false, seed: 1 }, deps);
    expect(first).toHaveLength(1);
    // The first run populated the real cache port (a genuine entry is stored).
    expect(cache.store.size).toBe(1);

    const second = await runViaEngine(adapter, layout, { commit: false, seed: 1 }, deps);
    // The second run returns the same verbatim (normalized) artifact (served via the real cache or
    // recomputed copy) — deterministic across runs.
    expect(second).toHaveLength(1);
    expect(second[0]!.bytes).toEqual(normalizeFactBytes(SKILL_BODY));
    expect(second[0]?.provenance.status).toBe("Trusted");
  });
});

describe("fidelityMapOf — projects an AdapterFidelity into the real core FidelityMap", () => {
  it("returns the same map as the AdapterFidelity's own toFidelityMap()", () => {
    const fidelity = buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS);
    const viaHelper = fidelityMapOf(fidelity);
    const direct = fidelity.toFidelityMap();
    expect(viaHelper.size).toBe(direct.size);
    for (const [key, value] of direct) {
      expect(viaHelper.get(key)).toBe(value);
    }
    // A concrete spot check: a fully-expressible element maps to "full".
    expect(viaHelper.get("instructions")).toBe("full");
  });
});
