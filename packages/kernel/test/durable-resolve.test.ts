/**
 * @ever-zero/kernel — resolve-once-at-boot of the DURABLE-EXECUTION seam (055, T012/T013/T014;
 * FR-001/FR-005/FR-006/FR-014, NFR-006/NFR-007/NFR-008).
 *
 * REAL boots via `bootFromPlugins` (no kernel mocks — the secrets-resolve-boot precedent):
 *   - no `runner:` selection + no plugin + no option ⇒ the creds-free in-process `process` floor
 *     wins (source `'process-default'`) and durable jobs run with ZERO credentials (FR-006);
 *   - the host-injected `KernelOptions.durableProvider` wins over the floor (source `'options'`);
 *   - a plugin binding `DurableExecutionProviderRef` WINS over both (source `'plugin'`);
 *   - a `runner:` selection picks among competitors exactly like `git:` (FR-005);
 *   - EXACTLY ONE winner — two unselected providers of the ref conflict (TOKEN_REDECLARED);
 *   - a selected-but-MISSING runner FAILS LOUD (typed, token-named PROVIDER_UNRESOLVED) and does
 *     NOT silently fall back to `process` (FR-014, CL-1);
 *   - resolved ONCE at boot — the same instance across reads (NFR-008);
 *   - the DurableRegistry enforces kind honesty (FR-002) and adds no timeout: a handle stays
 *     `running` across a simulated request boundary; `ended` only on explicit `end` (NFR-007);
 *   - least-privilege needs: a provider plugin's declared `{ net, secrets }` are granted exactly
 *     and the secret rides BY NAME (never a value in the manifest/selection) (NFR-004/NFR-006).
 */

import { describe, it, expect } from 'vitest';
import { DurableExecutionProviderRef } from '@ever-zero/plugin';
import {
  createInProcessDurableProvider,
  UnsupportedDurableJobKindError,
  type DurableExecutionProvider,
} from '@ever-zero/core';
import {
  bootFromPlugins,
  createKernel,
  resolveDurable,
  Registry,
  Selection,
  isKernelError,
  RUNNER_SELECTION_LAYER,
  DURABLE_EXECUTION_TOKEN_ID,
  type EverManifest,
  type EverPlugin,
  type DiscoveredPlugin,
  type KernelOptions,
} from '../src/index.js';

/** A minimal FAKE durable backend (custom kinds prove honesty; no real backend anywhere). */
function makeBackend(
  runner: string,
  kinds: readonly string[] = ['console', 'rebake', 'task'],
): DurableExecutionProvider & { runner: string } {
  return {
    runner,
    kinds,
    async start(spec) {
      return { id: `${spec.ref}@${runner}`, runner, ready: true, state: 'running' };
    },
    async status(id) {
      return { id, runner, ready: true, state: 'running' };
    },
    async attach(id) {
      return { id, bidirectional: true, send() {}, onMessage: () => () => {}, onClose: () => () => {} };
    },
    async end() {},
  };
}

function backendPlugin(name: string, backend: DurableExecutionProvider): EverPlugin {
  return { name, provides: [{ ref: DurableExecutionProviderRef, impl: backend }] };
}

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    ...overrides,
  };
}

