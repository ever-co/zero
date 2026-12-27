/**
 * R4 + R5 · the DETERMINISTIC a11y + policy hard gate + the advisory-judge split.
 * spec-028 FR-005/NFR-009 (deterministic binary hard gate) + FR-006 (LLM judge advisory only,
 * `GATE_BEATS_JUDGE`).
 *
 * Today the only place a11y/policy are scored is the LLM judge (`synthesis/judge.ts` `scoreProposal`).
 * R4 adds a deterministic, creds-free, BINARY a11y+policy gate over the rendered inert HTML; R5 makes the
 * model judge ADVISORY for those dimensions. These tests prove BOTH with the REAL `gateProposal`:
 *   - the deterministic gate REJECTS an inaccessible / policy-violating page even when the (mock) judge
 *     says a11y/policy "pass" — the judge can no longer admit a broken page;
 *   - the deterministic gate ADMITS a clean page even when the judge says a11y/policy "fail" — the judge
 *     can no longer block an accessible page (the advisory opinion is recorded but never gates);
 *   - faithfulness STILL gates (R5 keeps it a gated dimension): a deterministically-clean page with
 *     below-bar faithfulness is still rejected.
 * Creds-free + deterministic: the rule set is a structural scan, no model.
 */

import { describe, expect, it } from 'vitest';

import { gateProposal, type GateDeps } from '../src/gate/gate.js';
import {
  makeDeterministicGate,
  deterministicGateOverHtml,
  checkPolicy,
  defaultA11yChecker,
} from '../src/gate/deterministic-gate.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import type { RouteProposal } from '../src/contracts.js';
import { cluster, ledgerEntry, mockEvals, mockPreview, passingEvals } from './helpers.js';

function proposal(over: Partial<RouteProposal> = {}): RouteProposal {
  return {
    url: '/remote-react-jobs',
    intent: 'remote react jobs',
    groundingQuery: 'remote react jobs',
    layout: { kit: 'html', islands: ['directory-index'] },
    sourceCluster: cluster({
      candidateIntent: 'remote react jobs',
      weight: 10,
      members: [ledgerEntry({ intent: 'remote react jobs', count: 10, exemplars: ['a', 'b'] })],
    }),
    ...over,
  };
}

/** A clean, accessible, inert page the deterministic gate passes. */
const CLEAN_HTML =
  '<main><h1>Remote React Jobs</h1><p>A directory of remote React roles.</p></main>';
/** A page with an a11y violation (img without alt) the deterministic gate fails. */
const INACCESSIBLE_HTML = '<main><h1>Jobs</h1><img src="/hero.png"></main>';
/** A page with a policy violation (an inline <script>) the deterministic gate fails. */
const UNSAFE_HTML = '<main><h1>Jobs</h1><script>steal()</script></main>';

/** Build a deterministic gate whose preview HTML resolver returns a fixed body (no network). */
function fixedGate(html: string) {
  return makeDeterministicGate(() => html);
}

describe('R4 · deterministic a11y/policy rule set (pure, binary)', () => {
  it('passes a clean inert page and fails a11y/policy violations — never a score', () => {
    const clean = deterministicGateOverHtml(CLEAN_HTML);
    expect(clean.a11y.pass).toBe(true);
    expect(clean.policy.pass).toBe(true);

    const a11y = defaultA11yChecker.check(INACCESSIBLE_HTML);
    expect(a11y.pass).toBe(false);
    expect(a11y.violations.join(' ')).toMatch(/img-alt/);

    const policy = checkPolicy(UNSAFE_HTML);
    expect(policy.pass).toBe(false);
    expect(policy.violations.join(' ')).toMatch(/script/);
  });

  it('is DETERMINISTIC: the same HTML yields the same verdict every run', () => {
    const a = deterministicGateOverHtml(INACCESSIBLE_HTML);
    const b = deterministicGateOverHtml(INACCESSIBLE_HTML);
    expect(b.a11y.pass).toBe(a.a11y.pass);
    expect(b.policy.pass).toBe(a.policy.pass);
  });
});

