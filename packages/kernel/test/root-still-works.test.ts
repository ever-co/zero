/**
 * @ever-zero/kernel — boot integration: `KernelOptions.root` + existing `.ever/` behavior is UNCHANGED,
 * and a frozen `resolvedLayout` is now attached to the boot result (036; T047, CON-001).
 *
 * U5 resolves the layout EARLY in `boot()` (before provider/runtime selection) and attaches the
 * frozen `ProjectLayout` to `ResolvedRuntime.resolvedLayout`. This is strictly ADDITIVE: a boot
 * with no layout signals on disk still succeeds exactly as before, the single-path `root` is
 * untouched, and existing providers/runtime resolution is unaffected. The `ProjectLayoutRef` /
 * `ever.layout` token is the single always-on resolver — there is NO `layout:`-as-selection entry
 * that picks it, and it is NOT bound through the generic provider passes.
 *
 * Creds-free / offline-deterministic: no model call, no network, scripted seam fakes only.
 *
 * NATIVE spec => GENERIC phrasing only (no product names).
 *
 * @ever-zero/kernel · packages/kernel/test/root-still-works.test.ts
 */
import { describe, it, expect } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentProviderRef,
  type AgentProvider,
  type Output,
  type Prompt,
  type GenOpts,
  type Delta,
} from '@ever-zero/core';
import {
  bootFromPlugins,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures', 'layout');
const fx = (name: string): string => join(fixtures, name);

const fakeSecrets: SecretsProvider = { get: () => undefined, has: () => false };

function makeDefaultAgent(): AgentProvider {
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return { text: 'unused', usage: { input: 0, output: 0 } } as unknown as Output;
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      /* not exercised */
    },
  };
}

function agentPlugin(agent: AgentProvider): EverPlugin {
  return { name: '@ever-zero/agent-default', provides: [{ ref: AgentProviderRef, impl: agent }] };
}

function baseOpts(overrides: Partial<KernelOptions> = {}): KernelOptions {
  return {
    root: fx('greenfield-dotever'),
    env: { NODE_ENV: 'test' },
    selection: { providers: {}, extensions: [] },
    mode: 'dev',
    secretsProvider: fakeSecrets,
    ...overrides,
  };
}

describe('boot — existing root behavior unchanged + frozen layout attached (T047)', () => {
  it('boots a plugin-less project and attaches a frozen resolvedLayout', async () => {
    const result = await bootFromPlugins(baseOpts(), []);
    // Existing surface still present.
    expect(result.registry).toBeDefined();
    expect(result.config).toBeDefined();
    // Additive: the frozen layout view on top of the single-path root.
    expect(result.resolvedLayout).toBeDefined();
    expect(result.resolvedLayout?.root).toBe(fx('greenfield-dotever'));
    expect(Object.isFrozen(result.resolvedLayout)).toBe(true);
    expect(result.resolvedLayout?.detected).toContain('ever');
    expect(result.resolvedLayout?.resolve('instructions')?.paths).toEqual(['.ever/instructions.md']);
  });

  it('a truly empty repo still boots; layout greenfield-defaults every concept', async () => {
    const result = await bootFromPlugins(baseOpts({ root: fx('absent-layout-target') }), []);
    expect(result.resolvedLayout).toBeDefined();
    expect(result.resolvedLayout?.detected).toEqual([]);
    expect(result.resolvedLayout?.resolve('memory')?.source).toBe('default');
  });

  it('existing provider resolution is unaffected by the layout step (additive)', async () => {
    const agent = makeDefaultAgent();
    const result = await bootFromPlugins(baseOpts(), [agentPlugin(agent)]);
    // The AgentProvider still binds; the native runtime still resolves (035).
    expect(result.registry.tryResolve(AgentProviderRef)).toBeDefined();
    expect(result.runtime).toBeDefined();
    // And the layout is still attached.
    expect(result.resolvedLayout).toBeDefined();
  });

  it('an ever.yml layout: override flows from the host selection into the booted layout', async () => {
    const result = await bootFromPlugins(
      baseOpts({
        selection: { providers: {}, extensions: [], layout: { memory: 'memory/' } },
      }),
      [],
    );
    expect(result.resolvedLayout?.resolve('memory')?.paths).toEqual(['memory/']);
    expect(result.resolvedLayout?.resolve('memory')?.source).toBe('config');
  });
});
