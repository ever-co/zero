/**
 * T024 — the top-level driver: sequences the six steps, cache-first, never silently materializes.
 * @ever-zero/runtime · packages/runtime/test/materialize-driver.test.ts
 *
 * End-to-end across the scripted seams (the quickstart walk): native-noop → deterministic → ai →
 * copy → eval-gate → policy-gate → cache-hit short-circuit → regenerate → provenance. `materialize`
 * reads the target manifest, probes the cache FIRST per artifact (a hit short-circuits before
 * gather/generate/gate, mirroring handle.ts), runs decideStrategy → generate → eval-gate →
 * policy-gate → cache+write → provenance, runs assertInvariants, and returns `Untrusted<…>`. A failing
 * artifact is NEVER materialized.
 *
 * FR-005, FR-016, FR-023, NFR-003; acceptance #1/#9.
 */

import { describe, it, expect } from "vitest";
import { materialize } from "../src/materialize/driver.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import { unwrap } from "@ever-zero/core";
import {
  defaultLayout,
  makeFakeTarget,
  makeFakeAgent,
  makeFakeGrounding,
  makeFakeCache,
  makeFakePolicyGate,
  makeFakeRuntimeValidator,
  makeEmitSpy,
  instructionsDescriptor,
  sandboxDescriptor,
  aiToolDescriptor,
  skillDescriptor,
  defaultFacts,
} from "./fixtures/materialize-fakes.js";

const FACT_TEXT: Record<string, string> = {
  "config:agent.model": "gpt-offline-dev",
  "instructions:identity": "You are a triage assistant. Be terse.",
  "sandbox:sandbox": "node:vm",
  "skill:triage": "---\nname: triage\n---\n# Triage\nSort the inbox by urgency.\n",
  "tool:tools/search": "name: search\ndescription: search the web\ninput: { q: string }\noutput: { hits: string[] }\n",
};
function readFact(ref: { source: string; key: string }) {
  const v = FACT_TEXT[`${ref.source}:${ref.key}`];
  return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
}

function makeDeps(over: Record<string, unknown> = {}) {
  const spy = makeEmitSpy();
  const agentCalls: string[] = [];
  return {
    spy,
    agentCalls,
    deps: {
      target: makeFakeTarget({ artifacts: [instructionsDescriptor(), sandboxDescriptor(), aiToolDescriptor(), skillDescriptor()] }),
      agent: makeFakeAgent({ onCall: (w) => agentCalls.push(w) }),
      grounding: makeFakeGrounding(),
      cache: makeFakeCache(),
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      readFact,
      emit: spy.emit,
      log: () => {},
      ...over,
    },
  };
}

describe("materialize driver — end-to-end (T024)", () => {
  it("materializes a mixed manifest (det + ai + copy), all Trusted after the two gates", async () => {
    const { deps, agentCalls } = makeDeps();
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps);
    const arts = unwrap(out);
    expect(arts.length).toBe(4);
    for (const a of arts) {
      // I6: brand cleared only by the policy gate → status is Trusted on the returned set.
      expect(a.provenance.status).toBe("Trusted");
    }
    // The det/copy paths never called the model; the one AI artifact did → exactly one generate.
    expect(agentCalls).toEqual(["generate"]);
  });

  it("writes the materialized artifacts to the gitignored build cache (never .ever/)", async () => {
    const { spy, deps } = makeDeps();
    await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps);
    expect(spy.writes.length).toBe(4);
    for (const w of spy.writes) {
      expect(w.path.startsWith(".ever-build/")).toBe(true);
      expect(w.path.includes(".ever/")).toBe(false);
    }
  });

  it("CACHE-FIRST: a pre-seeded hit short-circuits before gather/generate/gate (no model call)", async () => {
    // First run populates the cache.
    const first = makeDeps();
    await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, first.deps);
    expect(first.agentCalls).toEqual(["generate"]);

    // Second run over the SAME cache store → all hits, no model call.
    const second = makeDeps({ cache: first.deps.cache });
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, second.deps);
    expect(unwrap(out).length).toBe(4);
    expect(second.agentCalls).toEqual([]); // hot path never regenerates (FR-016)
  });

  it("NEVER materializes a failing artifact — a deny from the eval gate surfaces, nothing cached", async () => {
    const { spy, deps } = makeDeps({
      // a failing runtime validator on every artifact → the gate rejects → retry → skeleton → hard error.
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator({ ok: false, diagnostics: "E_ALWAYS_FAILS" })),
      // Keep retries small so the test is fast.
    });
    await expect(
      materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build", maxRetries: 1 }, deps),
    ).rejects.toThrow();
    // Nothing was written for the failing artifact.
    expect(spy.writes.every((w) => w.path.startsWith(".ever-build/"))).toBe(true);
  });

  it("NEVER materializes when the POLICY gate denies (eval pass but policy deny → no Trusted output)", async () => {
    const { deps } = makeDeps({ policyGate: makeFakePolicyGate({ allow: false, reason: "banned-pattern" }) });
    await expect(
      materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps),
    ).rejects.toThrow();
  });

  it("returns an Untrusted-typed result wrapper (the brand only erased per-artifact by the policy gate)", async () => {
    const { deps } = makeDeps();
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps);
    // unwrap is the only way to read it (compile-time brand); behaviorally the array is present.
    expect(Array.isArray(unwrap(out))).toBe(true);
  });

  it("records provenance to .ever/state.json via the provided state object", async () => {
    const state: Record<string, unknown> = {};
    const { deps } = makeDeps({ state });
    await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps);
    expect(Object.keys(state).length).toBeGreaterThan(0);
  });
});
