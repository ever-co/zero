/**
 * @ever-zero/kernel — resolve-once-at-boot of the ACCUMULATING `ever.export` export-adapter registry (046).
 *
 * Asserts the kernel's accumulating multi-winner resolve policy at REAL boot (no kernel mocks),
 * modelled on `materialize-resolve.test.ts` but for the ACCUMULATING (not single-winner) seam:
 *   - TWO fake `@ever-zero/export-*` plugins both providing the `ever.export` ref BOOT cleanly — NO
 *     TOKEN_REDECLARED (the generic provider pass skips the ref; this resolver owns it, Principle 8/9);
 *   - the merged `ExportAdapterRegistry.list()` returns BOTH adapters' entries, in plugin order;
 *   - `get(id)` resolves each adapter by its own id, and is honestly `undefined` for an unknown id;
 *   - a repo with NO export plugins leaves the ref UNBOUND + `exportAdapters` undefined (dormant,
 *     additive — the native code-free default; boot unchanged).
 *
 * The fakes mint the SAME `ever.export` token via the kernel's own `providerRef` so the bound ref
 * identity matches what `@ever-zero/export-core` mints in production (the kernel never imports the family).
 *
 * @ever-zero/kernel · packages/kernel/test/resolve-export-adapters.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  bootFromPlugins,
  providerRef,
  EXPORT_ADAPTER_REF_ID,
  mergeExportRegistries,
  type ProviderRef,
  type EverPlugin,
  type KernelOptions,
  type SecretsProvider,
  type ExportAdapterRegistryLike,
} from '../src/index.js';

// The `ever.export` companion ref, minted with the kernel's own token factory under the SAME id the
// `@ever-zero/export-core` family uses. The bound identity is by id, so this matches production.
const ExportAdapterRef: ProviderRef<ExportAdapterRegistryLike> =
  providerRef<ExportAdapterRegistryLike>(EXPORT_ADAPTER_REF_ID);

/** A single-adapter `ExportAdapterRegistry` (the shape a real `@ever-zero/export-*` plugin contributes). */
function singleAdapterRegistry(id: string): ExportAdapterRegistryLike {
  const info = { target: id, label: `Export ${id}` };
  const adapter = { id, info };
  return {
    list: () => [info],
    get: (target: string) => (target === id ? adapter : undefined),
  };
}

/** A plugin that PROVIDES a single-adapter registry against the accumulating `ever.export` ref. */
function exportPlugin(id: string): EverPlugin {
  return {
    name: `@ever-zero/export-${id}`,
    provides: [{ ref: ExportAdapterRef, impl: singleAdapterRegistry(id) }],
  };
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

describe('export-adapters resolve — accumulating multi-winner (Principle 8/9)', () => {
  it('exposes the ever.export ref id', () => {
    expect(EXPORT_ADAPTER_REF_ID).toBe('ever.export');
  });

  it('boots with TWO export plugins providing ever.export — NO TOKEN_REDECLARED', async () => {
    const resolved = await bootFromPlugins(baseOpts(), [
      exportPlugin('alpha'),
      exportPlugin('beta'),
    ]);

    // The accumulating registry resolved; both plugins contributed (in plugin order).
    expect(resolved.exportAdapters).toBeDefined();
    expect(resolved.exportAdapters?.sources).toEqual(['@ever-zero/export-alpha', '@ever-zero/export-beta']);

    // The merged registry is bound ONCE behind the real ever.export ref (the same object across reads).
    const bound = resolved.registry.resolve(ExportAdapterRef);
    expect(bound).toBe(resolved.exportAdapters?.registry);
    expect(resolved.registry.resolve(ExportAdapterRef)).toBe(bound);
  });

  it('list() returns BOTH adapters and get(id) resolves each by its own id', async () => {
    const resolved = await bootFromPlugins(baseOpts(), [
      exportPlugin('alpha'),
      exportPlugin('beta'),
    ]);
    const registry = resolved.exportAdapters!.registry;

    // list() concatenates every installed adapter's info (accumulating set, in plugin order).
    const ids = registry.list().map((info) => (info as { target: string }).target);
    expect(ids).toEqual(['alpha', 'beta']);

    // get(id) resolves each adapter by its own id…
    expect((registry.get('alpha') as { id: string }).id).toBe('alpha');
    expect((registry.get('beta') as { id: string }).id).toBe('beta');
    // …and is honestly undefined for an unknown id (Principle 5 — no fabricated adapter).
    expect(registry.get('gamma')).toBeUndefined();
  });

  it('leaves the ref DORMANT (unbound) when NO export plugin is installed (additive default)', async () => {
    const resolved = await bootFromPlugins(baseOpts(), []);
    expect(resolved.exportAdapters).toBeUndefined();
    expect(resolved.registry.tryResolve(ExportAdapterRef)).toBeUndefined();
  });
});

describe('mergeExportRegistries — the pure merge the kernel + tests compose identically', () => {
  it('concatenates list() in order and get() returns the first match', () => {
    const merged = mergeExportRegistries([
      singleAdapterRegistry('alpha'),
      singleAdapterRegistry('beta'),
    ]);
    expect(merged.list().map((i) => (i as { target: string }).target)).toEqual(['alpha', 'beta']);
    expect((merged.get('beta') as { id: string }).id).toBe('beta');
    expect(merged.get('missing')).toBeUndefined();
  });

  it('an empty merge lists nothing and resolves nothing', () => {
    const merged = mergeExportRegistries([]);
    expect(merged.list()).toEqual([]);
    expect(merged.get('alpha')).toBeUndefined();
  });
});
