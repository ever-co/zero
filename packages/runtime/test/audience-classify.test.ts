/**
 * Audience classification + visitor class — additive hardening (§7 step 2, §55, §56, NFR-009).
 *
 * Exercises the REAL classifyRequester/deriveAudience (with the new tunable patterns) and
 * deriveVisitorClass (locale parsing, device, referrer cohorts) — including the helpers now exported
 * for reuse. Pure header parsing, no network.
 */

import { describe, it, expect } from 'vitest';
import {
  classifyRequester,
  deriveAudience,
  CRAWLER_UA,
  AGENT_UA,
  MACHINE_ACCEPT,
  deriveVisitorClass,
  localeFromAcceptLanguage,
  referrerCohort,
  DEFAULT_LOCALE,
  DEFAULT_VISITOR_ROLE,
} from '../src/index.js';

const h = (init: Record<string, string>): Headers => new Headers(init);

describe('classifyRequester (§7 step 2, FR-003)', () => {
  it('a plain browser is a human', () => {
    expect(classifyRequester(h({ 'user-agent': 'Mozilla/5.0', accept: 'text/html' }))).toBe('human');
  });

  it('explicit machine negotiation → agent', () => {
    expect(classifyRequester(h({ accept: 'application/json' }))).toBe('agent');
    expect(classifyRequester(h({ accept: 'text/markdown' }))).toBe('agent');
    expect(classifyRequester(h({ accept: 'application/mcp' }))).toBe('agent');
  });

  it('an agent-shaped User-Agent → agent', () => {
    expect(classifyRequester(h({ 'user-agent': 'curl/8.0' }))).toBe('agent');
    expect(classifyRequester(h({ 'user-agent': 'python-requests/2.31' }))).toBe('agent');
  });

  it('exported patterns are the defaults and can be overridden', () => {
    expect(CRAWLER_UA.test('Googlebot/2.1')).toBe(true);
    expect(AGENT_UA.test('claude-cli')).toBe(true);
    expect(MACHINE_ACCEPT.test('application/json')).toBe(true);
    // a custom agent pattern widens detection without forking the module.
    expect(classifyRequester(h({ 'user-agent': 'my-bespoke-bot' }), { agentUa: /bespoke/ }))
      .toBe('agent');
  });
});

describe('deriveAudience (§55)', () => {
  it('a crawler always gets indexable shared HTML', () => {
    expect(deriveAudience(h({ 'user-agent': 'Googlebot/2.1' }), 'human')).toBe('crawler');
  });

  it('an agent gets exactly the negotiated surface', () => {
    expect(deriveAudience(h({ accept: 'application/mcp' }), 'agent')).toBe('mcp');
    expect(deriveAudience(h({ accept: 'text/markdown' }), 'agent')).toBe('agent-md');
    expect(deriveAudience(h({ accept: 'application/json' }), 'agent')).toBe('agent-json');
    expect(deriveAudience(h({}), 'agent')).toBe('agent-md'); // default for an agent
  });

  it('a human gets human-html', () => {
    expect(deriveAudience(h({ accept: 'text/html' }), 'human')).toBe('human-html');
  });

  it('a custom crawler pattern is honored', () => {
    expect(deriveAudience(h({ 'user-agent': 'acme-indexer' }), 'human', { crawlerUa: /acme-indexer/ }))
      .toBe('crawler');
  });
});

describe('localeFromAcceptLanguage (§56)', () => {
  it('takes the first tag, stripping the q-weight and whitespace', () => {
    expect(localeFromAcceptLanguage('en-US,en;q=0.9,fr;q=0.8')).toBe('en-US');
    expect(localeFromAcceptLanguage('  de-DE ; q=0.7 ')).toBe('de-DE');
  });

  it('falls back to the default on absent / wildcard / empty tags', () => {
    expect(localeFromAcceptLanguage(null)).toBe(DEFAULT_LOCALE);
    expect(localeFromAcceptLanguage('')).toBe(DEFAULT_LOCALE);
    expect(localeFromAcceptLanguage('*')).toBe(DEFAULT_LOCALE);
    expect(localeFromAcceptLanguage(';q=0.8')).toBe(DEFAULT_LOCALE);
  });
});

describe('referrerCohort (§56, NFR-009)', () => {
  it('maps to coarse cohorts, never the raw URL', () => {
    expect(referrerCohort('https://www.google.com/search?q=secret')).toBe('search');
    expect(referrerCohort('https://twitter.com/someone')).toBe('social');
    expect(referrerCohort('https://t.co/abc')).toBe('social');
    expect(referrerCohort('https://news.ycombinator.com/item?id=1')).toBe('referral');
  });

  it('returns undefined for absent / unparseable referrers (never throws)', () => {
    expect(referrerCohort(null)).toBeUndefined();
    expect(referrerCohort('not a url')).toBeUndefined();
  });
});

describe('deriveVisitorClass (§10 Listing 3, §56)', () => {
  it('builds a coarse, privacy-preserving class from headers', () => {
    const vc = deriveVisitorClass(
      h({
        'accept-language': 'en-GB,en;q=0.9',
        'user-agent': 'Mozilla/5.0 (iPhone)',
        referer: 'https://www.bing.com/search',
      }),
      'member',
    );
    expect(vc.locale).toBe('en-GB');
    expect(vc.role).toBe('member');
    expect(vc.device).toBe('mobile');
    expect(vc.referrerCohort).toBe('search');
  });

  it('defaults role to "anon" and omits absent optional buckets', () => {
    const vc = deriveVisitorClass(h({}));
    expect(vc.role).toBe(DEFAULT_VISITOR_ROLE);
    expect(vc.locale).toBe(DEFAULT_LOCALE);
    expect(vc.device).toBeUndefined();
    expect(vc.referrerCohort).toBeUndefined();
  });

  it('classifies tablet vs desktop', () => {
    expect(deriveVisitorClass(h({ 'user-agent': 'Mozilla/5.0 (iPad)' })).device).toBe('tablet');
    expect(deriveVisitorClass(h({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0)' })).device)
      .toBe('desktop');
  });
});
