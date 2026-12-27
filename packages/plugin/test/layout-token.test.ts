/**
 * @ever-zero/plugin mirror-token test for the 036 layout-recognition seam (FR-002/FR-020).
 *
 * The always-on `ProjectLayout` recognizer is surfaced through `@ever-zero/plugin` as a COSMETIC
 * `ever.layout` mirror token, minted the SAME way the `ever.runtime` (`AgentRuntimeRef`) dual is —
 * phantom-typed, frozen, and ADDITIVE to the existing token set (nothing removed). UNLIKE the
 * swappable provider refs this is NOT a winner-take-all socket: there is exactly one always-on
 * resolver and no plugin behind it. The token the kernel actually binds is @ever-zero/core's
 * `ProjectLayoutRef` (`@ever-zero/core:project-layout`); this mirror exists purely for surface
 * consistency with the other seam tokens (036 DESIGN — cosmetic token mirror).
 */

import { describe, it, expect } from 'vitest';
import {
  ProjectLayoutRef,
  AgentRuntimeRef,
  AgentProviderRef,
  DataSourceRef,
  DeployTargetRef,
  defineToken,
  type ProviderRef,
} from '../src/index.js';
import type { ProjectLayout } from '@ever-zero/core/onramp';

describe('@ever-zero/plugin layout mirror token (036 cosmetic token mirror)', () => {
  it('ProjectLayoutRef is re-exported and phantom-typed like the other refs', () => {
    expect(ProjectLayoutRef).toBeDefined();
    expect(typeof ProjectLayoutRef.id).toBe('string');
    expect(ProjectLayoutRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(ProjectLayoutRef)).toBe(true);
  });

  it('mirrors the ever.* selection id convention (ever.layout)', () => {
    expect(ProjectLayoutRef.id).toBe('ever.layout');
  });

  it('is the COSMETIC mirror — id is NOT the @ever-zero/core socket id', () => {
    // The real socket the kernel binds is @ever-zero/core's `@ever-zero/core:project-layout`; the plugin
    // mirror is purely cosmetic, so its id MUST be the ever.* selection-surface convention, not
    // the @ever-zero/core: token id.
    expect(ProjectLayoutRef.id).not.toBe('@ever-zero/core:project-layout');
  });

  it('is additive — the existing selection tokens still exist', () => {
    expect(AgentRuntimeRef).toBeDefined();
    expect(AgentProviderRef).toBeDefined();
    expect(DataSourceRef).toBeDefined();
    expect(DeployTargetRef).toBeDefined();
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
    expect(AgentProviderRef.id).toBe('ever.agent');
  });

  it('is usable wherever a ProviderRef<ProjectLayout> is expected (type-level)', () => {
    const ref: ProviderRef<ProjectLayout> = ProjectLayoutRef;
    expect(ref.id).toBe('ever.layout');
    // a freshly minted layout token is structurally the same kind of socket
    const custom = defineToken<ProjectLayout>('acme.layout');
    expect(custom.id).toBe('acme.layout');
  });
});
