/**
 * @ever-zero/kernel — resolve-once-at-boot of the runtime seam + the native default (035, T011).
 *
 * Asserts the kernel's runtime-resolution policy at REAL boot (no kernel mocks):
 *   - no `runtime:` selection ⇒ the NATIVE runtime wins as the always-present default, built
 *     from the resolved `AgentProvider` (FR-010, acceptance #1);
 *   - a `runtime:` token selected ⇒ the matching FAKE guest runtime wins and native steps aside
 *     (FR-004, acceptance #3);
 *   - exactly ONE winner — two selectable runtimes selected the same way ⇒ a clear conflict error
 *     (FR-010, §75.3);
 *   - a selected-but-MISSING runtime ⇒ fail loud (PROVIDER_UNRESOLVED, token-named), never a
 *     silent native fallback (FR-009, edge case, CL-3);
 *   - the runtime is resolved ONCE at boot — the active handle is the same across repeated reads,
 *     and boot runs the guest's `boot` once (FR-009, NFR-001, §75.3).
 *
 * Role: kernel integration test, written RED first (TDD). Uses the shared 035 fixtures
 *   (`makeFakeGuestRuntime`) + REAL `bootFromPlugins`; creds-free, vendor-free determinism.
 *
 * @ever-zero/kernel · packages/kernel/test/runtime-resolve.test.ts
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentProviderRef,
  AgentRuntimeRef,
  createNativeRuntime,
  type AgentProvider,
  type Output,
  type Prompt,
  type GenOpts,
  type Delta,
} from '@ever-zero/core';
// The shared 035 fixtures live in @ever-zero/core's test tree (T005). Core's package `exports` map
// has no `./test/*` subpath, so the kernel suites reach them by relative path — the fixtures'
// own `../../src/index.js` imports still resolve to core's source under vitest.
import { makeFakeGuestRuntime, fakeRuntimeOutput } from '../../core/test/fixtures/runtime.js';
import {
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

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

/** A plugin that provides the default `AgentProvider` (the native runtime's request-path facet). */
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

describe('runtime resolve — native default (no selection)', () => {
  it('binds the NATIVE runtime as default and its facet IS the resolved AgentProvider', async () => {
    const agent = makeDefaultAgent('native-agent');
    const runtime = await bootFromPlugins(baseOpts(), [agentPlugin(agent)]);

    // The active runtime is exposed on the resolved boot result and via the registry token.
    expect(runtime.runtime).toBeDefined();
    expect(runtime.runtime?.source).toBe('native');
    const active = runtime.registry.resolve(AgentRuntimeRef);
    expect(active.capabilities.request).toBe(true);
    expect(active.capabilities.sessions.provided).toBe(false);

    // The request-path facet the runtime hands out is the EXACT default AgentProvider (byte-identical).
    expect(runtime.runtime?.requestFacet()).toBe(agent);
  });
});

describe('runtime resolve — a selected guest wins, native steps aside', () => {
  it('selects the FAKE guest runtime when ever.yml runtime: names it', async () => {
    const agent = makeDefaultAgent();
    const guest = makeFakeGuestRuntime({ label: 'acme' });
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: guest }],
    };

    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { runtime: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), guestPlugin],
    );

    expect(runtime.runtime?.source).toBe('ever-plugin-runtime-acme');
    // The guest's facet (not the native agent) serves the request path.
    const facet = runtime.runtime?.requestFacet();
    expect(facet).not.toBe(agent);
    const out = await facet?.generate('hi');
    expect(out).toBeDefined();
    // The guest booted exactly once.
    expect(guest.calls.boot).toBe(1);
  });
});

