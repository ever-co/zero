/**
 * @ever-zero/kernel — the sandbox DEGRADE policy (054, T010; FR-003, NFR-009; contract
 * sandbox-provider-seam I7; clarification — shipped provisional default: degrade to node:vm AND
 * surface the degradation, routed to Governance).
 *
 * A selected provider whose `run` throws the run-time `SandboxNotProvisionedError` degrades via
 * `runWithDegrade` to the OSS `node:vm` floor with a `degradedTo: 'node:vm'` marker; the floor
 * run is REAL (it executes the threaded cleared artifact) — NEVER a faked `{ ok: true }` for a
 * run that did not happen. A non-provisioning error propagates unchanged (an honest failure).
 */

import { describe, it, expect } from 'vitest';
import { SandboxNotProvisionedError } from '@ever-zero/core';
import type { GatePass, SandboxProvider, ServerSandbox } from '@ever-zero/core';
import { createSandboxDegradePolicy, isSandboxNotProvisioned } from '../src/index.js';

const PASS = { ok: true, manifest: { generatedAt: '1970-01-01T00:00:00.000Z', deps: [] } } as unknown as GatePass;

/** A provider whose constructed host is NOT provisioned — throws the typed run-time error. */
function unprovisionedProvider(): SandboxProvider & { runs: number } {
  const state = { runs: 0 };
  const sandbox: ServerSandbox = {
    backend: 'agentos',
    async run() {
      state.runs += 1;
      throw new SandboxNotProvisionedError(
        '@ever-zero/plugin-sandbox-agentos: AgentOS not provisioned (SDK absent). Falling back to the bounded node:vm default.',
      );
    },
  };
  return {
    backend: 'agentos' as const,
    create: () => sandbox,
    get runs() {
      return state.runs;
    },
  };
}

describe('runWithDegrade — selected-but-unprovisioned degrades to node:vm (FR-003)', () => {
  it('falls back to the node:vm floor and MARKS degradedTo — the floor run is real', async () => {
    const policy = createSandboxDegradePolicy();
    const provider = unprovisionedProvider();
    const result = await policy.runWithDegrade(provider, PASS, {
      egressAllow: [],
      hardTimeoutMs: 500,
    });
    expect(provider.runs).toBe(1); // the selected backend WAS attempted first
    expect(result.degradedTo).toBe('node:vm');
    // The floor executed for real (the default empty program: ok, not terminated) — the marker
    // makes the degrade visible; the result is never fabricated.
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
  });

  it('the degraded floor executes the THREADED cleared artifact — not a no-op (I12)', async () => {
    // The cleared artifact busts the honored maxOutputBytes cap: a `terminated: true` from the
    // DEGRADED floor proves the fallback ran the real cleared JS, not `() => ''` — and proves the
    // policy never fakes `{ ok: true }` for the degraded run (NFR-009).
    const policy = createSandboxDegradePolicy({
      clearedJs: () => 'module.exports = "x".repeat(64);',
    });
    const result = await policy.runWithDegrade(unprovisionedProvider(), PASS, {
      egressAllow: [],
      hardTimeoutMs: 500,
      limits: { maxOutputBytes: 8 },
    });
    expect(result.degradedTo).toBe('node:vm');
    expect(result.ok).toBe(false);
    expect(result.terminated).toBe(true);
  });

  it('a provisioned provider passes through untouched — no degradedTo marker', async () => {
    const policy = createSandboxDegradePolicy();
    const healthy: SandboxProvider = {
      backend: 'agentos',
      create: () => ({ backend: 'agentos', run: async () => ({ ok: true, terminated: false }) }),
    };
    const result = await policy.runWithDegrade(healthy, PASS, { egressAllow: [], hardTimeoutMs: 1 });
    expect(result).toEqual({ ok: true, terminated: false });
    expect(result.degradedTo).toBeUndefined();
  });

  it('a NON-provisioning failure propagates unchanged — never swallowed into a fake ok', async () => {
    const policy = createSandboxDegradePolicy();
    const broken: SandboxProvider = {
      backend: 'agentos',
      create: () => ({
        backend: 'agentos',
        run: async () => {
          throw new Error('kernel panic (a real failure, not a provisioning gap)');
        },
      }),
    };
    await expect(
      policy.runWithDegrade(broken, PASS, { egressAllow: [], hardTimeoutMs: 1 }),
    ).rejects.toThrow(/kernel panic/);
  });

  it('isSandboxNotProvisioned duck-types the code, cross-realm safe', () => {
    expect(isSandboxNotProvisioned(new SandboxNotProvisionedError())).toBe(true);
    expect(isSandboxNotProvisioned({ code: 'sandbox-not-provisioned' })).toBe(true);
    expect(isSandboxNotProvisioned(new Error('nope'))).toBe(false);
    expect(isSandboxNotProvisioned(null)).toBe(false);
  });
});
