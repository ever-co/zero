/**
 * T040 — per-step + per-retry observability through the ObservabilityPoint seam.
 * @ever-zero/runtime · packages/runtime/test/materialize-observability.test.ts
 *
 * The materialize pipeline emits a structured EVENT at each step (manifest → gather → cache probe →
 * generate → eval-gate verdict → policy clear → write → provenance) and each bounded AI retry/fallback,
 * through an `{ name, emit }` ObservabilityContribution-shaped seam, so heal/fallback rates + the
 * correction trail are first-class — not silent (FR-011, FR-012). Asserts:
 *   - a native short-circuit emits a single `native-shortcircuit` event and no per-artifact steps;
 *   - a normal run emits the per-step events (manifest/gather/generate/eval-pass/policy-pass/write);
 *   - a bounded AI retry emits a per-attempt `ai-attempt` event (the verdict each attempt), and a
 *     recovery emits a `retry-grounding` / `fallback` trail;
 *   - the seam is ABSENT-SAFE: with no observer wired the pipeline runs unchanged (no throw).
 *
 * RED first (TDD): drives the `observe` seam on the driver + eval-gate before it exists. Creds-free —
 * the OFFLINE scripted fakes drive it; no live creds/network.
 */

import { describe, it, expect } from "vitest";
import { materialize } from "../src/materialize/driver.js";
import { materializeArtifactGated } from "../src/materialize/eval-gate.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import { brandUntrusted, unwrap } from "@ever-zero/core";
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
  aiToolDescriptor,
  defaultFacts,
} from "./fixtures/materialize-fakes.js";

const FACT_TEXT: Record<string, string> = {
  "config:agent.model": "gpt-offline-dev",
  "instructions:identity": "You are a triage assistant. Be terse.",
  "tool:tools/search": "name: search\ndescription: search the web\ninput: { q: string }\noutput: { hits: string[] }\n",
};
function readFact(ref: { source: string; key: string }) {
  const v = FACT_TEXT[`${ref.source}:${ref.key}`];
  return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
}

/** A capturing observer in the `{ name, emit }` ObservabilityContribution shape. */
function makeObserver() {
  const events: Array<Record<string, unknown>> = [];
  return {
    events,
    observer: {
      name: "test-observer",
      emit: (event: Record<string, unknown>) => {
        events.push(event);
      },
    },
  };
}

function kinds(events: Array<Record<string, unknown>>): string[] {
  return events.map((e) => String(e.step ?? e.kind ?? e.event));
}

function makeDeps(over: Record<string, unknown> = {}) {
  const spy = makeEmitSpy();
  return {
    deps: {
      target: makeFakeTarget({ artifacts: [instructionsDescriptor(), aiToolDescriptor()] }),
      agent: makeFakeAgent(),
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

describe("materialize observability — per-step events (T040, FR-011/FR-012)", () => {
  it("emits a single native short-circuit event for a native selection (no per-artifact steps)", async () => {
    const { events, observer } = makeObserver();
    const { deps } = makeDeps();
    await materialize(undefined, defaultLayout(), { commit: false, seed: 7 }, { ...deps, observe: observer });
    expect(kinds(events)).toContain("native-shortcircuit");
    // No per-artifact steps when the engine is dormant.
    expect(kinds(events)).not.toContain("generate");
  });

  it("emits the per-step trail for a normal run (manifest → gather → generate → eval → policy → write)", async () => {
    const { events, observer } = makeObserver();
    const { deps } = makeDeps();
    await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, { ...deps, observe: observer });
    const seen = kinds(events);
    for (const step of ["manifest", "gather", "generate", "eval-pass", "policy-pass", "write"]) {
      expect(seen, `missing step event: ${step}`).toContain(step);
    }
    // Every event carries the target for attribution.
    expect(events.every((e) => e.target === "runtime:a")).toBe(true);
  });

  it("is ABSENT-SAFE: with no observer wired the pipeline runs unchanged (no throw)", async () => {
    const { deps } = makeDeps();
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, deps);
    expect(unwrap(out).length).toBe(2);
  });
});

describe("materialize observability — per-retry events on the bounded AI recovery (T040, FR-012)", () => {
  it("emits an `ai-attempt` event per attempt and a retry-grounding trail when a verdict rejects", async () => {
    const { events, observer } = makeObserver();
    // A validator that REJECTS the first AI attempt, then accepts — exercises the bounded retry.
    let calls = 0;
    const flakyValidator = {
      async validate(_built: readonly unknown[]) {
        calls += 1;
        return calls === 1 ? { ok: false, diagnostics: "TS2345: bad arg" } : { ok: true, diagnostics: "" };
      },
    };

    const gated = await materializeArtifactGated(aiToolDescriptor(), {
      target: "runtime:a",
      seed: 7,
      dataVersion: "dv-1",
      facts: defaultFacts(),
      requireGolden: false,
      maxRetries: 3,
      strictness: "baseline",
      agent: makeFakeAgent(),
      typecheck: async () => ({ ok: true }),
      runtimeValidator: flakyValidator as never,
      log: () => {},
      observe: observer,
    });
    expect(unwrap(gated).provenance).toBeDefined();

    const seen = kinds(events);
    // At least two attempts were observed (one reject + one pass).
    expect(seen.filter((k) => k === "ai-attempt").length).toBeGreaterThanOrEqual(2);
    // The verbatim diagnostics were observed as retry grounding.
    expect(seen).toContain("retry-grounding");
    const grounding = events.find((e) => (e.step ?? e.kind) === "retry-grounding");
    expect(String(grounding?.diagnostics ?? "")).toMatch(/TS2345/);
  });
});
