/**
 * derive-csp-hardening.test.ts — tighter bare-host validation (NFR-003, defence-in-depth).
 *
 * The CSP derivation now validates every resolved origin against a conservative host shape, so a
 * malformed token (userinfo, embedded `@`, leading/trailing/consecutive dots) can never slip into
 * an allow-list. Legitimate hosts — dotted, single-label `localhost`, and ported origins — still
 * pass. Complements derive-csp.test.ts / fail-closed-csp.test.ts (which cover wildcards/paths).
 */
import { describe, expect, it } from 'vitest';
import { deriveCsp, FailClosedCspError } from '../src/meta-ui/derive-csp.js';
import { grounding } from './fixtures/index.js';
import type { GroundingContext } from '../src/types.js';

function withConnect(values: string[]): GroundingContext {
  return { ...grounding, sources: { ...grounding.sources, connect: values } };
}

describe('deriveCsp — accepts legitimate hosts', () => {
  it('accepts a single-label host (localhost)', () => {
    expect(deriveCsp(withConnect(['localhost'])).connectDomains).toEqual(['localhost']);
  });

  it('accepts a dotted multi-label host', () => {
    expect(deriveCsp(withConnect(['a.b.c.acme.test'])).connectDomains).toEqual(['a.b.c.acme.test']);
  });

  it('accepts a host with a hyphen in a label', () => {
    expect(deriveCsp(withConnect(['my-api.acme.test'])).connectDomains).toEqual(['my-api.acme.test']);
  });

  it('accepts a full origin with an explicit port and normalises to host:port', () => {
    expect(deriveCsp(withConnect(['https://api.acme.test:8443'])).connectDomains).toEqual([
      'api.acme.test:8443',
    ]);
  });
});

describe('deriveCsp — fails closed on malformed bare hosts (NFR-003)', () => {
  it('fails closed on a leading dot', () => {
    expect(() => deriveCsp(withConnect(['.acme.test']))).toThrow(FailClosedCspError);
  });

  it('fails closed on a trailing dot', () => {
    expect(() => deriveCsp(withConnect(['acme.test.']))).toThrow(FailClosedCspError);
  });

  it('fails closed on consecutive dots', () => {
    expect(() => deriveCsp(withConnect(['acme..test']))).toThrow(FailClosedCspError);
  });

  it('fails closed on a bare token with an embedded @ (not a valid bare host)', () => {
    expect(() => deriveCsp(withConnect(['user@acme.test']))).toThrow(FailClosedCspError);
  });

  it('strips userinfo from a full origin, keeping only the clean host (no smuggled authority)', () => {
    // `URL.host` excludes userinfo, so a userinfo-bearing origin normalises to its bare host. The
    // host is then re-validated against BARE_HOST, so only a clean `acme.test` enters the allow-list.
    expect(deriveCsp(withConnect(['https://user:pw@acme.test'])).connectDomains).toEqual([
      'acme.test',
    ]);
  });

  it('fails closed on an underscore (not a valid host label char)', () => {
    expect(() => deriveCsp(withConnect(['bad_host.acme.test']))).toThrow(FailClosedCspError);
  });
});
