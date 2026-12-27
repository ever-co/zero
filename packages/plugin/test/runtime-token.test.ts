/**
 * @ever-zero/plugin mirror-token test for the 035 runtime seam (FR-004/FR-016/FR-015).
 *
 * The runtime selection token is re-exported through `@ever-zero/plugin` for `ever.yml` selection the
 * SAME way `ever.agent` (`AgentProviderRef`) et al. are — phantom-typed, resolvable through the
 * declarative-selection surface, and ADDITIVE to the existing token set (nothing removed). This is
 * the surface-consistency mirror; actual provide/resolve uses the @ever-zero/core token (DESIGN #2).
 */

import { describe, it, expect } from 'vitest';
import {
  AgentRuntimeRef,
  AgentProviderRef,
  DataSourceRef,
  DeployTargetRef,
  defineToken,
  type ProviderRef,
  type RuntimeProvider,
} from '../src/index.js';

describe('@ever-zero/plugin runtime mirror token (FR-004/FR-016/FR-015)', () => {
  it('AgentRuntimeRef is re-exported and phantom-typed like the other refs', () => {
    expect(AgentRuntimeRef).toBeDefined();
    expect(typeof AgentRuntimeRef.id).toBe('string');
    expect(AgentRuntimeRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(AgentRuntimeRef)).toBe(true);
  });

  it('mirrors the ever.* selection id convention (ever.runtime)', () => {
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
  });

  it('is additive — the existing selection tokens still exist', () => {
    expect(AgentProviderRef).toBeDefined();
    expect(DataSourceRef).toBeDefined();
    expect(DeployTargetRef).toBeDefined();
    expect(AgentProviderRef.id).toBe('ever.agent');
  });

  it('is usable wherever a ProviderRef<RuntimeProvider> is expected (type-level)', () => {
    const ref: ProviderRef<RuntimeProvider> = AgentRuntimeRef;
    expect(ref.id).toBe('ever.runtime');
    // a freshly minted runtime token is structurally the same kind of socket
    const custom = defineToken<RuntimeProvider>('acme.runtime');
    expect(custom.id).toBe('acme.runtime');
  });
});