describe('the strict chain: plugin winner > options > process floor (FR-001/FR-006)', () => {
  it('neither plugin nor option ⇒ the creds-free in-process `process` floor (ZERO creds)', async () => {
    const runtime = await bootFromPlugins(baseOpts(), []);
    expect(runtime.durable).toBeDefined();
    expect(runtime.durable!.source).toBe('process-default');
    expect(runtime.durable!.provider.runner).toBe('process');
    // The floor actually RUNS a durable job creds-free, end to end (acceptance #1).
    const handle = await runtime.durable!.start({ kind: 'task', ref: 'zero-creds' });
    const channel = await runtime.durable!.attach(handle.id);
    expect(channel.publishUrl).toBeUndefined(); // in-process pipe, no hosted publish leg (I2)
    await runtime.durable!.end(handle.id, 'completed');
    expect((await runtime.durable!.status(handle.id)).state).toBe('ended');
  });

  it('no plugin ⇒ the host-injected `process` runner wins (source "options")', async () => {
    const injected = createInProcessDurableProvider();
    const runtime = await bootFromPlugins(baseOpts({ durableProvider: injected }), []);
    expect(runtime.durable!.source).toBe('options');
    expect(runtime.durable!.provider).toBe(injected);
  });

  it('a plugin binding DurableExecutionProviderRef WINS over the host option', async () => {
    const backend = makeBackend('fake-backend');
    const runtime = await bootFromPlugins(
      baseOpts({ durableProvider: createInProcessDurableProvider() }),
      [backendPlugin('@ever-zero/plugin-runner-fake', backend)],
    );
    expect(runtime.durable!.source).toBe('plugin');
    expect(runtime.durable!.provider).toBe(backend);
  });

  it('the winner is resolved ONCE — the same instance across reads (NFR-008)', async () => {
    const backend = makeBackend('once');
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/p', backend)]);
    expect(runtime.durable!.provider).toBe(backend);
    expect(runtime.durable!.provider).toBe(runtime.durable!.provider);
  });
});

describe('the runner: selection layer (FR-005) — exactly the git: precedent', () => {
  it('the selection value picks among two competing backends; the winner carries `selected`', async () => {
    const alpha = makeBackend('alpha');
    const beta = makeBackend('beta');
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { runner: 'beta' }, extensions: [] } }),
      [
        backendPlugin('@ever-zero/plugin-runner-alpha', alpha),
        backendPlugin('@ever-zero/plugin-runner-beta', beta),
      ],
    );
    expect(runtime.durable!.source).toBe('plugin');
    expect(runtime.durable!.provider).toBe(beta);
    expect(runtime.durable!.selected).toBe('beta');
  });

  it('the sole installed backend binds without any selection (FR-005)', async () => {
    const only = makeBackend('only');
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/plugin-runner-only', only)]);
    expect(runtime.durable!.provider).toBe(only);
  });

  it('TWO unselected providers of the ref conflict — exactly one winner (FR-005)', async () => {
    await expect(
      bootFromPlugins(baseOpts(), [
        backendPlugin('@ever-zero/plugin-runner-a', makeBackend('a')),
        backendPlugin('@ever-zero/plugin-runner-b', makeBackend('b')),
      ]),
    ).rejects.toMatchObject({ code: 'TOKEN_REDECLARED' });
  });

  it('a selected-but-MISSING runner FAILS LOUD — never a silent process fallback (FR-014, CL-1)', async () => {
    const err = await bootFromPlugins(
      baseOpts({ selection: { providers: { runner: 'ghost-backend' }, extensions: [] } }),
      [],
    ).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeDefined();
    expect(isKernelError(err)).toBe(true);
    expect((err as { code: string }).code).toBe('PROVIDER_UNRESOLVED');
    expect((err as Error).message).toMatch(/ghost-backend/);
  });

  it('resolveDurable is the defensive twin: selected-but-unbound throws the SAME typed error', () => {
    const registry = new Registry();
    const selection = new Selection({ providers: { [RUNNER_SELECTION_LAYER]: 'ghost' }, extensions: [] });
    expect(() => resolveDurable({ registry, selection })).toThrowError(
      new RegExp(DURABLE_EXECUTION_TOKEN_ID.replace(/\./g, '\\.')),
    );
    try {
      resolveDurable({ registry, selection });
      expect.unreachable('resolveDurable must throw for a selected-but-unbound runner');
    } catch (e) {
      expect(isKernelError(e)).toBe(true);
      expect((e as { code: string }).code).toBe('PROVIDER_UNRESOLVED');
    }
  });
});

