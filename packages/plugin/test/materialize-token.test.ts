/**
 * @ever-zero/plugin token test for the 037 materialization seam (FR-001, Principle 8).
 *
 * The materialization seam is selected by token in `ever.yml` like every other capability:
 * `MaterializationProviderRef = defineToken<MaterializationProvider>('ever.materialize')`,
 * minted IDENTICALLY to the existing refs (phantom-typed, frozen, dotted-namespace id) and
 * ADDITIVE to the existing token set (nothing removed). The `MaterializationProvider` TYPE is
 * imported (type-only, erased) from @ever-zero/core — no runtime cycle (established in 035).
 */

import { describe, it, expect } from 'vitest';
import {
  MaterializationProviderRef,
  AgentProviderRef,
  AgentRuntimeRef,
  CacheProviderRef,
  defineToken,
  type ProviderRef,
  type MaterializationProvider,
} from '../src/index.js';

describe('@ever-zero/plugin materialization token (FR-001/Principle 8)', () => {
  it('MaterializationProviderRef is minted and phantom-typed like the other refs', () => {
    expect(MaterializationProviderRef).toBeDefined();
    expect(typeof MaterializationProviderRef.id).toBe('string');
    expect(MaterializationProviderRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(MaterializationProviderRef)).toBe(true);
  });

  it('uses the ever.* selection id convention (ever.materialize)', () => {
    expect(MaterializationProviderRef.id).toBe('ever.materialize');
  });

  it('is additive — the existing capability tokens still exist', () => {
    expect(AgentProviderRef.id).toBe('ever.agent');
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
    expect(CacheProviderRef.id).toBe('ever.cache');
  });

  it('is usable wherever a ProviderRef<MaterializationProvider> is expected (type-level)', () => {
    const ref: ProviderRef<MaterializationProvider> = MaterializationProviderRef;
    expect(ref.id).toBe('ever.materialize');
    // a freshly minted materialization token is structurally the same kind of socket
    const custom = defineToken<MaterializationProvider>('acme.materialize');
    expect(custom.id).toBe('acme.materialize');
  });

  it('carries the MaterializationProvider type imported from @ever-zero/core (type-only)', () => {
    // Compile-time proof the phantom T is MaterializationProvider: a structurally-valid
    // provider satisfies the type the ref points at.
    const provider: MaterializationProvider = {
      requiredArtifacts: (t) => ({ target: t, artifacts: [] }),
      materialize: async () => [] as never,
      cacheKey: (t, dataVersion, seed) => ({
        target: t,
        dataVersion,
        seed,
        artifactPath: 'x',
      }),
    };
    expect(typeof provider.materialize).toBe('function');
  });
});
