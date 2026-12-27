/**
 * R4 · per-RULE coverage of the deterministic a11y + policy rule set.
 *
 * The existing `deterministic-gate.test.ts` proves the gate integration (judge-beats / fail-closed)
 * and exercises exactly TWO rules: img-alt (a11y) and <script> (policy). It leaves the rest of the
 * structural rule family untested — label-for (with its hidden/submit skip + aria-label/labelledby
 * branches), heading-order, lang, landmark, and the iframe/object/embed/inline-handler/javascript:-URL
 * policy rules — which is why the module sat at ~56% branch coverage.
 *
 * These tests drive the REAL pure rule functions (`defaultA11yChecker.check` / `checkPolicy` /
 * `deterministicGateOverHtml` / `makeDeterministicGate`) directly — no model, no network, no fs — and
 * assert the EXACT violation each rule emits AND the clean (no-violation) sibling, so both sides of
 * every branch are pinned. They double as a behavioural spec of what the binary gate considers
 * inaccessible / unsafe.
 */

import { describe, expect, it } from 'vitest';

import {
  defaultA11yChecker,
  checkPolicy,
  deterministicGateOverHtml,
  makeDeterministicGate,
} from '../src/gate/deterministic-gate.js';

const a11y = (html: string) => defaultA11yChecker.check(html);
const violationsOf = (html: string) => a11y(html).violations.join(' | ');

describe('a11y rule · img-alt', () => {
  it('fails an <img> with no alt and one with an empty alt; passes a non-empty alt', () => {
    expect(a11y('<img src="/x.png">').pass).toBe(false);
    expect(violationsOf('<img src="/x.png">')).toMatch(/img-alt/);

    // Present-but-empty alt is still a violation (hasNonEmptyAttr trims → length 0).
    expect(a11y('<img src="/x.png" alt="">').pass).toBe(false);
    expect(a11y('<img src="/x.png" alt="   ">').pass).toBe(false);

    // A non-empty alt (single-quoted, to also exercise that capture group) passes.
    expect(a11y("<img src='/x.png' alt='hero photo'>").pass).toBe(true);
  });

  it('ignores an <img> that lives inside an HTML comment (withoutComments strip)', () => {
    expect(a11y('<!-- <img src="/x.png"> --><main><h1>ok</h1></main>').pass).toBe(true);
  });
});

describe('a11y rule · label-for', () => {
  it('fails an <input> with neither a matching <label for>, aria-label, nor aria-labelledby', () => {
    const r = a11y('<input id="email" type="text">');
    expect(r.pass).toBe(false);
    expect(r.violations.join(' ')).toMatch(/label-for/);
  });

  it('passes an <input> whose id is targeted by a <label for> (the id↔labelFors match branch)', () => {
    expect(a11y('<label for="email">Email</label><input id="email" type="text">').pass).toBe(true);
  });

  it('passes an <input> labelled by aria-label OR aria-labelledby (both OR branches)', () => {
    expect(a11y('<input type="text" aria-label="Email">').pass).toBe(true);
    expect(a11y('<input type="text" aria-labelledby="lbl">').pass).toBe(true);
  });

  it('skips non-labelable input types (hidden/submit/button/image/reset) — the continue branch', () => {
    expect(a11y('<input type="hidden" name="csrf">').pass).toBe(true);
    expect(a11y('<input type="submit" value="Go">').pass).toBe(true);
    expect(a11y('<input type="button" value="X">').pass).toBe(true);
    expect(a11y('<input type="image" src="/go.png" alt="go">').pass).toBe(true);
    expect(a11y('<input type="reset" value="Reset">').pass).toBe(true);
  });

  it('applies the rule to <select> and <textarea>, not just <input>', () => {
    expect(violationsOf('<select id="s"></select>')).toMatch(/label-for: <select>/);
    expect(violationsOf('<textarea id="t"></textarea>')).toMatch(/label-for: <textarea>/);
    expect(a11y('<label for="s">S</label><select id="s"></select>').pass).toBe(true);
  });
});

describe('a11y rule · heading-order', () => {
  it('fails when a heading level is skipped (h1 → h3) and passes a monotonic order', () => {
    expect(violationsOf('<h1>A</h1><h3>B</h3>')).toMatch(/heading-order: heading jumped from h1 to h3/);
    expect(a11y('<h1>A</h1><h2>B</h2><h3>C</h3>').pass).toBe(true);
    // Going back UP a level (h3 → h2) is allowed (only forward skips are flagged).
    expect(a11y('<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2>').pass).toBe(true);
  });
});

describe('a11y rule · lang (full documents)', () => {
  it('fails an <html> with no lang and passes an <html lang="…">', () => {
    // Include a landmark so ONLY the lang rule fires here.
    expect(violationsOf('<html><body><main><h1>x</h1></main></body></html>')).toMatch(/lang:/);
    expect(a11y('<html lang="en"><body><main><h1>x</h1></main></body></html>').pass).toBe(true);
  });

  it('does NOT apply the lang/landmark doc rules to a fragment with no <html> tag', () => {
    // A bare fragment (no <html>) must not trip lang or landmark — kit projections of fragments.
    expect(a11y('<p>just a fragment</p>').pass).toBe(true);
  });
});

