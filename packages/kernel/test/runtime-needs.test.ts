/**
 * @ever-zero/kernel — least-privilege `needs` for a runtime plugin (035, T012).
 *
 * A runtime plugin declares `needs { net, secrets, fs }`; the kernel grants EXACTLY those via the
 * existing `GrantEnforcer` (never reimplemented here). Asserts:
 *   - the runtime's grant equals its manifest `needs` — no widening (FR-011, acceptance #4);
 *   - the credential is resolved BY NAME through the secrets boundary, never read from ever.yml;
 *   - a blank/whitespace credential is treated as ABSENT (not-provisioned), never an empty token,
 *     and an UNDECLARED secret name is denied (NFR-002, edge case "missing secret").
 *
 * Role: kernel integration test, written RED first (TDD). Builds a `DiscoveredPlugin` with a real
 *   manifest `needs` block (the programmatic `bootFromPlugins` path synthesizes a needs-free
 *   manifest, so this constructs discovery entries directly). Creds-free determinism.
 *
 * @ever-zero/kernel · packages/kernel/test/runtime-needs.test.ts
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
  createKernel,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
  type DiscoveredPlugin,
  type EverManifest,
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

/** Wrap a plugin + manifest as a DiscoveredPlugin (so a real `needs` block flows to the grant). */
function discovered(plugin: EverPlugin, manifest: EverManifest): DiscoveredPlugin {
  return { name: plugin.name, manifest, load: async () => plugin };
}

/** A secrets provider that holds one good value, one BLANK value, and nothing else. */
const secretsProvider: SecretsProvider = {
  get: (name: string) => {
    if (name === 'ACME_RUNTIME_TOKEN') return 'tok-acme-123';
    if (name === 'BLANK_TOKEN') return '   '; // whitespace ⇒ must be treated as absent
    return undefined;
  },
  has: (name: string) => name === 'ACME_RUNTIME_TOKEN' || name === 'BLANK_TOKEN',
};

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: { runtime: 'acme' }, extensions: [] },
    mode: 'dev',
    secretsProvider,
    ...overrides,
  };
}

describe('runtime needs — least privilege granted exactly', () => {
  it('grants the runtime plugin EXACTLY its manifest needs (no widening)', async () => {
    const agentPlugin: EverPlugin = {
      name: '@ever-zero/agent-default',
      provides: [{ ref: AgentProviderRef, impl: makeDefaultAgent() }],
    };
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: makeFakeGuestRuntime({ label: 'acme' }) }],
    };
    const guestManifest: EverManifest = {
      name: 'ever-plugin-runtime-acme',
      provides: [AgentRuntimeRef.id],
      needs: {
        net: ['api.acme.test'],
        secrets: ['ACME_RUNTIME_TOKEN'],
        fs: ['.ever/runtime-acme'],
      },
    };

    const kernel = createKernel(baseOpts());
    const resolved = await kernel.boot([
      discovered(agentPlugin, { name: agentPlugin.name, provides: [AgentProviderRef.id] }),
      discovered(guestPlugin, guestManifest),
    ]);

    const grant = resolved.grants.get('ever-plugin-runtime-acme');
    expect(grant).toBeDefined();
    expect(grant?.net).toEqual(['api.acme.test']);
    expect(grant?.fs).toEqual(['.ever/runtime-acme']);
    expect(grant?.secrets.map((s) => s.name)).toEqual(['ACME_RUNTIME_TOKEN']);
  });
});

describe('runtime needs — credential resolved by name; blank is absent', () => {
  it('resolves the declared secret by name (provisioned) and denies an undeclared one', async () => {
    const agentPlugin: EverPlugin = {
      name: '@ever-zero/agent-default',
      provides: [{ ref: AgentProviderRef, impl: makeDefaultAgent() }],
    };
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: makeFakeGuestRuntime({ label: 'acme' }) }],
    };
    const guestManifest: EverManifest = {
      name: 'ever-plugin-runtime-acme',
      provides: [AgentRuntimeRef.id],
      needs: { secrets: ['ACME_RUNTIME_TOKEN'] },
    };

    const kernel = createKernel(baseOpts());
    const resolved = await kernel.boot([
      discovered(agentPlugin, { name: agentPlugin.name, provides: [AgentProviderRef.id] }),
      discovered(guestPlugin, guestManifest),
    ]);

    // The active runtime exposes the secret boundary the kernel built for the winning runtime plugin.
    const secretFor = resolved.runtime?.secret;
    expect(secretFor).toBeDefined();
    const granted = await secretFor!('ACME_RUNTIME_TOKEN').resolveStatus();
    expect(granted).toEqual({ status: 'provisioned', name: 'ACME_RUNTIME_TOKEN', value: 'tok-acme-123' });

    // An UNDECLARED secret name is denied (least privilege) — the provider is never consulted.
    const denied = await secretFor!('OTHER_SECRET').resolveStatus();
    expect(denied.status).toBe('denied');
  });

  it('treats a blank/whitespace credential as ABSENT (not-provisioned), never an empty token', async () => {
    const agentPlugin: EverPlugin = {
      name: '@ever-zero/agent-default',
      provides: [{ ref: AgentProviderRef, impl: makeDefaultAgent() }],
    };
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: makeFakeGuestRuntime({ label: 'acme' }) }],
    };
    const guestManifest: EverManifest = {
      name: 'ever-plugin-runtime-acme',
      provides: [AgentRuntimeRef.id],
      needs: { secrets: ['BLANK_TOKEN'] },
    };

    const kernel = createKernel(baseOpts());
    const resolved = await kernel.boot([
      discovered(agentPlugin, { name: agentPlugin.name, provides: [AgentProviderRef.id] }),
      discovered(guestPlugin, guestManifest),
    ]);

    const blank = await resolved.runtime!.secret('BLANK_TOKEN').resolveStatus();
    // Granted, but the value is blank → absent, never handed back as an empty string.
    expect(blank.status).toBe('not-provisioned');
    const value = await resolved.runtime!.secret('BLANK_TOKEN').resolve();
    expect(value).toBeUndefined();
  });
});