describe('R4 + R5 · deterministic gate beats the advisory judge in gateProposal', () => {
  it('REJECTS an inaccessible page even though the JUDGE says a11y:pass (judge cannot admit a broken page)', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      // The model judge is wrong/over-optimistic: it says everything passes.
      evals: mockEvals({ faithfulness: 0.99, score: passingEvals(0.99) }),
      config: DEFAULT_CONFIG,
      deterministicGate: fixedGate(INACCESSIBLE_HTML),
    };
    const result = await gateProposal(proposal(), deps);

    expect(result.decision).toBe('reject'); // deterministic a11y fail overrides the judge's pass
    expect(result.deterministic?.a11y.pass).toBe(false);
    // The judge's optimistic a11y opinion is RECORDED as advisory, but it did NOT gate.
    expect(result.advisory?.judgeA11y).toBe('pass');
  });

  it('REJECTS a policy-violating page even though the JUDGE says policy:pass', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: passingEvals(0.99) }),
      config: DEFAULT_CONFIG,
      deterministicGate: fixedGate(UNSAFE_HTML),
    };
    const result = await gateProposal(proposal(), deps);
    expect(result.decision).toBe('reject');
    expect(result.deterministic?.policy.pass).toBe(false);
  });

  it('ADMITS a clean page even though the JUDGE says a11y:fail (advisory cannot BLOCK an accessible page)', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      // The judge is over-strict: it (wrongly) fails a11y AND policy. With the deterministic gate present
      // those become advisory — they must NOT block the clean page.
      evals: mockEvals({
        faithfulness: 0.99,
        score: { faithfulness: 0.99, policy: 'fail', a11y: 'fail', linkIntegrity: 'pass' },
      }),
      config: DEFAULT_CONFIG,
      deterministicGate: fixedGate(CLEAN_HTML),
    };
    const result = await gateProposal(proposal(), deps);

    expect(result.decision).toBe('admit'); // GATE_BEATS_JUDGE: the advisory fail cannot flip it
    expect(result.deterministic?.a11y.pass).toBe(true);
    expect(result.deterministic?.policy.pass).toBe(true);
    expect(result.advisory?.judgeA11y).toBe('fail'); // recorded, but did not gate
  });

  it('faithfulness STILL gates (R5): a deterministically-clean page with below-bar faithfulness is rejected', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      // a11y/policy clean via the deterministic gate, but faithfulness is far below the route-creation bar.
      evals: mockEvals({
        faithfulness: 0.2,
        score: { faithfulness: 0.2, policy: 'pass', a11y: 'pass', linkIntegrity: 'pass' },
      }),
      config: DEFAULT_CONFIG,
      deterministicGate: fixedGate(CLEAN_HTML),
    };
    const result = await gateProposal(proposal(), deps);
    expect(result.decision).toBe('reject');
    // A thin-data reject still degrades to a content gap (FR-017) — the deterministic gate didn't change that.
    expect(result.degradedTo?.reason).toBe('below-faithfulness-floor');
  });

  it('linkIntegrity STILL gates (R5): the deterministic gate does not override link integrity', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      evals: mockEvals({
        faithfulness: 0.99,
        score: { faithfulness: 0.99, policy: 'pass', a11y: 'pass', linkIntegrity: 'fail' },
      }),
      config: DEFAULT_CONFIG,
      deterministicGate: fixedGate(CLEAN_HTML),
    };
    const result = await gateProposal(proposal(), deps);
    expect(result.decision).toBe('reject'); // a dangling link still blocks, deterministic gate or not
  });

  it('a fail-closed deterministic gate (unreadable preview) rejects even a judge-pass proposal', async () => {
    const deps: GateDeps = {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: passingEvals(0.99) }),
      config: DEFAULT_CONFIG,
      // The resolver throws → the gate is fail-closed (a11y + policy both fail).
      deterministicGate: makeDeterministicGate(() => {
        throw new Error('preview unreachable');
      }),
    };
    const result = await gateProposal(proposal(), deps);
    expect(result.decision).toBe('reject');
    expect(result.deterministic?.a11y.pass).toBe(false);
    expect(result.deterministic?.policy.pass).toBe(false);
  });

  it('ABSENT deterministic gate → the prior behaviour (the judge gates a11y/policy) is unchanged', async () => {
    // No deterministicGate: a judge policy:fail must still reject (back-compat, additive proof).
    const reject = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: { ...passingEvals(0.99), policy: 'fail' } }),
      config: DEFAULT_CONFIG,
    });
    expect(reject.decision).toBe('reject');
    expect(reject.deterministic).toBeUndefined();
    expect(reject.advisory).toBeUndefined();

    const admit = await gateProposal(proposal(), {
      preview: mockPreview(),
      evals: mockEvals({ faithfulness: 0.99, score: passingEvals(0.99) }),
      config: DEFAULT_CONFIG,
    });
    expect(admit.decision).toBe('admit');
  });
});
