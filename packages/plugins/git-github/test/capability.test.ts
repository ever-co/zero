/**
 * CapabilitySet + the refuse-on-unsupported guard (FR-005, FR-006, AC-5, Edge Case).
 *
 * GitHub advertises all five control-plane flags. A host that lacks a flag must REFUSE with
 * `UnsupportedCapability` — never silently no-op (defense in depth).
 */
import { describe, expect, it } from 'vitest';

import { GITHUB_CAPABILITIES, assertCapable, capabilitySet } from '../src/capability.js';
import { UnsupportedCapability } from '../src/errors.js';

describe('GITHUB_CAPABILITIES (FR-006, AC-4)', () => {
  it('advertises exactly the full GitHub control-plane set', () => {
    expect([...GITHUB_CAPABILITIES].sort()).toEqual(
      ['checks', 'pr', 'releases', 'repo:create', 'webhooks'].sort(),
    );
  });
});

describe('capabilitySet', () => {
  it('builds a Set membership-testable by token', () => {
    const caps = capabilitySet('pr', 'webhooks');
    expect(caps.has('pr')).toBe(true);
    expect(caps.has('checks')).toBe(false);
  });
});

describe('assertCapable (FR-005, Edge Case)', () => {
  it('returns void when the host advertises the capability', () => {
    expect(assertCapable(GITHUB_CAPABILITIES, 'pr', 'github')).toBeUndefined();
  });

  it('throws UnsupportedCapability for an absent flag (a generic data-plane-only host)', () => {
    const generic = capabilitySet(); // git-generic advertises nothing
    expect(() => assertCapable(generic, 'pr', 'generic')).toThrow(UnsupportedCapability);
  });

  it('the error names both the capability and the host', () => {
    const generic = capabilitySet();
    try {
      assertCapable(generic, 'webhooks', 'generic');
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedCapability);
      expect((err as UnsupportedCapability).capability).toBe('webhooks');
      expect((err as UnsupportedCapability).host).toBe('generic');
      expect((err as Error).message).toMatch(/unsupported by this host/);
    }
  });
});