describe('the DurableRegistry facade — kind honesty + the request boundary (FR-002, NFR-007)', () => {
  it('an unsupported kind is REPORTED (typed), never silently no-oped', async () => {
    const consoleOnly = makeBackend('narrow', ['console']);
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/plugin-runner-narrow', consoleOnly)]);
    await expect(runtime.durable!.start({ kind: 'rebake', ref: 'p' })).rejects.toBeInstanceOf(
      UnsupportedDurableJobKindError,
    );
  });

  it('a handle stays running across a simulated request boundary; ended only on explicit end', async () => {
    const runtime = await bootFromPlugins(baseOpts(), []);
    const handle = await runtime.durable!.start({ kind: 'console', ref: 'boundary' });
    await new Promise((r) => setTimeout(r, 30)); // the starting request "times out"
    const later = await runtime.durable!.status(handle.id); // a NEW request polls
    expect(later.state).toBe('running');
    expect(later.endedReason).toBeUndefined();
    await runtime.durable!.end(handle.id, 'closed');
    expect((await runtime.durable!.status(handle.id)).state).toBe('ended');
  });

  it('the value-free runner status carries token + kinds + creds-free flag — never a secret (FR-013)', async () => {
    const runtime = await bootFromPlugins(baseOpts(), []);
    const status = runtime.durable!.runnerStatus();
    expect(status.runner).toBe('process');
    expect(status.credsFree).toBe(true);
    expect(status.kinds).toEqual(['console', 'rebake', 'task']);
    expect(JSON.stringify(status)).not.toMatch(/token|secret|key/i); // value-free (NFR-006)
  });
});

describe('least-privilege needs + secrets BY NAME (T013; NFR-004/NFR-006)', () => {
  it("a durable provider plugin's declared { net, secrets } are granted exactly", async () => {
    const plugin: EverPlugin = {
      name: '@ever-zero/plugin-runner-fake',
      provides: [{ ref: DurableExecutionProviderRef, impl: makeBackend('fake-backend') }],
    };
    // A real manifest `needs` block (the on-disk package.json path), wrapped as a DiscoveredPlugin
    // so the declared grants actually flow (the runtime-needs.test.ts precedent).
    const manifest: EverManifest = {
      name: plugin.name,
      provides: [DurableExecutionProviderRef.id],
      needs: { net: ['backend.example.com'], secrets: ['FAKE_RUNNER_TOKEN'] },
    };
    const wrapped: DiscoveredPlugin = { name: plugin.name, manifest, load: async () => plugin };
    const kernel = createKernel(baseOpts());
    const runtime = await kernel.boot([wrapped]);
    const grant = runtime.grants.get('@ever-zero/plugin-runner-fake');
    expect(grant).toBeDefined();
    expect(grant!.net).toEqual(['backend.example.com']); // the endpoint host — NON-SECRET config
    expect(grant!.secrets.map((s) => s.name)).toEqual(['FAKE_RUNNER_TOKEN']); // BY NAME ONLY
    expect(grant!.fs).toEqual([]); // nothing else is granted (least privilege)
    expect(runtime.durable!.provider.runner).toBe('fake-backend'); // the sole backend still wins
  });

  it('a blank credential is ABSENT at the provider — the boot itself stays creds-free green', async () => {
    // The kernel never resolves the VALUE at boot (lazy by name); a provider that finds a blank
    // credential reports typed not-provisioned at USE time — modeled here by a fake that mirrors
    // the shipped providers' blank ⇒ absent discipline (NFR-006).
    const env: Record<string, string | undefined> = { FAKE_RUNNER_TOKEN: '   ' };
    const provider: DurableExecutionProvider = {
      runner: 'fake-backend',
      kinds: ['task'],
      async start() {
        const raw = env['FAKE_RUNNER_TOKEN'];
        if (typeof raw !== 'string' || raw.trim().length === 0) {
          throw Object.assign(new Error('not provisioned: FAKE_RUNNER_TOKEN absent'), {
            reason: 'not-provisioned',
          });
        }
        return { id: 'never', runner: 'fake-backend', ready: true, state: 'running' };
      },
      async status(id) {
        return { id, runner: 'fake-backend', ready: false, state: 'starting' };
      },
      async attach(id) {
        return { id, bidirectional: true, send() {}, onMessage: () => () => {}, onClose: () => () => {} };
      },
      async end() {},
    };
    const runtime = await bootFromPlugins(baseOpts(), [backendPlugin('@ever-zero/plugin-runner-fake', provider)]);
    await expect(runtime.durable!.start({ kind: 'task', ref: 'p' })).rejects.toMatchObject({
      reason: 'not-provisioned',
    });
  });
});
