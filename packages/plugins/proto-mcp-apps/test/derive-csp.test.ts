/**
 * derive-csp.test.ts — CSP derived from grounded data; restrictive default; fail-closed.
 * FR-005, NFR-003, acceptance #2, edge case, quickstart §3. The load-bearing correctness piece.
 */
import { describe, expect, it } from 'vitest';
import {
  deriveCsp,
  deriveCspOrFallback,
  FailClosedCspError,
} from '../src/meta-ui/derive-csp.js';
import { grounding, unresolvableGrounding } from './fixtures/index.js';

describe('deriveCsp — grounding mapped onto CSP', () => {
  it('derives each axis strictly from the grounded sources (acceptance #2, FR-005)', () => {
    const csp = deriveCsp(grounding);
    expect(csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
    expect(csp.resourceDomains).toEqual(['img.acme.test']);
  });

  it('applies restrictive (empty) defaults to un-needed axes (FR-005, NFR-003)', () => {
    const csp = deriveCsp(grounding);
    expect(csp.frameDomains).toEqual([]);
    expect(csp.baseUriDomains).toEqual([]);
  });

  it('never emits a wildcard/permissive allow-list (NFR-003)', () => {
    const csp = deriveCsp(grounding);
    expect(JSON.stringify(csp)).not.toContain('*');
  });

  it('accepts full origins and normalises to the host (FR-005)', () => {
    const csp = deriveCsp({
      ...grounding,
      sources: { ...grounding.sources, connect: ['https://api.acme.test'] },
    });
    expect(csp.connectDomains).toEqual(['api.acme.test']);
  });

  it('fails closed when a source origin cannot be resolved (edge case, NFR-003)', () => {
    expect(() => deriveCsp(unresolvableGrounding)).toThrow(/cannot derive CSP|fail.?closed/i);
    expect(() => deriveCsp(unresolvableGrounding)).toThrow(FailClosedCspError);
  });

  // D3 / research Open Question 3 — fail-closed vs. JSON-fallback, selected by failClosedCsp:
  // `deny` (default) throws; `json-fallback` degrades to the SAFE JSON projection (no permissive CSP).
  describe('deriveCspOrFallback — the failClosedCsp policy branch (D3)', () => {
    it('a resolvable grounding always yields { mode: "csp" } regardless of policy', () => {
      const denied = deriveCspOrFallback(grounding); // default = deny
      const fallback = deriveCspOrFallback(grounding, 'json-fallback');
      expect(denied).toMatchObject({ mode: 'csp' });
      expect(fallback).toMatchObject({ mode: 'csp' });
      if (denied.mode === 'csp') {
        expect(denied.csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
      }
    });

    it('deny (default) still fails closed on an unresolvable origin — throws, never widens', () => {
      expect(() => deriveCspOrFallback(unresolvableGrounding)).toThrow(FailClosedCspError);
      expect(() => deriveCspOrFallback(unresolvableGrounding, 'deny')).toThrow(FailClosedCspError);
    });

    it('json-fallback degrades to the JSON projection instead of throwing (no permissive CSP)', () => {
      const result = deriveCspOrFallback(unresolvableGrounding, 'json-fallback');
      expect(result.mode).toBe('json-fallback');
      if (result.mode === 'json-fallback') {
        // it carries the fail-closed reason (the unresolvable origin) — the projection degrades, it
        // does NOT emit a widened allow-list. There is no `csp` to inspect for a `*`.
        expect(result.reason).toBeInstanceOf(FailClosedCspError);
      }
      // critically: a wildcard is NEVER emitted under EITHER policy — json-fallback simply does not
      // project the HTML surface, so there is no allow-list to widen.
      expect(JSON.stringify(result)).not.toContain('"*"');
    });
  });
});
