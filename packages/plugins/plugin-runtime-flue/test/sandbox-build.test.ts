/**
 * @ever-zero/plugin-runtime-flue · test/sandbox-build.test.ts — T039: sandboxed-build-step guard (P9/P13).
 *
 * Even the BUILD steps run under least privilege: the layered eval gate's L1 typecheck + L2 `flue
 *   build` execute behind the `ever.yml` sandbox — the OSS default `node:vm` with `egress:deny` — so a
 *   generated (born-`Untrusted`) artifact can never reach the network while it is being validated. This
 *   guards that posture through the public surface:
 *   - the DEFAULT sandbox resolves to Ever Zero's `node:vm` ServerSandbox (not Flue's `local()` unless
 *     explicitly opted in) — `resolveSandbox` never silently switches;
 *   - the least-privilege manifest denies all egress (`FLUE_NEEDS.network === []`), so the granted
 *     capability set covering the build step is egress:deny;
 *   - the L2 validator is an INJECTED runner (the `flue build` CLI is supplied by the boot path), so
 *     the gate logic itself opens no socket — a scripted runner that records its invocation proves the
 *     gate calls the runner exactly once and surfaces its verdict, never bypassing it.
 *
 * Creds-free + Flue-toolchain-free (the `flue build` runner is the scripted fake). Deterministic.
 */

import { describe, expect, it } from "vitest";

import { resolveSandbox } from "../src/bridge/sandbox.js";
import { FLUE_NEEDS } from "../src/hooks/select.js";
import { DEFAULT_FLUE_SANDBOX } from "../src/config.js";
import { evalFlueGate, runFlueBuildGate, type FlueBuildRunner } from "../src/eval-gate-flue.js";
import { brandUntrusted } from "@ever-zero/core";
import type { MaterializedArtifact, Untrusted } from "@ever-zero/core";

const enc = new TextEncoder();

/** A scripted `flue build` runner that records every staged dir it is asked to validate. */
function recordingRunner(ok: boolean): FlueBuildRunner & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    build(stagedDir: string): Promise<{ ok: boolean; diagnostics: string }> {
      seen.push(stagedDir);
      return Promise.resolve({ ok, diagnostics: ok ? "" : "flue build failed" });
    },
  };
}

/** A born-Untrusted candidate code artifact (the gate input). */
function candidate(): Untrusted<readonly MaterializedArtifact[]> {
  const art: MaterializedArtifact = {
    path: "agents/support.ts",
    bytes: enc.encode("export default 1;"),
    provenance: {
      target: "runtime:flue",
      artifact: "agents/support.ts",
      dataVersion: "dv-1",
      seed: 7,
      path: "det",
      generator: "flue:agent-skeleton",
      sourceFacts: [],
      validators: [],
      status: "Untrusted",
      timestamp: "1970-01-01T00:00:00.000Z",
    },
  };
  return brandUntrusted([art]);
}

describe("sandbox-build guard — the eval gate runs behind node:vm + egress:deny", () => {
  it("the DEFAULT sandbox host is Ever Zero's node:vm ServerSandbox (not Flue's local())", () => {
    expect(DEFAULT_FLUE_SANDBOX).toBe("ever");
    const resolved = resolveSandbox(DEFAULT_FLUE_SANDBOX);
    expect(resolved.backend).toBe("ever");
    expect(resolved.host).toMatch(/node:vm/);
  });

  it("the granted capability set for the build step denies all egress (egress:deny)", () => {
    expect(FLUE_NEEDS.network).toEqual([]);
  });

  it("L2 invokes the INJECTED flue build runner over the staged tree (no socket in the gate)", async () => {
    const runner = recordingRunner(true);
    const report = await runFlueBuildGate(
      [
        {
          descriptor: {
            path: "agents/support.ts",
            kind: "agent-entry",
            generatorHint: "deterministic",
            required: true,
            sourceFacts: [],
          },
          bytes: enc.encode("export default 1;"),
        },
      ],
      runner,
    );
    expect(report.ok).toBe(true);
    expect(runner.seen).toHaveLength(1); // the gate delegated to the injected runner exactly once
  });

  it("the full layered gate (L1 typecheck → L2 flue build) drives the injected runner once", async () => {
    const runner = recordingRunner(true);
    const verdict = await evalFlueGate(candidate(), runner, { requireGolden: false });
    expect(verdict.ok).toBe(true);
    expect(runner.seen).toHaveLength(1);
  });

  it("a sandboxed build that fails fails the gate (the build step is never bypassed)", async () => {
    const runner = recordingRunner(false);
    const verdict = await evalFlueGate(candidate(), runner, { requireGolden: false });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.layer).toBe("runtime-validate");
  });
});