describe('runtime resolve — an explicitly-selected runtime FACTORY receives the default agent (035 acceptance #2)', () => {
  it('threads the resolved default AgentProvider into the factory ctx so a native-style runtime can wrap it', async () => {
    // Mirrors @ever-zero/runtime-native: a runtime registered as a FACTORY that wraps the host-injected
    // default agent off ctx.agent (or ctx.boot.agent) via createNativeRuntime. This proves the kernel
    // populates the factory context with the resolved AgentProvider, so `runtime: native` no longer
    // throws at boot for want of an agent. The native DEFAULT path is covered above; this is the
    // EXPLICIT-selection path through the real registry factory.
    const agent = makeDefaultAgent('hosted-agent');
    const nativeStylePlugin: EverPlugin = {
      name: 'ever-plugin-runtime-native',
      provides: [
        {
          ref: AgentRuntimeRef,
          // The factory reads the host-injected default agent exactly as the real native plugin does.
          impl: (ctx: unknown) => {
            const c = ctx as { agent?: AgentProvider; boot?: { agent?: AgentProvider } };
            const hosted = c.agent ?? c.boot?.agent;
            if (!hosted) throw new Error('no default agent injected on the factory ctx');
            return createNativeRuntime(hosted);
          },
        },
      ],
    };

    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { runtime: 'native' }, extensions: [] } }),
      [agentPlugin(agent), nativeStylePlugin],
    );

    expect(runtime.runtime?.source).toBe('ever-plugin-runtime-native');
    // The explicitly-selected native-style runtime wrapped the EXACT resolved default agent.
    expect(runtime.runtime?.requestFacet()).toBe(agent);
    expect(runtime.registry.resolve(AgentRuntimeRef).capabilities.request).toBe(true);
  });
});

describe('runtime resolve — exactly one winner', () => {
  it('throws a clear conflict when two installed runtimes both match the selection', async () => {
    const agent = makeDefaultAgent();
    const a: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: makeFakeGuestRuntime({ label: 'a' }) }],
    };
    // A second plugin whose discriminators ALSO match the selection token "acme".
    const b: EverPlugin = {
      name: '@ever-zero/acme',
      provides: [{ ref: AgentRuntimeRef, impl: makeFakeGuestRuntime({ label: 'b' }) }],
    };

    await expect(
      bootFromPlugins(
        baseOpts({ selection: { providers: { runtime: 'acme' }, extensions: [] } }),
        [agentPlugin(agent), a, b],
      ),
    ).rejects.toMatchObject({ code: 'TOKEN_REDECLARED' });
  });
});

describe('runtime resolve — selected-but-missing fails loud (no silent fallback)', () => {
  it('throws PROVIDER_UNRESOLVED naming the runtime token; never falls back to native', async () => {
    const agent = makeDefaultAgent();
    // ever.yml selects "ghost" but no installed plugin provides a runtime named ghost.
    await expect(
      bootFromPlugins(
        baseOpts({ selection: { providers: { runtime: 'ghost' }, extensions: [] } }),
        [agentPlugin(agent)],
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNRESOLVED', token: AgentRuntimeRef.id });
  });
});

describe('runtime resolve — resolved ONCE at boot', () => {
  it('the active runtime handle is stable across reads and the guest boots once', async () => {
    const agent = makeDefaultAgent();
    const guest = makeFakeGuestRuntime({ label: 'acme' });
    const bootSpy = vi.spyOn(guest, 'boot');
    const guestPlugin: EverPlugin = {
      name: 'ever-plugin-runtime-acme',
      provides: [{ ref: AgentRuntimeRef, impl: guest }],
    };

    const runtime = await bootFromPlugins(
      baseOpts({ selection: { providers: { runtime: 'acme' }, extensions: [] } }),
      [agentPlugin(agent), guestPlugin],
    );

    // Reading the facet repeatedly never re-boots and never re-resolves the runtime.
    const f1 = runtime.runtime?.requestFacet();
    const f2 = runtime.runtime?.requestFacet();
    expect(f1).toBe(f2);
    expect(bootSpy).toHaveBeenCalledTimes(1);
    expect(runtime.runtime?.handle).toBeDefined();
  });
});

describe('T038 · CL-3 (missing-runtime fail-vs-fallback) is tracked at its kernel decision site', () => {
  // The kernel owns the CL-3 decision (fail loud vs. silent native fallback) at resolve-runtime.ts.
  // It must carry a `TODO(035 CL-3)` marker citing `research.md CL-3` so the open clarification stays
  // traceable (tasks.md T038). This guard fails loudly if the marker or research link is dropped.
  const HERE = dirname(fileURLToPath(import.meta.url));
  const RESOLVE_RUNTIME = join(HERE, '..', 'src', 'lifecycle', 'resolve-runtime.ts');

  it('resolve-runtime.ts records TODO(035 CL-3) linked to research.md', () => {
    const src = readFileSync(RESOLVE_RUNTIME, 'utf8');
    expect(src.includes('TODO(035 CL-3)'), 'resolve-runtime.ts must record TODO(035 CL-3)').toBe(
      true,
    );
    expect(src.includes('research.md CL-3'), 'resolve-runtime.ts must cite research.md CL-3').toBe(
      true,
    );
  });
});
