/**
 * @ever-zero/kernel — per-backend sandbox tokens COEXIST with the active-provider ref (054, T008;
 * FR-004; contract sandbox-provider-seam I4).
 *
 * The EXISTING per-backend tokens (`ever.sandbox.vercel`, and the new `ever.sandbox.agentos`)
 * bind a constructed `ServerSandbox` HOST directly; the NEW `ever.sandbox` active-provider ref
 * binds the winning `SandboxProvider` FACTORY. All three resolve side-by-side from one boot —
 * the new ref selects the ACTIVE provider, it does NOT remove or shadow the per-backend tokens.
 */

import { describe, it, expect } from 'vitest';
import { SandboxProviderRef, defineToken } from '@ever-zero/plugin';
import type { ProviderRef } from '@ever-zero/plugin';
import type { SandboxProvider, ServerSandbox } from '@ever-zero/core';
import { bootFromPlugins, type EverPlugin, type KernelOptions } from '../src/index.js';
import type { ProviderRef as KernelRef } from '../src/registry/token.js';

// The per-backend tokens, minted exactly the way the plugins mint them (a ProviderRef<ServerSandbox>).
const ServerSandboxVercelRef: ProviderRef<ServerSandbox> =
  defineToken<ServerSandbox>('ever.sandbox.vercel');
const ServerSandboxAgentosRef: ProviderRef<ServerSandbox> =
  defineToken<ServerSandbox>('ever.sandbox.agentos');

function host(backend: string): ServerSandbox {
  return { backend, run: async () => ({ ok: true, terminated: false }) };
}

function baseOpts(): KernelOptions {
  return {
    root: '/virtual/project',
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
  };
}

describe('per-backend tokens coexist with the active-provider ref (FR-004)', () => {
  it('ever.sandbox, ever.sandbox.vercel AND ever.sandbox.agentos all resolve from one boot', async () => {
    const vercelHost = host('vercel-sandbox');
    const agentosHost = host('agentos');
    const activeProvider: SandboxProvider = { backend: 'agentos', create: () => agentosHost };
    const plugins: EverPlugin[] = [
      {
        name: '@ever-zero/plugin-sandbox-vercel',
        provides: [{ ref: ServerSandboxVercelRef, impl: vercelHost }],
      },
      {
        name: '@ever-zero/plugin-sandbox-agentos',
        provides: [
          { ref: SandboxProviderRef, impl: activeProvider },
          { ref: ServerSandboxAgentosRef, impl: agentosHost },
        ],
      },
    ];
    const runtime = await bootFromPlugins(baseOpts(), plugins);

    // The NEW active-provider seam resolved the factory (the 054 addition)…
    expect(runtime.sandbox!.provider).toBe(activeProvider);
    expect(runtime.sandbox!.source).toBe('plugin');

    // …and the EXISTING per-backend tokens still resolve UNCHANGED alongside it (I4).
    const vercel = runtime.registry.resolve(
      ServerSandboxVercelRef as unknown as KernelRef<ServerSandbox>,
    );
    const agentos = runtime.registry.resolve(
      ServerSandboxAgentosRef as unknown as KernelRef<ServerSandbox>,
    );
    expect(vercel).toBe(vercelHost);
    expect(agentos).toBe(agentosHost);
    expect(vercel.backend).toBe('vercel-sandbox');
    expect(agentos.backend).toBe('agentos');
  });
});
