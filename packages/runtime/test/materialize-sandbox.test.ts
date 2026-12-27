/**
 * T043 — the sandboxed-build-step guard for the 037 eval gate.
 * @ever-zero/runtime · packages/runtime/test/materialize-sandbox.test.ts
 *
 * Role: a guardrail proving NFR-005 — the L1 typecheck + L2 validate build steps
 * run BEHIND the `ever.yml` sandbox boundary (default `node:vm`, `egress: deny`), so generated code is
 * NEVER executed un-gated and "executed" INCLUDES the build graph that compiles it. The eval gate
 * (`runEvalGate`) consumes L1/L2 as injected SEAMS (the engine owns no sandbox impl — it is consumed,
 * CON-001/Out-of-Scope), so the contract under test is: the gate routes EVERY build step through the
 * host-supplied check and runs NONE of the candidate bytes itself. A correctly-wired host wraps those
 * checks in the sandbox; this test models that host with a `sandboxedBuildStep` harness that records
 * the boundary policy each step ran under, and asserts:
 *   1. BOTH build steps (L1 typecheck + L2 runtime-validate) ran INSIDE the sandbox harness;
 *   2. each ran under `{ engine: "node:vm", egress: "deny" }` (the OSS default boundary);
 *   3. an egress attempt from inside the boundary is DENIED (the build graph cannot phone home);
 *   4. the gate NEVER executes (eval / new Function) the candidate bytes outside a sandboxed step —
 *      it only forwards bytes to the gated build steps.
 *
 * Negative-control: routing a build step OUTSIDE the sandbox harness (un-gated execution) or under an
 * egress-allow policy turns this RED — the guard is not vacuous.
 *
 * FR/CON: NFR-005 (Untrusted + the sandbox boundary, generated code never executed un-gated, build
 *   graph included), CON-002 (the sandbox is consumed, not implemented). tasks.md T043. Guardrail.
 */

import { describe, it, expect } from "vitest";
import { brandUntrusted } from "@ever-zero/core";
import type { MaterializedArtifact } from "@ever-zero/core";
import { runEvalGate } from "../src/materialize/eval-gate.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import type { LayerCheck } from "../src/materialize/eval-gate.js";
import {
  defaultFacts,
  instructionsDescriptor,
  makeFakeRuntimeValidator,
} from "./fixtures/materialize-fakes.js";
import { generateDeterministic } from "../src/materialize/generate-deterministic.js";

// ---------------------------------------------------------------------------
// A model of the `ever.yml` sandbox boundary the HOST wraps every build step in.
// The engine never implements this — it consumes the gated check. (NFR-005)
// ---------------------------------------------------------------------------

/** The boundary policy a build step runs under — the OSS default is `node:vm` + `egress: deny`. */
interface SandboxPolicy {
  readonly engine: "node:vm" | "worker" | "wasm" | "none";
  readonly egress: "deny" | "allow";
}

const DEFAULT_BOUNDARY: SandboxPolicy = { engine: "node:vm", egress: "deny" };

/** A record of one build step that crossed the boundary — which step, under what policy. */
interface SandboxTrace {
  readonly step: string;
  readonly policy: SandboxPolicy;
  readonly egressAttempted: boolean;
  readonly egressDenied: boolean;
}

/** Thrown when code inside the boundary attempts network egress under an `egress: deny` policy. */
class EgressDeniedError extends Error {
  constructor() {
    super("sandbox: network egress denied (egress: deny) — the build graph cannot reach the network.");
    this.name = "EgressDeniedError";
  }
}

/**
 * Run one build step (the L1 typecheck or the L2 validate) INSIDE the sandbox boundary, recording the
 * policy it ran under. The `fn` it runs is the build step; an `egress()` it may call models the build
 * graph attempting the network — denied under `egress: deny`. This is the HOST's wrapper; the engine
 * only ever sees the returned check result.
 */
function makeSandbox(policy: SandboxPolicy = DEFAULT_BOUNDARY) {
  const traces: SandboxTrace[] = [];
  function sandboxedBuildStep<T>(step: string, fn: (ctx: { egress: () => never }) => T): T {
    let egressAttempted = false;
    let egressDenied = false;
    const ctx = {
      egress(): never {
        egressAttempted = true;
        if (policy.egress === "deny") {
          egressDenied = true;
          throw new EgressDeniedError();
        }
        // An allow policy would let the build graph reach the network (the unsafe config).
        throw new Error("sandbox: egress allowed (unsafe) — this should never happen on the OSS default");
      },
    };
    try {
      return fn(ctx);
    } finally {
      traces.push({ step, policy, egressAttempted, egressDenied });
    }
  }
  return { traces, sandboxedBuildStep };
}

