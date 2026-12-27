/**
 * Skills catalog (§72.8, FR-018) — REAL ranked data + typed lookup/ranking API.
 */
import { describe, it, expect } from 'vitest';
import { validateSkillManifest, isValidSkillName, isValidSkillDescription } from '@ever-zero/core';

import {
  listSkills,
  skillsCatalog,
  findSkill,
  hasSkill,
  skillsByFamily,
  listSkillFamilies,
  listSkillJobs,
  vendorSkills,
  scoreSkillForJobs,
  recommendSkills,
  skillManifest,
  findSkillManifest,
  RANK_SCORE,
  RANK_TIER_ORDER,
  rankTiers,
  compareSkillsByRank,
  rankSkills,
  skillUsageCount,
  scoreSkillRelevance,
  rankSkillsBySignal,
} from '../src/skills-catalog.js';
import type { SkillUsageStore } from '../src/skills-catalog.js';

describe('Skills catalog — canonical §72.8 rows', () => {
  it('ships every canonical §72.8 skill as an addressable row', () => {
    const names = listSkills().map((s) => s.name);
    for (const expected of [
      'query-postgres',
      'understand-schema',
      'posthog-setup',
      'sentry-agent',
      'seo-audit',
      'i18n-content',
    ]) {
      expect(names).toContain(expected);
    }
  });

  it('R1: ships ONLY disclosure level-1 metadata (name + description + rank), no body/bundled', () => {
    for (const entry of listSkills()) {
      // disclosure level 1 fields present
      expect(typeof entry.name).toBe('string');
      expect(typeof entry.description).toBe('string');
      // no body / bundled-file fields leak into the catalog row
      expect(entry).not.toHaveProperty('instructions');
      expect(entry).not.toHaveProperty('bundled');
      expect(entry).not.toHaveProperty('loadBody');
    }
  });

  it('FR-004 / NFR-008: every row passes @ever-zero/core open-standard manifest validation', () => {
    for (const entry of listSkills()) {
      expect(isValidSkillName(entry.name), `name ${entry.name}`).toBe(true);
      expect(isValidSkillDescription(entry.description), `desc ${entry.name}`).toBe(true);
      const v = validateSkillManifest({ name: entry.name, description: entry.description });
      expect(v.ok, JSON.stringify(v)).toBe(true);
    }
  });

  it('carries the §72.8 verbatim "Ever Zero rank / when to pick" guidance', () => {
    expect(findSkill('query-postgres')?.everRank).toContain('Default for any Postgres-backed site');
    expect(findSkill('posthog-setup')?.everRank).toContain('Recommended');
    expect(findSkill('sentry-agent')?.everRank).toContain("Sentry's official agent skill");
    expect(findSkill('i18n-content')?.everRank).toContain('multi-locale');
  });

  it('marks vendor skills (§63) and assigns families', () => {
    expect(findSkill('posthog-setup')?.vendor).toBe(true);
    expect(findSkill('sentry-agent')?.vendor).toBe(true);
    expect(findSkill('query-postgres')?.family).toBe('data-source');
    expect(findSkill('understand-schema')?.family).toBe('data-source');
  });
});

describe('Skills catalog — ranking (FR-018, R4: Ever Zero-recommended-first, by job)', () => {
  it('listSkills() sorts default > recommended > optional, ties broken by name', () => {
    const ordered = listSkills();
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const cur = ordered[i]!;
      expect(RANK_SCORE[prev.rankTier]).toBeGreaterThanOrEqual(RANK_SCORE[cur.rankTier]);
    }
    // the two `default` Postgres skills lead the catalog
    expect(ordered.slice(0, 2).map((s) => s.rankTier)).toEqual(['default', 'default']);
  });

  it('recommendSkills(["postgres"]) surfaces the default Postgres data-source skills', () => {
    const rec = recommendSkills(['postgres']).map((s) => s.name);
    expect(rec).toContain('query-postgres');
    expect(rec).toContain('understand-schema');
    expect(rec).not.toContain('seo-audit');
  });

  it('recommendSkills is case-insensitive and ranks recommended above optional', () => {
    const rec = recommendSkills(['ANALYTICS', 'I18N']).map((s) => s.name);
    // posthog-setup (recommended) must sort before i18n-content (optional)
    expect(rec.indexOf('posthog-setup')).toBeLessThan(rec.indexOf('i18n-content'));
  });

  it('recommendSkills([]) returns the whole ranked catalog (default browse order)', () => {
    expect(recommendSkills([])).toEqual(listSkills());
  });

  it('skillsByFamily filters to one job family, ranked', () => {
    const ds = skillsByFamily('data-source').map((s) => s.name);
    expect(ds).toEqual(expect.arrayContaining(['query-postgres', 'understand-schema']));
    expect(ds).not.toContain('seo-audit');
  });
});

