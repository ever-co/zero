/**
 * @ever-zero/plugin mirror-token test for the 039 governance seam (FR-019; native, generic phrasing).
 *
 * The always-on governance ENGINE is surfaced through `@ever-zero/plugin` as a COSMETIC `ever.governance`
 * mirror token, minted the SAME way the `ever.layout` (`ProjectLayoutRef`) / `ever.runtime`
 * (`AgentRuntimeRef`) duals are — phantom-typed, frozen, and ADDITIVE to the existing token set
 * (nothing removed). UNLIKE the swappable provider refs this is NOT a winner-take-all socket: the
 * engine is core + always-on (the kernel binds a default — U3) and no plugin behind it WINS the
 * token; a 047 framework only contributes BEHIND the seam. The token the kernel actually binds is
 * @ever-zero/core's `GovernanceProviderRef` (`@ever-zero/core:governance`); this mirror exists purely for
 * surface consistency with the other seam tokens (039 DESIGN — cosmetic token mirror).
 */

import { describe, it, expect } from 'vitest';
import {
  GovernanceProviderRef,
  ProjectLayoutRef,
  AgentRuntimeRef,
  AgentProviderRef,
  defineToken,
  type ProviderRef,
} from '../src/index.js';
import type { GovernanceProvider } from '@ever-zero/core/governance';

describe('@ever-zero/plugin governance mirror token (039 cosmetic token mirror)', () => {
  it('GovernanceProviderRef is re-exported and phantom-typed like the other refs', () => {
    expect(GovernanceProviderRef).toBeDefined();
    expect(typeof GovernanceProviderRef.id).toBe('string');
    expect(GovernanceProviderRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(GovernanceProviderRef)).toBe(true);
  });

  it('mirrors the ever.* selection id convention (ever.governance)', () => {
    expect(GovernanceProviderRef.id).toBe('ever.governance');
  });

  it('is the COSMETIC mirror — id is NOT the @ever-zero/core socket id', () => {
    // The real socket the kernel binds is @ever-zero/core's `@ever-zero/core:governance`; the plugin mirror is
    // purely cosmetic, so its id MUST be the ever.* selection-surface convention, not the token id.
    expect(GovernanceProviderRef.id).not.toBe('@ever-zero/core:governance');
  });

  it('is additive — the existing mirror/selection tokens still exist', () => {
    expect(ProjectLayoutRef.id).toBe('ever.layout');
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
    expect(AgentProviderRef.id).toBe('ever.agent');
  });

  it('is usable wherever a ProviderRef<GovernanceProvider> is expected (type-level)', () => {
    const ref: ProviderRef<GovernanceProvider> = GovernanceProviderRef;
    expect(ref.id).toBe('ever.governance');
    const custom = defineToken<GovernanceProvider>('acme.governance');
    expect(custom.id).toBe('acme.governance');
  });
});
