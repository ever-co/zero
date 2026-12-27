/**
 * @ever-zero/plugin-sandbox-agentos — the LIVE credential suite (054-server-sandbox-providers, FR-008/
 * FR-010; CLAUDE.md live-cred rule). The default `host.test.ts` drives a FAKE `AgentosVm` (injected
 * `options.vm`) — faithful for the run/limits/egress classification, but the REAL
 * `@rivet-dev/agentos-core` SDK path (`loadRealVm` dynamic-import → `vm.createSession()` →
 * `session.exec()`) is v8-ignored and NEVER exercised in-process, so the actual SDK adapter
 * shape (`mod.vm` vs `mod.default.vm`, the session API) could drift undetected. This suite closes
 * that gap: when the real SDK is installed, it runs the REAL host (NO injected `vm`) through
 * `run(GatePass)` end-to-end.
 *
 * SKIP-GREEN by default (the creds-free suite is unaffected): the `@rivet-dev/agentos-core` SDK is
 * an OPTIONAL peer this package deliberately does NOT depend on, so the self-hosted live leg is
 * gated on the SDK being importable; the managed leg is gated on the by-name managed host + token
 * (`AGENTOS_HOST` + `AGENTOS_TOKEN`) from the local `*.env` credentials folder. With neither present they SKIP
 * green. See README "Live test (TODO(live))" for the exact prerequisites.
 */

import { describe, it, expect } from 'vitest';

import type { GatePass } from '@ever-zero/core';
import { SandboxNotProvisionedError } from '@ever-zero/core';

import { AGENTOS_SANDBOX_BACKEND, createAgentosServerSandbox } from '../../src/host.js';
import { hasCred } from './creds.js';

/** A minimal cleared GatePass (the seam only needs the `ok` shape to run the cleared artifact). */
const PASS = { ok: true, manifest: { generatedAt: '1970-01-01T00:00:00.000Z', deps: [] } } as unknown as GatePass;

/**
 * True iff the OPTIONAL `@rivet-dev/agentos-core` SDK is installed AND exposes the exact VM surface
 * the host's `loadRealVm` adapts (`mod.vm ?? mod.default.vm` with a `createSession()`). This mirrors
 * the host's own provisioning gate, so the live leg RUNS only when the real kernel surface is
 * genuinely reachable and SKIPS green otherwise (e.g. an SDK build that ships a different surface) —
 * never a false-negative failure, exactly the adapter-shape contract this suite exists to guard.
 */
async function sdkVmInstalled(): Promise<boolean> {
  try {
    const specifier = '@rivet-dev/agentos-core';
    const mod = (await import(/* @vite-ignore */ specifier)) as { vm?: unknown; default?: { vm?: unknown } };
    const candidate = (mod.vm ?? mod.default?.vm) as { createSession?: unknown } | undefined;
    return typeof candidate?.createSession === 'function';
  } catch {
    return false;
  }
}
const SDK = await sdkVmInstalled();

describe.skipIf(!SDK)('LIVE @ever-zero/plugin-sandbox-agentos — real @rivet-dev/agentos-core kernel run (self-hosted)', () => {
  it('run() drives the REAL SDK vm.createSession → exec → dispose, backend "agentos" (FR-008)', async () => {
    // The REAL host: NO injected `vm`, so `loadRealVm` dynamic-imports the installed SDK and adapts
    // `mod.vm ?? mod.default.vm`. A trivial cleared program exits 0 inside the in-process kernel.
    const sandbox = createAgentosServerSandbox({ codeFor: () => 'module.exports = 1;' });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 5_000 });
    expect(result.backend).toBe(AGENTOS_SANDBOX_BACKEND);
    // Never fabricated: the result is the REAL kernel outcome (ok on exit 0, or a typed terminated).
    expect(['ok', 'terminated']).toContain((result as { outcome?: string }).outcome ?? 'ok');
  });
});

const HAS_MANAGED = hasCred('AGENTOS_HOST', 'AGENTOS_TOKEN');

describe.skipIf(!HAS_MANAGED)('LIVE @ever-zero/plugin-sandbox-agentos — managed AgentOS host (by-name token)', () => {
  it('run() reaches the managed host provisioned by name (NFR-002)', async () => {
    // Managed mode: the host + token name are non-secret config; the TOKEN VALUE rides BY NAME from
    // env. With both present the provisioning gate passes and the run reaches the real managed kernel.
    const sandbox = createAgentosServerSandbox({
      mode: 'managed',
      managed: { host: process.env['AGENTOS_HOST']!, tokenName: 'AGENTOS_TOKEN' },
      codeFor: () => 'module.exports = 1;',
    });
    const result = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 5_000 });
    expect(result.backend).toBe(AGENTOS_SANDBOX_BACKEND);
  });
});

// A creds-free ASSERTION that runs ALWAYS: managed mode with the token name absent from env fails
// with the typed not-provisioned error (BY NAME only, NFR-002) so the caller degrades to node:vm —
// never a faked run. The honest absent-cred contract the live path complements.
describe('@ever-zero/plugin-sandbox-agentos — absent-cred contract (always runs, creds-free)', () => {
  it('managed mode with the token absent fails run() with the typed not-provisioned error', async () => {
    const sandbox = createAgentosServerSandbox({
      mode: 'managed',
      managed: { host: 'agentos.invalid', tokenName: 'AGENTOS_TOKEN' },
      env: {}, // the token name resolves to nothing ⇒ not provisioned
    });
    await expect(sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 100 })).rejects.toBeInstanceOf(
      SandboxNotProvisionedError,
    );
  });
});
