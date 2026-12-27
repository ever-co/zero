/**
 * @ever-zero/kernel — the swap seam end-to-end (035, T031, acceptance #3).
 *
 * Selecting a different `AgentRuntimeRef` token in ever.yml replaces the native runtime with the
 * FAKE guest runtime — with NO edit to @ever-zero/core, @ever-zero/kernel, @ever-zero/runtime, or any other
 * plugin. The guest wins and serves the request path; selecting nothing restores native. Asserts:
 *   - native serves the request path when no runtime is selected (the default field value);
 *   - the SAME boot, swapped only by the ever.yml `runtime:` token, serves the GUEST's facet;
 *   - the guest's lifecycle (boot/attach) ran, and the native agent is no longer the facet (FR-004,
 *     FR-010, NFR-003, acceptance #3).
 *
 * Role: kernel integration test, written RED first (TDD). Uses the shared 035 guest fixture + REAL
 *   `bootFromPlugins`. Creds-free, vendor-free determinism — the swap touches only ever.yml data.
 *
 * @ever-zero/kernel · packages/kernel/test/runtime-swap.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  AgentProviderRef,
  AgentRuntimeRef,
  type AgentProvider,
  type Output,
  type Prompt,
  type GenOpts,
  type Delta,
} from '@ever-zero/core';
import { makeFakeGuestRuntime, fakeRuntimeOutput } from '../../core/test/fixtures/runtime.js';
import {
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

function makeDefaultAgent(label = 'native-agent'): AgentProvider {
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return fakeRuntimeOutput(label);
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      /* unused */
    },
  };
}

const fakeSecrets: SecretsProvider = { get: () => undefined, has: () => false };

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: fakeSecrets,
    ...overrides,
  };
}

describe('runtime swap — native ⇄ guest by ever.yml token only', () => {
  // The SAME plugin set is booted twice; only the ever.yml `runtime:` selection changes.
  const agent = makeDefaultAgent('native-agent');
  const guest = makeFakeGuestRuntime({ label: 'acme' });
  const plugins = (): EverPlugin[] => [
    { name: '@ever-zero/agent-default', provides: [{ ref: AgentProviderRef, impl: agent }] },
    { name: 'ever-plugin-runtime-acme', provides: [{ ref: AgentRuntimeRef, impl: guest }] },
  ];

  it('native serves the request path when no runtime is selected', async () => {
    const runtime = await bootFromPlugins(baseOpts(), plugins());
    expect(runtime.runtime?.source).toBe('native');
    // Native's facet is the EXACT default agent (byte-identical hot path).
    expect(runtime.runtime?.requestFacet()).toBe(agent);
  });

  it('the guest serves the request path when ever.yml selects it — no core/kernel/plugin edit', async () => {
    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { runtime: 'acme' }, extensions: [] } }),
      plugins(),
    );
    expect(runtime.runtime?.source).toBe('ever-plugin-runtime-acme');

    // The guest — not the native agent — now serves the request path.
    const facet = runtime.runtime?.requestFacet();
    expect(facet).not.toBe(agent);
    expect(facet).toBeDefined();
    const out = await facet!.generate('hello');
    expect(out).toBeDefined();

    // The guest's lifecycle ran (boot + attach) — it is the active runtime.
    expect(guest.calls.boot).toBeGreaterThanOrEqual(1);
    expect(guest.calls.attach).toBeGreaterThanOrEqual(1);

    // The active runtime resolves to the guest via the AgentRuntimeRef token, too.
    const active = runtime.registry.resolve(AgentRuntimeRef);
    expect(active).toBe(guest);
  });
});