describe('Skills catalog — lookup API', () => {
  it('findSkill returns undefined for an unknown name', () => {
    expect(findSkill('does-not-exist')).toBeUndefined();
  });

  it('skillsCatalog() returns the ranked entries as the contract SkillsCatalog shape', () => {
    const cat = skillsCatalog();
    expect(cat.entries).toEqual(listSkills());
  });

  it('skillManifest() yields the level-1 { name, description } and throws on unknown', () => {
    const m = skillManifest('query-postgres');
    expect(m).toEqual({
      name: 'query-postgres',
      description: findSkill('query-postgres')!.description,
    });
    expect(() => skillManifest('nope')).toThrow(/unknown skill/);
  });

  it('findSkillManifest() is the non-throwing companion (manifest or undefined)', () => {
    expect(findSkillManifest('query-postgres')).toEqual(skillManifest('query-postgres'));
    expect(findSkillManifest('nope')).toBeUndefined();
  });

  it('hasSkill() predicate mirrors findSkill presence', () => {
    expect(hasSkill('query-postgres')).toBe(true);
    expect(hasSkill('nope')).toBe(false);
  });
});

describe('Skills catalog — rank-tier seam (RANK_TIER_ORDER / RANK_SCORE / comparators)', () => {
  it('RANK_SCORE is derived from RANK_TIER_ORDER, keeping the §72.8 weights verbatim', () => {
    expect(RANK_TIER_ORDER).toEqual(['default', 'recommended', 'optional']);
    expect(rankTiers()).toEqual(['default', 'recommended', 'optional']);
    // unchanged editorial values
    expect(RANK_SCORE).toEqual({ default: 100, recommended: 75, optional: 50 });
  });

  it('RANK_SCORE is frozen (the default signal is immutable; pass a custom map to override)', () => {
    expect(Object.isFrozen(RANK_SCORE)).toBe(true);
  });

  it('compareSkillsByRank() with a custom score map re-orders without touching the catalog (R4 seam)', () => {
    // invert the signal: optional should now lead
    const inverted = { default: 1, recommended: 2, optional: 3 };
    const ordered = rankSkills(listSkills(), inverted);
    expect(ordered[0]!.rankTier).toBe('optional');
    // default map leaves the catalog unchanged
    expect(rankSkills(listSkills())).toEqual(listSkills());
  });

  it('compareSkillsByRank() treats an unknown tier as score 0 (sorts last), never NaN', () => {
    const cmp = compareSkillsByRank({ default: 100 }); // recommended/optional unknown → 0
    const ordered = [...listSkills()].sort(cmp);
    expect(ordered[0]!.rankTier).toBe('default');
    expect(ordered.every((s) => typeof s.name === 'string')).toBe(true);
  });

  it('rankSkills() returns a new array and never mutates its input', () => {
    const input = listSkills();
    const copy = [...input];
    const out = rankSkills(input);
    expect(out).not.toBe(input);
    expect(input).toEqual(copy); // unchanged
  });
});

describe('Skills catalog — discovery + scored recommendation helpers', () => {
  it('listSkillFamilies() returns the distinct families present', () => {
    const fams = listSkillFamilies();
    expect(fams).toEqual(expect.arrayContaining(['data-source', 'integration', 'content', 'SEO']));
    // distinct
    expect(new Set(fams).size).toBe(fams.length);
  });

  it('listSkillJobs() returns the distinct, sorted, lower-cased job vocabulary', () => {
    const jobs = listSkillJobs();
    expect(jobs).toContain('postgres');
    expect(jobs).toContain('analytics');
    expect([...jobs]).toEqual([...jobs].sort()); // sorted
    expect(new Set(jobs).size).toBe(jobs.length); // distinct
    expect(jobs.every((j) => j === j.toLowerCase())).toBe(true); // lower-cased
  });

  it('vendorSkills() returns only §63 vendor skills', () => {
    const names = vendorSkills().map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(['posthog-setup', 'sentry-agent']));
    expect(names).not.toContain('query-postgres');
  });

  it('scoreSkillForJobs() counts case-insensitive job matches', () => {
    const qp = findSkill('query-postgres')!;
    expect(scoreSkillForJobs(qp, ['POSTGRES', 'sql'])).toBe(2);
    expect(scoreSkillForJobs(qp, ['analytics'])).toBe(0);
    expect(scoreSkillForJobs(qp, [])).toBe(0);
    expect(scoreSkillForJobs(qp, ['  ', ''])).toBe(0); // blanks ignored
  });
});

