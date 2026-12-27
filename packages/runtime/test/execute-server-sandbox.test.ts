/**
 * 054 Acceptance Scenario 3 — the server-sandbox tier RUNS a cleared GatePass through the boot-
 * resolved provider, end-to-end through the PLACEMENT path (FR-002/FR-003; NFR-009).
 *
 * The audit flagged that the boot-resolve + degrade policy + host were proven only in isolation —
 * no production call site took a `decide(...) === 'server-sandbox'` decision, obtained the ONE
 * boot-resolved `SandboxProvider`, and actually executed the cleared artifact via `runWithDegrade`.
 * This suite closes that: it drives the REAL `decidePlacement()` to a `server-sandbox` decision, then
 * runs {@link executeServerSandboxDecision} over it:
 *   1 · a PROVISIONED provider actually executes (the run happened, the backend is the one resolved);
 *   2 · a SELECTED-BUT-UNPROVISIONED provider degrades to the OSS `node:vm` floor with an honest
 *       `degradedTo: 'node:vm'` marker — never a faked `{ ok: true }` (FR-003, Principle 6);
 *   3 · a non-server-sandbox decision is rejected (the executor runs ONLY heavy server runs).
 *
 * Creds-free: the providers are real `SandboxProvider` shapes over an in-memory host; the degrade
 * floor is the REAL kernel `node:vm` default. No sandbox vendor, no network.
 */

import { describe, it, expect } from 'vitest';
import { SandboxNotProvisionedError } from '@ever-zero/core';
import type {
  GatePass as CoreGatePass,
  Host,
  SandboxProvider,
  ServerSandbox,
  ServerSandboxResult,
} from '@ever-zero/core';
import {
  decidePlacement,
  executeServerSandboxDecision,
  NotAServerSandboxPlacementError,
  asGatePass,
  PLACEMENT_FLOOR,
} from '../src/index.js';
import type {
  ClientRuntimeCapabilities,
  PlacementProfile,
  PlacementRequest,
} from '../src/index.js';

// --- placement inputs: a heavy server job → a `server-sandbox` decision (FR-005) --------------------
const NO_CAPS: ClientRuntimeCapabilities = {
  worker: false,
  webgpu: false,
  webllm: false,
  promptApi: false,
  trustedTypesEnforced: false,
};
const PROFILE: PlacementProfile = {
  name: 'strict',
  clientExecution: 'deny',
  allowedExecutionProfiles: [],
  placementFloor: PLACEMENT_FLOOR,
};
function heavyJobReq(): PlacementRequest {
  return {
    routeId: '/jobs',
    clientId: 'c1',
    optIn: { placement: 'server-edge', profile: 'strict' },
    job: 'build-step', // → decide() returns { placement: 'server-sandbox', reason: 'heavy-server-run' }
  };
}

// The EXECUTABLE gate-cleared artifact (the @ever-zero/core GatePass the heal loop holds).
const CLEARED = { ok: true, manifest: { generatedAt: '1970-01-01T00:00:00.000Z', deps: [] } } as unknown as CoreGatePass;

const RUN_OPTS = { egressAllow: [] as readonly Host[], hardTimeoutMs: 500 };

/** A PROVISIONED provider whose host actually runs (records the run + reports the resolved backend). */
function provisionedProvider(backend: string): SandboxProvider & { runs: number } {
  const state = { runs: 0 };
  const host: ServerSandbox = {
    backend,
    async run(): Promise<ServerSandboxResult> {
      state.runs += 1;
      return { ok: true, terminated: false };
    },
  };
  return {
    backend,
    create: () => host,
    get runs() {
      return state.runs;
    },
  };
}

/** A SELECTED-BUT-UNPROVISIONED provider — its host throws the typed run-time not-provisioned error. */
function unprovisionedProvider(backend: string): SandboxProvider & { attempts: number } {
  const state = { attempts: 0 };
  const host: ServerSandbox = {
    backend,
    async run(): Promise<ServerSandboxResult> {
      state.attempts += 1;
      throw new SandboxNotProvisionedError(`${backend} not provisioned — degrade to node:vm.`);
    },
  };
  return {
    backend,
    create: () => host,
    get attempts() {
      return state.attempts;
    },
  };
}

describe('executeServerSandboxDecision — the placement→execute call site (054 Scenario 3)', () => {
  it('a heavy job decides `server-sandbox`, then RUNS on the boot-resolved provisioned provider', async () => {
    // 1 · the REAL placement decision for a heavy server job.
    const decision = decidePlacement(CLEARED as never, PROFILE, NO_CAPS, heavyJobReq());
    expect(decision.placement).toBe('server-sandbox');
    expect(decision.reason).toBe('heavy-server-run');

    // 2 · execute the decision through the resolved provider (the AgentOS-shaped backend).
    const provider = provisionedProvider('agentos');
    const result = await executeServerSandboxDecision({
      decision,
      cleared: CLEARED,
      provider,
      runOptions: RUN_OPTS,
    });

    expect(provider.runs).toBe(1); // the resolved backend ACTUALLY executed the cleared GatePass
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
    expect(result.degradedTo).toBeUndefined(); // it did NOT degrade — the selected backend ran
  });

  it('a selected-but-unprovisioned backend DEGRADES to node:vm with an honest marker (FR-003)', async () => {
    const decision = decidePlacement(CLEARED as never, PROFILE, NO_CAPS, heavyJobReq());
    const provider = unprovisionedProvider('agentos');

    const result = await executeServerSandboxDecision({
      decision,
      cleared: CLEARED,
      provider,
      runOptions: RUN_OPTS,
    });

    expect(provider.attempts).toBe(1); // the selected backend WAS attempted first (never skipped)
    expect(result.degradedTo).toBe('node:vm'); // …then the run honestly degraded to the OSS floor
    // The floor run is REAL (the empty-program default: ok, not terminated) — never a faked success.
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
  });

  it('the degraded floor executes the THREADED cleared artifact — not a no-op (I12, NFR-009)', async () => {
    const decision = decidePlacement(CLEARED as never, PROFILE, NO_CAPS, heavyJobReq());
    const provider = unprovisionedProvider('agentos');
    // Thread a cleared-JS accessor that busts the honored output cap → the DEGRADED floor terminates,
    // proving the fallback ran REAL cleared JS (not `() => ''`) and never fabricated `{ ok: true }`.
    const result = await executeServerSandboxDecision({
      decision,
      cleared: CLEARED,
      provider,
      runOptions: { egressAllow: [], hardTimeoutMs: 500, limits: { maxOutputBytes: 8 } },
      clearedJs: () => 'module.exports = "x".repeat(64);',
    });
    expect(result.degradedTo).toBe('node:vm');
    expect(result.terminated).toBe(true); // the real cleared JS busted the cap on the degraded floor
  });

  it('rejects a non-server-sandbox placement (the executor runs ONLY heavy server runs)', async () => {
    // A default server-edge decision (no job) must NOT be executed here.
    const edge = decidePlacement(CLEARED as never, PROFILE, NO_CAPS, {
      routeId: '/',
      clientId: 'c1',
      optIn: { placement: 'server-edge', profile: 'strict' },
    });
    expect(edge.placement).toBe('server-edge');
    await expect(
      executeServerSandboxDecision({
        decision: edge,
        cleared: CLEARED,
        provider: provisionedProvider('agentos'),
        runOptions: RUN_OPTS,
      }),
    ).rejects.toBeInstanceOf(NotAServerSandboxPlacementError);
  });
});
