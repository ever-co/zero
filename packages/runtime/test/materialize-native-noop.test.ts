/**
 * T007 — native-default short-circuit: with no code-shaped guest, the engine is NEVER entered.
 * @ever-zero/runtime · packages/runtime/test/materialize-native-noop.test.ts
 *
 * Asserts FR-023: with NO code-shaped guest selected (default `runtime: native` / no `runtime:` key),
 * the driver is NEVER entered — no gather, no generate, no cache write, the build cache untouched, the
 * repo code-free. The short-circuit lives ABOVE the engine.
 *
 * FR-023, NFR-001, NFR-003; acceptance #1.
 */

import { describe, it, expect } from "vitest";
import { isNativeSelection, materialize } from "../src/materialize/driver.js";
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
} from "./fixtures/materialize-fakes.js";

describe("isNativeSelection (T007)", () => {
  it("treats an absent runtime selection as native", () => {
    expect(isNativeSelection(undefined)).toBe(true);
  });
  it("treats 'native' as native", () => {
    expect(isNativeSelection("native")).toBe(true);
  });
  it("treats a code-shaped target as NON-native", () => {
    expect(isNativeSelection("runtime:a")).toBe(false);
  });
});

describe("materialize — native-default short-circuit (T007)", () => {
  it("with NO code-shaped target, the engine never gathers/generates/writes — empty result", async () => {
    const spy = makeEmitSpy();
    let gets = 0;
    let modelCalls = 0;
    const cache = makeFakeCache({ onGet: () => { gets += 1; } });
    const agent = makeFakeAgent({ onCall: () => { modelCalls += 1; } });

    const out = await materialize(undefined, defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, {
      target: makeFakeTarget(),
      agent,
      grounding: makeFakeGrounding(),
      cache,
      policyGate: makeFakePolicyGate({ allow: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      readFact: () => ({ text: "x", origin: "o" }),
      emit: spy.emit,
      log: () => {},
    });

    expect(unwrap(out).length).toBe(0); // nothing materialized
    expect(spy.writes.length).toBe(0); // build cache untouched
    expect(gets).toBe(0); // no cache probe
    expect(modelCalls).toBe(0); // no model call
  });
});