describe('Skills catalog — recommendSkills options overload (backward compatible)', () => {
  it('array form is unchanged', () => {
    expect(recommendSkills(['postgres']).map((s) => s.name)).toEqual(
      expect.arrayContaining(['query-postgres', 'understand-schema']),
    );
  });

  it('object form { jobs } matches the array form', () => {
    expect(recommendSkills({ jobs: ['postgres'] })).toEqual(recommendSkills(['postgres']));
    expect(recommendSkills({})).toEqual(recommendSkills([]));
  });

  it('normalizes whitespace + case in job tags', () => {
    expect(recommendSkills(['  Postgres '])).toEqual(recommendSkills(['postgres']));
  });

  it('limit caps the ranked result', () => {
    const top = recommendSkills({ limit: 2 });
    expect(top.length).toBe(2);
    expect(top).toEqual(listSkills().slice(0, 2));
    // 'content' matches both seo-audit + i18n-content (both optional); tie breaks by name → i18n-content first.
    expect(recommendSkills({ jobs: ['content'], limit: 1 }).map((s) => s.name)).toEqual([
      'i18n-content',
    ]);
  });

  it('family restricts before ranking', () => {
    const ds = recommendSkills({ family: 'data-source' }).map((s) => s.name);
    expect(ds).toEqual(skillsByFamily('data-source').map((s) => s.name));
  });

  it('includeVendor:false excludes §63 vendor skills', () => {
    const rec = recommendSkills({ jobs: ['integration'], includeVendor: false });
    expect(rec.some((s) => s.vendor === true)).toBe(false);
  });

  it('byRelevance orders by number of matched jobs first', () => {
    // query-postgres matches both postgres+sql (2); seo-audit matches only seo (1)
    const rec = recommendSkills({ jobs: ['postgres', 'sql', 'seo'], byRelevance: true });
    expect(rec[0]!.name).toBe('query-postgres');
    expect(rec.map((s) => s.name)).toContain('seo-audit');
    expect(rec.indexOf(findSkill('query-postgres')!)).toBeLessThan(
      rec.findIndex((s) => s.name === 'seo-audit'),
    );
  });
});

// ---------------------------------------------------------------------------------------------------
// Usage/relevance ranking over the curated seed (governance, catalog.policy.md R4).
// The blend: (a) relevance to context/query, (b) optional INJECTED usage store, with
// (c) the editorial curated order as the seed + deterministic tiebreak + fallback. Strictly additive:
// no query + no usage store ⇒ exactly the curated order (no regression).
// ---------------------------------------------------------------------------------------------------

describe('skillUsageCount — the injected, optional usage seam (creds-free, normalized)', () => {
  it('returns 0 when no store is injected (→ usage signal is absent, curated fallback)', () => {
    expect(skillUsageCount(undefined, 'query-postgres')).toBe(0);
  });

  it('reads a record store by name', () => {
    expect(skillUsageCount({ 'seo-audit': 7 }, 'seo-audit')).toBe(7);
    expect(skillUsageCount({ 'seo-audit': 7 }, 'i18n-content')).toBe(0); // missing key → 0
  });

  it('reads a function store by name (a live tally)', () => {
    const tally: SkillUsageStore = (n) => (n === 'sentry-agent' ? 42 : undefined);
    expect(skillUsageCount(tally, 'sentry-agent')).toBe(42);
    expect(skillUsageCount(tally, 'query-postgres')).toBe(0);
  });

  it('normalizes malformed/negative/non-finite counts to 0 (sort can never destabilize)', () => {
    expect(skillUsageCount({ x: Number.NaN }, 'x')).toBe(0);
    expect(skillUsageCount({ x: -5 }, 'x')).toBe(0);
    expect(skillUsageCount({ x: Number.POSITIVE_INFINITY }, 'x')).toBe(0);
    expect(skillUsageCount({ x: 0 }, 'x')).toBe(0);
    // a NaN-returning function is tolerated too
    expect(skillUsageCount(() => Number.NaN, 'x')).toBe(0);
  });
});

