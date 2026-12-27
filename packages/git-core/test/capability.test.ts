/**
 * @ever-zero/git-core — the shared capability helpers + the refuse-on-unsupported guard
 * (FR-003, FR-005, FR-006, AC-5, Edge Case).
 *
 * These are the byte-identical helpers every git-* adapter re-exports. The guard MUST refuse
 * (throw `UnsupportedCapability`) for an absent flag and return void when present — never a silent
 * no-op (defense in depth: the caller checks AND the provider enforces).
 */
import { describe, expect, it } from 'vitest';

import {
  capabilitySet,
  hasCapability,
  requireCapability,
  UnsupportedCapability,
  type Capability,
  type CapabilitySet,
} from '../src/index.js';

describe('capabilitySet', () => {
  it('builds a Set membership-testable by token', () => {
    const caps = capabilitySet('pr', 'webhooks');
    expect(caps.has('pr')).toBe(true);
    expect(caps.has('checks')).toBe(false);
  });

  it('accepts a spread readonly array (the git-github call site shape)', () => {
    const flags: readonly Capability[] = ['pr', 'webhooks', 'checks', 'releases', 'repo:create'];
    const caps = capabilitySet(...flags);
    expect([...caps].sort()).toEqual([...flags].sort());
  });

  it('an empty set advertises nothing (the git-generic floor)', () => {
    const caps = capabilitySet();
    expect(caps.size).toBe(0);
  });
});

describe('hasCapability', () => {
  it('reports membership for a token', () => {
    const caps: CapabilitySet = capabilitySet('pr');
    expect(hasCapability(caps, 'pr')).toBe(true);
    expect(hasCapability(caps, 'releases')).toBe(false);
  });
});

describe('requireCapability (FR-005, Edge Case)', () => {
  it('returns void when the host advertises the capability', () => {
    expect(requireCapability(capabilitySet('pr'), 'pr', 'github')).toBeUndefined();
  });

  it('throws UnsupportedCapability for an absent flag (a data-plane-only host)', () => {
    const generic = capabilitySet();
    expect(() => requireCapability(generic, 'pr', 'generic')).toThrow(UnsupportedCapability);
  });

  it('the error names both the capability and the host, with a stable message', () => {
    try {
      requireCapability(capabilitySet(), 'webhooks', 'generic');
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedCapability);
      expect((err as UnsupportedCapability).name).toBe('UnsupportedCapability');
      expect((err as UnsupportedCapability).capability).toBe('webhooks');
      expect((err as UnsupportedCapability).host).toBe('generic');
      expect((err as Error).message).toBe("'webhooks' is unsupported by this host (generic)");
    }
  });
});
