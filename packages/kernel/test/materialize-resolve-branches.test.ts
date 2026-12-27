/**
 * @ever-zero/kernel — coverage-guided branches of the 037 materialization-seam resolve (T037), driving the
 * two paths the existing `materialize-resolve.test.ts` does not reach (it covers dormant / single-winner
 * / 035-compose / selected-but-missing). These pin the as-built behavior of `resolveMaterialize`:
 *
 *   - TOKEN_REDECLARED: TWO plugins both register `MaterializationProviderRef` AND both answer the
 *     selected `materialize:` token ⇒ a loud `TOKEN_REDECLARED` boot failure naming the offender (the
 *     operator must disambiguate in ever.yml) — never a silent first-wins;
 *   - FACTORY IMPL: a materialize provider supplied as a `(ctx) => provider` FACTORY (not an eager
 *     value) is resolved through the least-privilege factory context — the provider it returns is the
 *     bound winner, and the factory receives the minimal `{ plugin, config, env, grant{net,fs,secret} }`
 *     shape the kernel hands providers (with a deny-all grant when the plugin declares no `needs`).
 *
 * REAL boot, creds-free: drives the REAL `bootFromPlugins` with offline fake providers — no kernel
 * mocks, no live creds, no network.
 */
import { describe, it, expect } from 'vitest';
import {
  AgentProviderRef,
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
import { fakeRuntimeOutput } from '../../core/test/fixtures/runtime.js';
import {
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

// --- A scripted fake MaterializationProvider (the OFFLINE seam fake; no creds/network) ---------
function makeFakeMaterializeProvider(label = 'acme'): MaterializationProvider {
  return {
    requiredArtifacts(target: TargetRef, _ctx: TargetContext): ArtifactManifest {
      return { target, artifacts: [] };
    },
    async materialize(_facts: FactBundle, _target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
      return brandUntrusted<MaterializedArtifact[]>([]);
    },
    cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
      return { target, dataVersion, seed, artifactPath: `${label}/entry` };
    },
  };
}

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

describe('materialize resolve — two matching providers fail loud (TOKEN_REDECLARED)', () => {
  it('throws TOKEN_REDECLARED naming the SECOND offender when two plugins answer the materialize token', async () => {
    const agent = makeDefaultAgent();
    // BOTH plugins must DISCRIMINATE to the SAME selected token value ("acme") so both match the
    // `materialize: acme` selection (the kernel matches a selection value against each plugin's name
    // discriminators — its trailing dash segment / stripped capability name). `@ever-zero/materialize-acme`
    // → trailing segment "acme"; `ever-plugin-acme` → stripped capability "acme". Distinct full names,
    // same discriminator ⇒ TWO candidates ⇒ the seam must fail loud, never silently first-wins.
    const first: EverPlugin = {
      name: '@ever-zero/materialize-acme',
      provides: [{ ref: MaterializationProviderRef, impl: makeFakeMaterializeProvider('acme') }],
    };
    const second: EverPlugin = {
      name: 'ever-plugin-acme',
      provides: [{ ref: MaterializationProviderRef, impl: makeFakeMaterializeProvider('acme') }],
    };

    const err = await bootFromPlugins(
      baseOpts({ selection: { providers: { materialize: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), first, second],
    ).catch((e) => e as Error);

    expect(err).toBeInstanceOf(Error);
    // A loud, machine-readable boot failure that names the redeclared token + the offending plugin.
    expect(err.message).toMatch(/TOKEN_REDECLARED|redeclare|already bound/i);
    // resolveMaterialize names matches[1] — the SECOND candidate in plugin order — as the offender.
    expect(err.message).toContain('ever-plugin-acme');
  });
});

describe('materialize resolve — a FACTORY impl is resolved through the least-privilege context', () => {
  it('invokes a (ctx) => provider factory, binds its returned provider, and hands it the minimal grant shape', async () => {
    const agent = makeDefaultAgent();
    const built = makeFakeMaterializeProvider('factory-acme');
    let received: unknown;

    // The materialize provider is supplied as a FACTORY (a function impl) — `resolveMaterialize` must
    // call it with the kernel's least-privilege factory context and bind whatever it RETURNS.
    const factoryPlugin: EverPlugin = {
      name: 'ever-plugin-materialize-acme',
      provides: [
        {
          ref: MaterializationProviderRef,
          impl: (ctx: unknown) => {
            received = ctx;
            return built;
          },
        },
      ],
    };

    const resolved = await bootFromPlugins(
      baseOpts({ selection: { providers: { materialize: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), factoryPlugin],
    );

    // The factory's RETURNED provider is the bound winner (not the factory function itself).
    expect(resolved.materialize).toBeDefined();
    expect(resolved.materialize?.source).toBe('ever-plugin-materialize-acme');
    expect(resolved.registry.resolve(MaterializationProviderRef)).toBe(built);

    // The factory received the minimal least-privilege context shape the kernel hands providers.
    const ctx = received as {
      plugin: string;
      config: Record<string, unknown>;
      env: Record<string, unknown>;
      grant: {
        net: unknown;
        fs: unknown;
        secret: (n: string) => {
          name: string;
          resolve(): Promise<string | undefined>;
          resolveStatus(): Promise<{ status: string; name: string }>;
        };
      };
    };
    expect(ctx.plugin).toBe('ever-plugin-materialize-acme');
    expect(ctx.config).toEqual({});
    expect(ctx.env).toEqual({});
    expect(typeof ctx.grant.secret).toBe('function');
    // A plugin that declares no `needs` gets a DENY-ALL grant: `secret()` always returns a handle
    // (never throws), but resolving an undeclared name yields no value and a `denied` status (FR-014/15).
    const handle = ctx.grant.secret('ANYTHING');
    expect(handle.name).toBe('ANYTHING');
    await expect(handle.resolve()).resolves.toBeUndefined();
    await expect(handle.resolveStatus()).resolves.toEqual({ status: 'denied', name: 'ANYTHING' });
  });
});