describe('scoreSkillRelevance — the relevance leg of the blend (R4 "by job", widened)', () => {
  const qp = findSkill('query-postgres')!;
  const seo = findSkill('seo-audit')!;

  it('empty context scores 0 for every row (→ the no-regression case)', () => {
    for (const e of listSkills()) expect(scoreSkillRelevance(e, {})).toBe(0);
  });

  it('explicit jobs match scoreSkillForJobs semantics (+1 per matched tag)', () => {
    expect(scoreSkillRelevance(qp, { jobs: ['postgres', 'sql'] })).toBe(
      scoreSkillForJobs(qp, ['postgres', 'sql']),
    );
    expect(scoreSkillRelevance(qp, { jobs: ['postgres', 'sql'] })).toBe(2);
  });

  it('installed capabilities count as extra job tags and match the family', () => {
    // 'postgres' is a job tag of query-postgres
    expect(scoreSkillRelevance(qp, { installed: ['postgres'] })).toBe(1);
    // 'data-source' is query-postgres's FAMILY (not in its jobs) — still a relevance hit
    expect(scoreSkillRelevance(qp, { installed: ['data-source'] })).toBe(1);
    expect(scoreSkillRelevance(seo, { installed: ['postgres'] })).toBe(0);
  });

  it('a query token hitting a job tag/family weighs more than a prose-only hit', () => {
    // 'postgres' is a job tag → +1 ; 'database' is a job tag → +1
    expect(scoreSkillRelevance(qp, { query: 'postgres database' })).toBe(2);
    // 'parameterized' appears only in query-postgres's description → +0.5 (prose-only)
    expect(scoreSkillRelevance(qp, { query: 'parameterized' })).toBe(0.5);
    // a tag hit (seo) must out-score a prose-only hit
    expect(scoreSkillRelevance(seo, { query: 'seo' })).toBeGreaterThan(
      scoreSkillRelevance(seo, { query: 'titles' }),
    );
  });

  it('is case-insensitive and deduplicates repeated query tokens', () => {
    expect(scoreSkillRelevance(qp, { query: 'POSTGRES postgres Postgres' })).toBe(1);
  });
});