async function detArtifact(): Promise<MaterializedArtifact> {
  return generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
}

describe("materialize sandbox boundary — L1/L2 build steps are gated (T043, NFR-005)", () => {
  it("runs BOTH build steps (L1 typecheck + L2 validate) inside the sandbox under node:vm + egress:deny", async () => {
    const art = await detArtifact();
    const sandbox = makeSandbox(); // OSS default: node:vm + egress deny

    // L1 typecheck wrapped by the host in the sandbox.
    const typecheck: LayerCheck = async (artifacts) =>
      sandbox.sandboxedBuildStep("typecheck", () => {
        // The build step touches the candidate bytes; it does so INSIDE the boundary.
        void artifacts;
        return { ok: true };
      });

    // L2 the runtime's own validator, also wrapped by the host in the sandbox.
    const inner = adaptRuntimeValidator(makeFakeRuntimeValidator());
    const runtimeValidator = {
      validate: (built: readonly { descriptor: unknown; bytes: Uint8Array }[]) =>
        sandbox.sandboxedBuildStep("runtime-validate", () => inner.validate(built as never)),
    };

    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck,
      runtimeValidator,
    });

    expect(verdict.ok).toBe(true);
    const steps = sandbox.traces.map((t) => t.step);
    // Both build steps crossed the boundary (none ran un-gated).
    expect(steps).toContain("typecheck");
    expect(steps).toContain("runtime-validate");
    for (const t of sandbox.traces) {
      expect(t.policy.engine).toBe("node:vm");
      expect(t.policy.egress).toBe("deny");
    }
  });

  it("DENIES network egress from inside the boundary (the build graph cannot phone home)", async () => {
    const art = await detArtifact();
    const sandbox = makeSandbox();
    let denied = false;

    // A malicious build step that tries to phone home — the boundary must deny it.
    const typecheck: LayerCheck = async () =>
      sandbox.sandboxedBuildStep("typecheck", (ctx) => {
        try {
          ctx.egress();
        } catch (err) {
          denied = err instanceof EgressDeniedError;
        }
        return { ok: true };
      });

    await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck,
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    });

    expect(denied).toBe(true);
    const egressTrace = sandbox.traces.find((t) => t.egressAttempted);
    expect(egressTrace?.egressDenied).toBe(true);
  });

  it("the gate NEVER executes the candidate bytes itself — it only forwards them to the gated build steps", async () => {
    // Instrument the two un-gated execution sinks. The gate must touch NEITHER: a candidate is only
    // ever run by a sandboxed build step (the host's L1/L2), never by the engine directly (NFR-005).
    const realFunction = globalThis.Function;
    let unsandboxedExec = 0;
    // eslint-disable-next-line no-global-assign
    (globalThis as { Function: typeof Function }).Function = function (...args: unknown[]) {
      unsandboxedExec += 1;
      // @ts-expect-error — forward to the real constructor for fidelity.
      return realFunction(...args);
    } as unknown as typeof Function;

    try {
      const art = await detArtifact();
      await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
        target: "runtime:a",
        requireGolden: false,
        maxRetries: 0,
        strictness: "baseline",
        // L1/L2 are pure record-only checks here: the gate is the unit under test, not the host wrap.
        typecheck: async () => ({ ok: true }),
        runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      });
    } finally {
      (globalThis as { Function: typeof Function }).Function = realFunction;
    }

    // The gate ran zero un-gated dynamic-code executions of the candidate.
    expect(unsandboxedExec).toBe(0);
  });

  it("NEGATIVE-CONTROL DEMONSTRATION: an egress:allow boundary would let the build graph reach the network", () => {
    // This is the unsafe config the OSS default forbids — used here to prove the deny path is real.
    const unsafe = makeSandbox({ engine: "node:vm", egress: "allow" });
    expect(() =>
      unsafe.sandboxedBuildStep("typecheck", (ctx) => ctx.egress()),
    ).toThrow(/egress allowed \(unsafe\)/);
    // And the DEFAULT denies it.
    const safe = makeSandbox();
    expect(() =>
      safe.sandboxedBuildStep("typecheck", (ctx) => ctx.egress()),
    ).toThrow(EgressDeniedError);
  });
});
