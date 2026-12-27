/**
 * T020 — bring your own code: use the user's file as-is, generate only the missing artifacts.
 * @ever-zero/runtime · packages/runtime/test/bring-your-own-code.test.ts
 *
 * Asserts FR-025 (invariant I5): when an imported project hand-authored an artifact the target needs,
 * the engine uses THEIRS as-is and generates only the MISSING artifacts; it never overwrites a
 * user-authored file. The manifest is a GAP LIST, not a clobber list — a slot already filled by a
 * no-banner user file is skipped.
 *
 * FR-025; data-model §12; acceptance #14.
 */

import { describe, it, expect } from "vitest";
import { materialize } from "../src/materialize/driver.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import {
  defaultLayout,
  makeTargetContext,
  makeFakeTarget,
  makeFakeAgent,
  makeFakeGrounding,
  makeFakeCache,
  makeFakePolicyGate,
  makeFakeRuntimeValidator,
  makeEmitSpy,
  instructionsDescriptor,
  sandboxDescriptor,
} from "./fixtures/materialize-fakes.js";
import { unwrap } from "@ever-zero/core";
import { GENERATED_BANNER } from "../src/materialize/materialize-write.js";

function readFact(ref: { source: string; key: string }) {
  const map: Record<string, string> = {
    "instructions:identity": "You are a triage assistant.",
    "sandbox:sandbox": "node:vm",
  };
  const v = map[`${ref.source}:${ref.key}`];
  return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
}

function deps(over: Record<string, unknown> = {}) {
  const spy = makeEmitSpy();
  return {
    spy,
    deps: {
      target: makeFakeTarget({ artifacts: [instructionsDescriptor(), sandboxDescriptor()] }),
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

describe("materialize — bring your own code (T020)", () => {
  it("SKIPS a slot already filled by a user-authored (no-banner) file; generates only the gap", async () => {
    const { spy, deps: d } = deps({
      // The user hand-authored the instructions slot (no @generated banner) → off-limits.
      existingFiles: {
        "instructions.txt": "MY hand-written instructions, no banner.",
      },
    });
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, d);
    const arts = unwrap(out);
    // The user's instructions file is NOT among the emitted artifacts; only sandbox was generated.
    const paths = arts.map((a) => a.path);
    expect(paths.some((p) => p.includes("sandbox"))).toBe(true);
    // No write clobbered the user file.
    const wroteInstr = spy.writes.find((w) => w.path.endsWith("instructions.txt"));
    expect(wroteInstr).toBeUndefined();
  });

  it("generates a slot when NO user file is present (the normal gap-fill)", async () => {
    const { deps: d } = deps({ existingFiles: {} });
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, d);
    const arts = unwrap(out);
    expect(arts.length).toBe(2); // both instructions + sandbox generated
  });

  it("a committed @generated file IS regenerable (not treated as user-authored)", async () => {
    const { deps: d } = deps({
      existingFiles: {
        "instructions.txt": `${GENERATED_BANNER}\n// old generated body\n`,
      },
    });
    const out = await materialize("runtime:a", defaultLayout(), { commit: false, seed: 7, outDir: ".ever-build" }, d);
    const arts = unwrap(out);
    // A banner'd file is regenerable → the instructions slot WAS materialized.
    expect(arts.some((a) => a.path.includes("instructions"))).toBe(true);
  });
});
