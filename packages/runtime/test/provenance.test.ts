/**
 * T022 — every artifact carries a Provenance record; recorded to the cache sidecar + .ever/state.json.
 * @ever-zero/runtime · packages/runtime/test/provenance.test.ts
 *
 * Asserts FR-022: a materialized artifact carries a `Provenance` record (target, strategy, source
 * facts, seed, dataVersion, model? on ai, the per-layer gate verdict, Untrusted/Trusted status); the
 * record is recordable alongside the cache entry and into `.ever/state.json`; the record is the input
 * `0 why <artifact>` renders.
 *
 * FR-022; data-model §10; acceptance #16.
 */

import { describe, it, expect } from "vitest";
import { recordProvenance, stateJsonEntry, MATERIALIZE_STATE_KEY } from "../src/materialize/provenance.js";
import { defaultFacts, aiToolDescriptor, instructionsDescriptor, makeFakeAgent } from "./fixtures/materialize-fakes.js";
import { generateDeterministic, generateAi } from "../src/materialize/index.js";
import { unwrap, isProvenance } from "@ever-zero/core";

describe("recordProvenance (T022)", () => {
  it("the deterministic artifact carries a complete, valid Provenance record", async () => {
    const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    expect(isProvenance(a.provenance)).toBe(true);
    expect(a.provenance.target).toBe("runtime:a");
    expect(a.provenance.path).toBe("det");
    expect(a.provenance.seed).toBe(7);
    expect(a.provenance.sourceFacts).toContain("instructions:identity");
  });

  it("the AI artifact records the model ref as the generator + path=ai", async () => {
    const ai = unwrap(await generateAi(makeFakeAgent(), aiToolDescriptor(), defaultFacts(), {
      target: "runtime:a", seed: 7, dataVersion: "dv0", modelRef: "model:offline-dev",
    }));
    expect(ai.provenance.path).toBe("ai");
    expect(ai.provenance.generator).toBe("model:offline-dev");
  });

  it("recordProvenance writes into a state record keyed by target+artifact (the .ever/state.json shape)", async () => {
    const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    const state: Record<string, unknown> = {};
    recordProvenance(a.provenance, { state });
    const slot = state[MATERIALIZE_STATE_KEY] as Record<string, unknown>;
    expect(slot).toBeDefined();
    const entry = slot[`${a.provenance.target}::${a.provenance.artifact}`];
    expect(entry).toBeDefined();
    expect(isProvenance(entry)).toBe(true);
  });

  it("recordProvenance also writes to a cache sidecar when one is provided", async () => {
    const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    const sidecar: Array<[string, unknown]> = [];
    recordProvenance(a.provenance, { sidecar: { put: (k, v) => { sidecar.push([k, v]); } } });
    expect(sidecar.length).toBe(1);
  });

  it("stateJsonEntry yields the (key, record) pair `0 why` reads back", async () => {
    const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    const [key, rec] = stateJsonEntry(a.provenance);
    expect(key).toBe(`${a.provenance.target}::${a.provenance.artifact}`);
    expect(isProvenance(rec)).toBe(true);
  });
});
