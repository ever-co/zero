/**
 * @ever-zero/kernel — resolve-once-at-boot of the 037 materialization seam (T037).
 *
 * Asserts the kernel's MATERIALIZE selection-recognition + resolve policy at REAL boot (no kernel
 * mocks), composing with the 035 runtime resolution:
 *   - no `materialize:`/`runtime:` selection ⇒ NATIVE default: the seam stays DORMANT, the engine is
 *     never entered (FR-023) — `ResolvedRuntime.materialize` is undefined, the repo stays code-free;
 *   - a `materialize:` token selected ⇒ the matching FAKE materialization provider wins and binds
 *     ONCE to `MaterializationProviderRef` (Principle 8, the one swappable seam);
 *   - a code-shaped guest selected via `runtime:` ALSO arms the seam — the runtime layer composes
 *     with the materialize layer (035 + 037 coexist, additive);
 *   - a selected-but-MISSING materialize provider ⇒ fail loud (PROVIDER_UNRESOLVED, token-named),
 *     never a silent no-op;
 *   - the seam is resolved ONCE at boot — the bound provider is the same across repeated reads.
 *
 * Role: kernel integration test, written RED first (TDD). Drives REAL `bootFromPlugins` with a
 * scripted fake `MaterializationProvider` (the OFFLINE seam fake — no live creds/network). The guest
 * target impl that a real materialize provider would dispatch to is OUT OF SCOPE here; the fake
 * provider stands in for the registered seam.
 *
 * @ever-zero/kernel · packages/kernel/test/materialize-resolve.test.ts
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
  type MaterializationProvider,
  type Untrusted,
  type MaterializedArtifact,
  type ArtifactManifest,
  type TargetContext,
  type TargetRef,
  type FactBundle,
  type MaterializeKey,
  brandUntrusted,
} from '@ever-zero/core';
import { MaterializationProviderRef } from '@ever-zero/plugin';
import { makeFakeGuestRuntime, fakeRuntimeOutput } from '../../core/test/fixtures/runtime.js';
import {
  bootFromPlugins,
  MATERIALIZE_SELECTION_LAYER,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

// --- A scripted fake MaterializationProvider (the OFFLINE seam fake; no creds/network) ---------
interface FakeMaterializeProvider extends MaterializationProvider {
  readonly calls: { requiredArtifacts: number; materialize: number; cacheKey: number };
}

function makeFakeMaterializeProvider(label = 'acme'): FakeMaterializeProvider {
  const calls = { requiredArtifacts: 0, materialize: 0, cacheKey: 0 };
  return {
    calls,
    requiredArtifacts(target: TargetRef, _ctx: TargetContext): ArtifactManifest {
      calls.requiredArtifacts += 1;
      return { target, artifacts: [] };
    },
    async materialize(_facts: FactBundle, _target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
      calls.materialize += 1;
      return brandUntrusted<MaterializedArtifact[]>([]);
    },
    cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
      calls.cacheKey += 1;
      return { target, dataVersion, seed, artifactPath: `${label}/entry` };
    },
  };
}

/** A plugin that PROVIDES the fake materialization seam under a discriminable name. */
function materializePlugin(
  provider: MaterializationProvider,
  name = 'ever-plugin-materialize-acme',
): EverPlugin {
  return { name, provides: [{ ref: MaterializationProviderRef, impl: provider }] };
}

// --- A default request-path AgentProvider, supplied like 007's default ----------
function makeDefaultAgent(label = 'native-agent'): AgentProvider {
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return fakeRuntimeOutput(label);
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      /* not exercised here */
    },
  };
}

function agentPlugin(agent: AgentProvider, name = '@ever-zero/agent-default'): EverPlugin {
  return { name, provides: [{ ref: AgentProviderRef, impl: agent }] };
}

const fakeSecrets: SecretsProvider = {
  get: () => undefined,
  has: () => false,
};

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

describe('materialize resolve — native default (no selection)', () => {
  it('exposes the materialize layer key', () => {
    expect(MATERIALIZE_SELECTION_LAYER).toBe('materialize');
  });

  it('leaves the materialize seam DORMANT when no materialize:/runtime: is selected (FR-023)', async () => {
    const agent = makeDefaultAgent();
    const provider = makeFakeMaterializeProvider();
    const resolved = await bootFromPlugins(baseOpts(), [agentPlugin(agent), materializePlugin(provider)]);

    // Native default: the seam was NEVER armed — no provider bound, the engine is never entered.
    expect(resolved.materialize).toBeUndefined();
    expect(resolved.registry.tryResolve(MaterializationProviderRef)).toBeUndefined();
    expect(provider.calls.requiredArtifacts).toBe(0);
    expect(provider.calls.materialize).toBe(0);
  });
});

describe('materialize resolve — a selected provider binds once (Principle 8)', () => {
  it('binds the FAKE materialization provider when ever.yml materialize: names it', async () => {
    const agent = makeDefaultAgent();
    const provider = makeFakeMaterializeProvider('acme');
    const resolved = await bootFromPlugins(
      baseOpts({ selection: { providers: { materialize: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), materializePlugin(provider)],
    );

    expect(resolved.materialize).toBeDefined();
    expect(resolved.materialize?.source).toBe('ever-plugin-materialize-acme');
    // Bound ONCE to the seam token; the same object across repeated reads (resolve once, §75.3).
    const bound = resolved.registry.resolve(MaterializationProviderRef);
    expect(bound).toBe(provider);
    expect(resolved.registry.resolve(MaterializationProviderRef)).toBe(bound);
  });

  it('ALSO arms the seam when a code-shaped guest is selected via runtime: (035 + 037 compose)', async () => {
    const agent = makeDefaultAgent();
    const guest = makeFakeGuestRuntime({ label: 'acme' });
    const provider = makeFakeMaterializeProvider('acme');
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: guest }],
    };

    const resolved = await bootFromPlugins(
      baseOpts({ selection: { providers: { runtime: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), guestPlugin, materializePlugin(provider)],
    );

    // 035: the guest runtime won the AgentRuntimeRef.
    expect(resolved.runtime?.source).toBe('ever-plugin-runtime-acme');
    // 037: a code-shaped guest selection arms the materialize seam too (composes with 035).
    expect(resolved.materialize).toBeDefined();
    expect(resolved.registry.resolve(MaterializationProviderRef)).toBe(provider);
  });
});

describe('materialize resolve — a selected-but-missing provider fails loud', () => {
  it('throws PROVIDER_UNRESOLVED naming the materialize token, never a silent no-op (FR-009)', async () => {
    const agent = makeDefaultAgent();
    await expect(
      bootFromPlugins(
        baseOpts({ selection: { providers: { materialize: 'ghost' }, extensions: [] } }),
        [agentPlugin(agent)], // no materialize plugin present
      ),
    ).rejects.toThrow(/PROVIDER_UNRESOLVED|ghost|ever\.materialize/i);
  });
});
