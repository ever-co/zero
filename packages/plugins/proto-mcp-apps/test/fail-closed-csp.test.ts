/**
 * fail-closed-csp.test.ts — every axis fails closed on an unresolvable origin (NFR-003, guardrail).
 * The grounding-as-CSP invariant cannot regress to a wildcard on ANY axis.
 */
import { describe, expect, it } from 'vitest';
import { assertNoWildcard, deriveCsp, FailClosedCspError } from '../src/meta-ui/derive-csp.js';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { grounding, input } from './fixtures/index.js';
import type { GroundingContext } from '../src/types.js';

const AXES = ['connect', 'resource', 'frame', 'baseUri'] as const;

function withWildcardOn(axis: (typeof AXES)[number], token: string): GroundingContext {
  return {
    ...grounding,
    sources: { ...grounding.sources, [axis]: [token] },
  };
}

describe('fail-closed CSP (NFR-003)', () => {
  for (const axis of AXES) {
    it(`axis "${axis}" fails closed on a bare wildcard`, () => {
      expect(() => deriveCsp(withWildcardOn(axis, '*'))).toThrow(FailClosedCspError);
    });

    it(`axis "${axis}" fails closed on an embedded wildcard origin`, () => {
      expect(() => deriveCsp(withWildcardOn(axis, '*.acme.test'))).toThrow(FailClosedCspError);
    });

    it(`axis "${axis}" fails closed on an empty/whitespace origin`, () => {
      expect(() => deriveCsp(withWildcardOn(axis, '   '))).toThrow(FailClosedCspError);
    });
  }

  it('projectMcpApp fails closed BEFORE emitting any resource (NFR-003)', () => {
    expect(() => projectMcpApp(withWildcardInput())).toThrow(/cannot derive CSP|fail.?closed/i);
  });

  it('assertNoWildcard trips on a smuggled wildcard (defence-in-depth)', () => {
    expect(() =>
      assertNoWildcard({
        connectDomains: ['*'],
        resourceDomains: [],
        frameDomains: [],
        baseUriDomains: [],
      }),
    ).toThrow(FailClosedCspError);
  });

  function withWildcardInput() {
    return { ...input, grounding: withWildcardOn('connect', '*') };
  }
});