describe('rankSkillsBySignal — blended usage/relevance over the curated seed (R4, governance)', () => {
  it('NO regression: no context + no usage store ⇒ EXACTLY the curated order', () => {
    expect(rankSkillsBySignal(listSkills())).toEqual(listSkills());
    expect(rankSkillsBySignal(listSkills(), {})).toEqual(listSkills());
    expect(rankSkillsBySignal(listSkills(), { context: {} })).toEqual(listSkills());
  });

  it('(a) RELEVANCE query ⇒ relevant skills rank higher than the curated leaders', () => {
    // seo-audit is `optional` (curated LAST tier). 'marketing' is its UNIQUE job tag (no other row
    // has it), so a marketing query must lift it to the front, past the curated `default` leaders.
    const ranked = rankSkillsBySignal(listSkills(), {
      context: { query: 'help me with marketing' },
    });
    expect(ranked[0]!.name).toBe('seo-audit');
    expect(ranked.findIndex((s) => s.name === 'seo-audit')).toBeLessThan(
      ranked.findIndex((s) => s.name === 'query-postgres'),
    );
  });

  it('(b) injected USAGE store ⇒ frequently-used skills rank higher', () => {
    // i18n-content is `optional` (curated last); a high usage count must lift it above same/lower tiers.
    const ranked = rankSkillsBySignal(listSkills(), { usage: { 'i18n-content': 100 } });
    expect(ranked[0]!.name).toBe('i18n-content');
    // a function store is equivalent
    const viaFn = rankSkillsBySignal(listSkills(), {
      usage: (n) => (n === 'i18n-content' ? 100 : 0),
    });
    expect(viaFn.map((s) => s.name)).toEqual(ranked.map((s) => s.name));
  });

  it('(c) ties broken DETERMINISTICALLY by the curated order (relevance/usage equal)', () => {
    // No signal at all → pure curated seed: the two `default` Postgres rows lead, name-tiebroken.
    const ranked = rankSkillsBySignal(listSkills());
    expect(ranked.slice(0, 2).map((s) => s.name)).toEqual(['query-postgres', 'understand-schema']);
    // Equal usage across all rows is a no-op → still the curated order.
    const flat = rankSkillsBySignal(listSkills(), { usage: () => 5 });
    expect(flat).toEqual(listSkills());
  });

  it('relevance DOMINATES usage: a more-relevant low-usage row beats a less-relevant high-usage row', () => {
    // query a Postgres skill, but pump usage on an unrelated one.
    const ranked = rankSkillsBySignal(listSkills(), {
      context: { query: 'postgres' },
      usage: { 'seo-audit': 9999 },
    });
    expect(ranked[0]!.name).toBe('query-postgres'); // relevance wins over the usage spike
  });

  it('usage breaks ties ONLY among rows of equal relevance', () => {
    // query 'postgres' matches BOTH query-postgres and understand-schema (each +1 relevance, equal);
    // usage then decides the order between them.
    const ranked = rankSkillsBySignal(listSkills(), {
      context: { query: 'postgres' },
      usage: { 'understand-schema': 50 },
    });
    expect(ranked.slice(0, 2).map((s) => s.name)).toEqual([
      'understand-schema',
      'query-postgres',
    ]);
  });

  it('the curated SEED is swappable via `scores` (R4 seam) without touching the catalog', () => {
    const inverted = { default: 1, recommended: 2, optional: 3 };
    const ranked = rankSkillsBySignal(listSkills(), { scores: inverted });
    expect(ranked[0]!.rankTier).toBe('optional'); // seed inverted, no signal → optional leads
  });

  it('is a pure function: returns a NEW array, never mutates input, stable across runs', () => {
    const input = listSkills();
    const copy = [...input];
    const out = rankSkillsBySignal(input, { context: { query: 'seo' }, usage: { 'i18n-content': 3 } });
    expect(out).not.toBe(input);
    expect(input).toEqual(copy); // unchanged
    // deterministic: same inputs → identical output order
    const again = rankSkillsBySignal(input, {
      context: { query: 'seo' },
      usage: { 'i18n-content': 3 },
    });
    expect(again.map((s) => s.name)).toEqual(out.map((s) => s.name));
  });

  it('ignoreRelevance / ignoreUsage cleanly disable each leg', () => {
    // ignore relevance → usage + seed only
    const noRel = rankSkillsBySignal(listSkills(), {
      context: { query: 'marketing' },
      ignoreRelevance: true,
    });
    expect(noRel).toEqual(listSkills()); // query ignored, no usage → curated order
    // ignore usage → relevance + seed only
    const noUse = rankSkillsBySignal(listSkills(), {
      usage: { 'i18n-content': 100 },
      ignoreUsage: true,
    });
    expect(noUse).toEqual(listSkills()); // usage ignored, no relevance → curated order
  });
});

describe('recommendSkills({ signal }) — the blend wired through the suggestion entry point', () => {
  it('omitting signal is unchanged (the editorial order, no regression)', () => {
    expect(recommendSkills({})).toEqual(listSkills());
    expect(recommendSkills({ jobs: ['postgres'] })).toEqual(recommendSkills(['postgres']));
  });

  it('signal.context.jobs defaults to the call jobs (so `0 add postgres` feeds relevance)', () => {
    // filter to data-source, then blend; usage tilts understand-schema above query-postgres.
    const rec = recommendSkills({
      jobs: ['postgres'],
      signal: { usage: { 'understand-schema': 10 } },
    });
    expect(rec.map((s) => s.name)).toEqual(['understand-schema', 'query-postgres']);
  });

  it('a free-text query in the signal surfaces the relevant skill first (over the whole catalog)', () => {
    const rec = recommendSkills({ signal: { context: { query: 'seo audit for my blog' } } });
    expect(rec[0]!.name).toBe('seo-audit');
  });

  it('signal takes precedence over byRelevance and still honors limit', () => {
    const rec = recommendSkills({
      signal: { usage: { 'i18n-content': 100 } },
      byRelevance: true,
      limit: 1,
    });
    expect(rec.map((s) => s.name)).toEqual(['i18n-content']);
  });
});