describe('a11y rule · landmark (full documents)', () => {
  it('fails a full document that exposes no landmark region', () => {
    const r = a11y('<html lang="en"><body><h1>x</h1><p>no landmark here</p></body></html>');
    expect(r.pass).toBe(false);
    expect(r.violations.join(' ')).toMatch(/landmark: full document exposes no landmark region/);
  });

  it('passes when a semantic landmark element is present', () => {
    expect(a11y('<html lang="en"><body><nav>n</nav><h1>x</h1></body></html>').pass).toBe(true);
  });

  it('passes when a role attribute supplies the landmark', () => {
    expect(
      a11y('<html lang="en"><body><div role="main"><h1>x</h1></div></body></html>').pass,
    ).toBe(true);
  });
});

describe('policy rule · inert-HTML invariants', () => {
  it('fails on <script>, <iframe>, <object>, and <embed> — each with its own message', () => {
    expect(checkPolicy('<script>x()</script>').violations.join(' ')).toMatch(/<script>/);
    expect(checkPolicy('<iframe src="/e"></iframe>').violations.join(' ')).toMatch(/<iframe>/);
    expect(checkPolicy('<object data="/o"></object>').violations.join(' ')).toMatch(/<object>/);
    expect(checkPolicy('<embed src="/e">').violations.join(' ')).toMatch(/<embed>/);
  });

  it('fails on an inline event handler (onclick=…)', () => {
    const r = checkPolicy('<button onclick="steal()">x</button>');
    expect(r.pass).toBe(false);
    expect(r.violations.join(' ')).toMatch(/inline event handler is forbidden/);
  });

  it('fails on a javascript: URL in href/src/action', () => {
    expect(checkPolicy('<a href="javascript:alert(1)">x</a>').violations.join(' ')).toMatch(
      /javascript: URL is forbidden/,
    );
    expect(checkPolicy('<img src="javascript:bad()">').violations.join(' ')).toMatch(
      /javascript: URL is forbidden/,
    );
    expect(checkPolicy('<form action="javascript:bad()"></form>').violations.join(' ')).toMatch(
      /javascript: URL is forbidden/,
    );
  });

  it('passes clean inert HTML and ignores violations that are commented out', () => {
    expect(checkPolicy('<main><a href="/jobs">Jobs</a></main>').pass).toBe(true);
    expect(checkPolicy('<!-- <script>x()</script> --><main>ok</main>').pass).toBe(true);
  });
});

describe('deterministicGateOverHtml · AND-s a11y + policy into one verdict', () => {
  it('reports a clean page as both-pass', () => {
    const v = deterministicGateOverHtml('<main><h1>Jobs</h1></main>');
    expect(v.a11y.pass).toBe(true);
    expect(v.policy.pass).toBe(true);
  });

  it('reports a page that fails BOTH dimensions independently', () => {
    const v = deterministicGateOverHtml('<main><img src="/x"><script>x()</script></main>');
    expect(v.a11y.pass).toBe(false); // img-alt
    expect(v.policy.pass).toBe(false); // <script>
  });

  it('accepts an injected custom A11yChecker (the NFR-012 seam) over the default', () => {
    const alwaysFail = { check: () => ({ pass: false, violations: ['axe: synthetic'] }) };
    const v = deterministicGateOverHtml('<main><h1>clean</h1></main>', alwaysFail);
    expect(v.a11y.pass).toBe(false);
    expect(v.a11y.violations).toContain('axe: synthetic');
    // Policy is still the built-in rule set and a clean page passes it.
    expect(v.policy.pass).toBe(true);
  });
});

describe('makeDeterministicGate · resolver-backed seam', () => {
  it('certifies a clean preview (async resolver) as both-pass', async () => {
    const gate = makeDeterministicGate(async () => '<main><h1>ok</h1></main>');
    const v = await gate.evaluate({ url: '/x' }, 'preview://x');
    expect(v.a11y.pass).toBe(true);
    expect(v.policy.pass).toBe(true);
  });

  it('fails-closed when the resolver returns an empty string (unreadable preview)', async () => {
    const gate = makeDeterministicGate(() => '');
    const v = await gate.evaluate({ url: '/x' }, 'preview://x');
    expect(v.a11y.pass).toBe(false);
    expect(v.policy.pass).toBe(false);
    expect(v.a11y.violations.join(' ')).toMatch(/fail-closed/);
  });

  it('fails-closed when the resolver throws', async () => {
    const gate = makeDeterministicGate(() => {
      throw new Error('boom');
    });
    const v = await gate.evaluate({ url: '/x' }, 'preview://x');
    expect(v.a11y.pass).toBe(false);
    expect(v.policy.pass).toBe(false);
  });
});
