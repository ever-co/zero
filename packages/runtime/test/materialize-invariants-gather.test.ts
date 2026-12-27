/**
 * Branch coverage for materialize gather + the invariant guards (037, FR-024/FR-026).
 *
 *   - gather.ts: a declared `sourceFacts` ref the layout cannot resolve throws MissingFactError
 *     (the engine never generates from a hole), AND the AI-grounding branch (wantsAi + a grounding
 *     provider → one retrieve).
 *   - provenance.ts assertInvariants: each invariant violation arm — I2 (.ever/-resident artifact),
 *     I3 (a user-authored slot), I6 (a still-Untrusted artifact), export-no-ai (an AI-path export
 *     artifact), and I7 (a raw secret VALUE inlined) — asserted by a SEPARATE artifact per arm so the
 *     loop reaches each throw.
 *
 * Every external is an in-process scripted fake; no credentials, no network.
 */

import { describe, it, expect } from "vitest";
import { MissingFactError } from "@ever-zero/core";
import type { MaterializedArtifact, Provenance } from "@ever-zero/core";
import { gatherFacts } from "../src/materialize/gather.js";
import { assertInvariants } from "../src/materialize/provenance.js";
import {
  defaultLayout,
  instructionsDescriptor,
  aiToolDescriptor,
  makeFakeGrounding,
} from "./fixtures/materialize-fakes.js";

const FACT_TEXT: Record<string, string> = {
  "instructions:identity": "You are a triage assistant. Be terse.",
  "tool:tools/search": "name: search\n",
};
function readFact(ref: { source: string; key: string }) {
  const v = FACT_TEXT[`${ref.source}:${ref.key}`];
  return v === undefined ? undefined : { text: v, origin: `fixture:${ref.source}:${ref.key}` };
}

// ── gather.ts ─────────────────────────────────────────────────────────────────

describe("gatherFacts", () => {
  it("throws MissingFactError when a declared source fact cannot be read from the layout", async () => {
    // a descriptor declaring instructions:identity, but a readFact that resolves NOTHING.
    await expect(
      gatherFacts([instructionsDescriptor()], defaultLayout(), { readFact: () => undefined }),
    ).rejects.toBeInstanceOf(MissingFactError);
  });

  it("grounds the AI path once when an artifact wants AI and a grounding provider is wired", async () => {
    const queries: string[] = [];
    const grounding = makeFakeGrounding({ onRetrieve: (q) => queries.push(q) });
    // aiToolDescriptor has an `ai` generatorHint → wantsAi → the grounding branch runs.
    const result = await gatherFacts([aiToolDescriptor()], defaultLayout(), { readFact, grounding });
    expect(queries).toHaveLength(1); // exactly one retrieve for the AI manifest
    expect(result.grounding.length).toBeGreaterThan(0);
  });

  it("does NOT ground when no artifact wants the AI path (deterministic-only manifest)", async () => {
    const queries: string[] = [];
    const grounding = makeFakeGrounding({ onRetrieve: (q) => queries.push(q) });
    const result = await gatherFacts([instructionsDescriptor()], defaultLayout(), { readFact, grounding });
    expect(queries).toHaveLength(0);
    expect(result.grounding).toEqual([]);
  });
});

// ── provenance.ts assertInvariants — one artifact per violation arm ─────────────

function provenanceFor(over: Partial<Provenance> = {}): Provenance {
  return {
    target: "runtime:a",
    artifact: "a.ts",
    dataVersion: "dv",
    seed: 0,
    path: "det",
    generator: "test",
    sourceFacts: [],
    validators: [],
    status: "Trusted",
    timestamp: new Date().toISOString(),
    ...over,
  };
}

function artifactAt(path: string, over: Partial<Provenance> = {}, body = "export default 1;\n"): MaterializedArtifact {
  return {
    path,
    bytes: new TextEncoder().encode(body),
    provenance: provenanceFor({ artifact: path, ...over }),
  };
}

describe("assertInvariants — each violation arm throws InvariantViolation", () => {
  it("I1: the engine was entered for a NATIVE selection", () => {
    expect(() => assertInvariants([], { target: "runtime:a", isNativeSelection: true })).toThrow(/I1/);
  });

  it("I2: an artifact path under .ever/ is rejected", () => {
    expect(() =>
      assertInvariants([artifactAt(".ever/x.ts")], { target: "runtime:a", isNativeSelection: false }),
    ).toThrow(/I2/);
  });

  it("I3: a user-authored slot is never emitted/overwritten", () => {
    expect(() =>
      assertInvariants([artifactAt("user.ts")], {
        target: "runtime:a",
        isNativeSelection: false,
        userAuthoredPaths: new Set(["user.ts"]),
      }),
    ).toThrow(/I3/);
  });

  it("I6: a still-Untrusted artifact must never be emitted", () => {
    expect(() =>
      assertInvariants([artifactAt("a.ts", { status: "Untrusted" })], {
        target: "runtime:a",
        isNativeSelection: false,
      }),
    ).toThrow(/I6/);
  });

  it("export-no-ai: an AI-path artifact may not be emitted for an export target", () => {
    expect(() =>
      assertInvariants([artifactAt("export/a.md", { path: "ai" })], {
        target: "runtime:a",
        isNativeSelection: false,
        exportArtifactPaths: new Set(["export/a.md"]),
      }),
    ).toThrow(/export-no-ai/);
  });

  it("I7: a raw secret VALUE inlined into an artifact is rejected", () => {
    const secret = "sk-live-deadbeefcafef00d";
    expect(() =>
      assertInvariants([artifactAt("leaky.ts", {}, `const k = "${secret}";\n`)], {
        target: "runtime:a",
        isNativeSelection: false,
        secretValues: [secret],
      }),
    ).toThrow(/I7/);
  });

  it("passes a clean Trusted artifact set (no violation, the happy loop)", () => {
    expect(() =>
      assertInvariants([artifactAt("ok.ts")], {
        target: "runtime:a",
        isNativeSelection: false,
        secretValues: ["UNUSED_SECRET_NOT_PRESENT"],
      }),
    ).not.toThrow();
  });
});
