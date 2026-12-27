/**
 * T021 — assertInvariants: I1/I2/I3/I6/I7 + export-no-ai, run dev/test before returning Untrusted.
 * @ever-zero/runtime · packages/runtime/test/invariants.test.ts
 *
 * Asserts the dev/test invariant guards in `provenance.ts`:
 *   I1 — the engine is entered only for a NON-native target;
 *   I2 — no artifact path is under `.ever/`;
 *   I3 — a user-authored slot is never overwritten;
 *   I6 — every emitted artifact is `Trusted` (the brand was stripped only by the policy gate);
 *   I7 — no raw secret is inlined (secrets by name);
 *   export-no-ai — an export target emits only `deterministic`/`copy`, never `ai`.
 *
 * FR-024, FR-026, NFR-001, NFR-005; data-model §13; invariants I1–I8.
 */

import { describe, it, expect } from "vitest";
import { assertInvariants, InvariantViolation } from "../src/materialize/provenance.js";
import { defaultFacts, instructionsDescriptor, exportDescriptor } from "./fixtures/materialize-fakes.js";
import { generateDeterministic } from "../src/materialize/index.js";
import type { MaterializedArtifact, Provenance } from "@ever-zero/core";

async function trustedArt(over: Partial<Provenance> = {}, path?: string): Promise<MaterializedArtifact> {
  const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
  return {
    path: path ?? a.path,
    bytes: a.bytes,
    provenance: { ...a.provenance, status: "Trusted", ...over },
  };
}

function baseOpts(over: Record<string, unknown> = {}) {
  return { target: "runtime:a", isNativeSelection: false, userAuthoredPaths: new Set<string>(), secretNames: [], ...over };
}

describe("assertInvariants (T021)", () => {
  it("PASSES a well-formed set of Trusted, non-.ever artifacts for a non-native target", async () => {
    const arts = [await trustedArt()];
    expect(() => assertInvariants(arts, baseOpts())).not.toThrow();
  });

  it("I1 — throws when entered for a NATIVE selection (the engine must short-circuit above)", async () => {
    const arts = [await trustedArt()];
    expect(() => assertInvariants(arts, baseOpts({ isNativeSelection: true }))).toThrow(InvariantViolation);
  });

  it("I2 — throws when an artifact path is under .ever/", async () => {
    const arts = [await trustedArt({}, ".ever/generated/instructions.txt")];
    expect(() => assertInvariants(arts, baseOpts())).toThrow(/\.ever/);
  });

  it("I6 — throws when an emitted artifact is still Untrusted (the brand was not cleared by the policy gate)", async () => {
    const a = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    // provenance.status is "Untrusted" by construction → I6 must fire.
    expect(() => assertInvariants([a], baseOpts())).toThrow(InvariantViolation);
  });

  it("I3 — throws when an emitted artifact path is a user-authored slot", async () => {
    const arts = [await trustedArt({}, "instructions.txt")];
    expect(() => assertInvariants(arts, baseOpts({ userAuthoredPaths: new Set(["instructions.txt"]) }))).toThrow(/user-authored/i);
  });

  it("I7 — throws when a raw secret VALUE is inlined into an artifact's bytes", async () => {
    const secret = "sk-live-DEADBEEF-RAW-SECRET";
    const a = await trustedArt();
    const tainted: MaterializedArtifact = {
      ...a,
      bytes: new TextEncoder().encode(`export const key = "${secret}";`),
    };
    expect(() => assertInvariants([tainted], baseOpts({ secretValues: [secret] }))).toThrow(/secret/i);
  });

  it("export-no-ai — throws when an export target emits an artifact produced by the AI path", async () => {
    const a = await trustedArt({ path: "ai" }, "export/agent.md");
    // an export-kind artifact whose provenance path is 'ai' violates FR-026.
    expect(() => assertInvariants([a], baseOpts({ exportArtifactPaths: new Set(["export/agent.md"]) }))).toThrow(/export/i);
  });

  it("export deterministic/copy artifact is fine for an export target", async () => {
    const det = await generateDeterministic(exportDescriptor(), defaultFacts(), { target: "export:b", seed: 0 });
    const trusted: MaterializedArtifact = { ...det, provenance: { ...det.provenance, status: "Trusted" } };
    expect(() => assertInvariants([trusted], baseOpts({
      target: "export:b",
      exportArtifactPaths: new Set([det.path]),
    }))).not.toThrow();
  });
});
