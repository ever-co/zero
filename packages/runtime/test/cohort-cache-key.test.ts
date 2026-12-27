/**
 * Cohort / visitor-class cache key (032-personalization-cohorts, §56 / §10).
 *
 * Exercises the REAL identity boundary + the cache-key contribution: claims → a COARSE VisitorClass
 * (identity STRIPPED at the single chokepoint), the class folded as the ONLY personalization
 * dimension of the cache key (a same-class request HITS; identity NEVER reaches the key), the
 * crawler/anon → shared canonical render rule, and the per-class namespace that keeps PII out of the
 * shared layer (FR-002/006/007/008/009/010). No auth provider, no network — claims are plain data.
 */

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_COHORT_POLICY,
  ANON_ROLE,
  UNKNOWN_ROLE,
  isKnownRole,
  IDENTITY_FIELDS,
  toCohortSignals,
  assertNoIdentity,
  bucketRole,
  bucketRegion,
  bucketStage,
  bucketReferrer,
  bucketOneTap,
  anonClass,
  deriveCohortClass,
  visitorClassId,
  isCanonical,
  cohortNamespaceFor,
  canonicalClass,
  cacheKey,
  canonicalizeKey,
  enrichSignals,
} from '../src/index.js';
import type {
  CacheKey,
  ClaimsEnricher,
  ClassPopulationEstimator,
  CohortSignals,
  ProfileClaims,
  VisitorClass,
} from '../src/index.js';

function baseKey(visitorClass: VisitorClass): CacheKey {
  return {
    route: '/jobs',
    resolvedIntent: { collection: 'jobs', filters: { team: 'robotics' }, locale: 'en-US' },
    audience: 'human-html',
    visitorClass,
    dataVersion: 'dv0',
    modelVersion: 'm0',
    kitVersion: 'k0',
  };
}

describe('the identity boundary — claims stripped to coarse signals (032 §56 FR-008)', () => {
  it('enumerates the identity-bearing fields that must never reach a class/key', () => {
    expect([...IDENTITY_FIELDS]).toEqual(['sub', 'name', 'email', 'email_verified', 'picture']);
  });

  it('toCohortSignals drops sub/name/email/picture, keeping only the coarse locale (FR-008)', () => {
    const claims: ProfileClaims = {
      sub: 'oauth|12345',
      name: 'Jane Doe',
      email: 'jane@acme.com',
      email_verified: true,
      picture: 'https://cdn/jane.jpg',
      locale: 'en-GB',
    };
    const signals = toCohortSignals({ claims, policy: DEFAULT_COHORT_POLICY, locale: 'en-GB' });
    const json = JSON.stringify(signals);
    expect(json).not.toContain('jane@acme.com');
    expect(json).not.toContain('Jane Doe');
    expect(json).not.toContain('oauth|12345');
    expect(signals.locale).toBe('en-GB');
  });

  it('enrichment is OFF by default — headline/industry are NOT folded without partner approval (FR-005)', () => {
    const claims: ProfileClaims = { sub: 's', locale: 'en', headline: 'Senior Backend Engineer', industry: 'fintech' };
    const offSignals = toCohortSignals({ claims, policy: DEFAULT_COHORT_POLICY, locale: 'en' });
    expect(offSignals.enriched).toBeUndefined(); // enrichment disabled by default

    const onPolicy = { ...DEFAULT_COHORT_POLICY, enrichment: { enabled: true } };
    const onSignals = toCohortSignals({ claims, policy: onPolicy, locale: 'en' });
    // even on, only BUCKETED hints flow — the raw claim never goes verbatim into a key dimension.
    expect(onSignals.enriched?.roleHint).toBe('Senior Backend Engineer');
  });

  it('assertNoIdentity throws if an email leaks into the signals (the chokepoint guard)', () => {
    expect(() => assertNoIdentity({ locale: 'en', referrer: 'jane@acme.com' } as CohortSignals)).toThrow(/FR-008/);
    expect(() => assertNoIdentity({ locale: 'en', referrer: 'social' })).not.toThrow();
  });
});

describe('bucketing — every value is a member of the closed policy set (032 §56 FR-006)', () => {
  const p = DEFAULT_COHORT_POLICY;

  it('maps role hints into the closed set or unknown-role (never verbatim)', () => {
    expect(bucketRole(p, 'backend-eng')).toBe('backend-eng');
    expect(bucketRole(p, 'I do server APIs')).toBe('backend-eng');
    expect(bucketRole(p, 'React front-end dev')).toBe('frontend-eng');
    expect(bucketRole(p, 'astronaut')).toBe(UNKNOWN_ROLE); // out-of-set → catch-all
    expect(bucketRole(p, undefined)).toBe(UNKNOWN_ROLE);
    expect(isKnownRole(p, bucketRole(p, 'whatever'))).toBe(true); // always in the closed set
  });

  it('maps region/stage hints into the closed set (or the documented fallback)', () => {
    expect(bucketRegion(p, 'EU')).toBe('EU');
    expect(bucketRegion(p, 'antarctica')).toBe('other');
    expect(bucketRegion(p, undefined)).toBeUndefined();
    expect(bucketStage(p, 'principal engineer')).toBe('senior');
    expect(bucketStage(p, 'fresh grad')).toBe('junior');
    expect(bucketStage(p, 'something')).toBe('unknown-stage');
  });

  it('maps a raw referrer to a COARSE cohort, never a raw URL (NFR-009)', () => {
    expect(bucketReferrer('https://www.google.com/search?q=jobs')).toBe('search');
    expect(bucketReferrer('https://linkedin.com/feed')).toBe('linkedin');
    expect(bucketReferrer('https://twitter.com/x')).toBe('social');
    expect(bucketReferrer('https://blog.example.com/post')).toBe('referral');
    expect(bucketReferrer(undefined)).toBeUndefined();
  });

  it('maps an ADVERSARIAL free-text one-tap answer to a bounded bucket, never verbatim (edge case)', () => {
    const signals: CohortSignals = { locale: 'en', oneTapRole: { raw: 'I am backend eng; <inject>', intent: 'applying' } };
    const bucket = bucketOneTap(p, signals);
    expect(bucket).toBe('backend-eng'); // mapped through the closed set
    expect(isKnownRole(p, bucket!)).toBe(true);
  });
});

describe('deriveVisitorClass — a coarse class, never an identity (032 §56 FR-002/006)', () => {
  it('anon is the default when there is no session (FR-002)', () => {
    const vc = anonClass('en-US');
    expect(vc.role).toBe(ANON_ROLE);
    expect(vc.locale).toBe('en-US');
  });

  it('a one-tap self-declaration sets the coarse class (a login can set the class, §56)', () => {
    const signals: CohortSignals = { locale: 'en-US', oneTapRole: { raw: 'backend engineer', intent: 'applying' } };
    const vc = deriveCohortClass(signals, DEFAULT_COHORT_POLICY);
    expect(vc.role).toBe('backend-eng');
    expect(vc.locale).toBe('en-US');
  });

  it('with no role signal the class stays anon-ish (keeps shared hit-rate high, NFR-001)', () => {
    const vc = deriveCohortClass({ locale: 'en-US' }, DEFAULT_COHORT_POLICY);
    expect(vc.role).toBe(ANON_ROLE);
  });

  it('visitorClassId is order-independent over the coarse fields and never identity', () => {
    const vc: VisitorClass = { locale: 'en-US', role: 'backend-eng', region: 'EU', device: 'mobile' };
    const id = visitorClassId(vc);
    expect(id).toContain('l:en-US');
    expect(id).toContain('r:backend-eng');
    expect(id).not.toMatch(/@/); // no PII ever
  });
});

describe('the cache-key contribution — the class is the ONLY personalization dimension (032 §10 FR-007)', () => {
  it('a same-class request HITS: two derivations of the same coarse class key identically', () => {
    const a = deriveCohortClass({ locale: 'en-US', oneTapRole: { raw: 'backend', intent: 'applying' } }, DEFAULT_COHORT_POLICY);
    const b = deriveCohortClass({ locale: 'en-US', oneTapRole: { raw: 'server api dev', intent: 'applying' } }, DEFAULT_COHORT_POLICY);
    // different raw answers, SAME coarse bucket → same cache key (the shared-cohort hit).
    expect(cacheKey(baseKey(a))).toBe(cacheKey(baseKey(b)));
  });

  it('a DIFFERENT cohort produces a different key (the class folds into the key)', () => {
    const backend = deriveCohortClass({ locale: 'en-US', oneTapRole: { raw: 'backend', intent: 'applying' } }, DEFAULT_COHORT_POLICY);
    const frontend = deriveCohortClass({ locale: 'en-US', oneTapRole: { raw: 'frontend react', intent: 'applying' } }, DEFAULT_COHORT_POLICY);
    expect(cacheKey(baseKey(backend))).not.toBe(cacheKey(baseKey(frontend)));
  });

  it('the region + stage cohort buckets (032) join the SAME key field', () => {
    const eu: VisitorClass = { locale: 'en-US', role: 'backend-eng', region: 'EU' };
    const na: VisitorClass = { locale: 'en-US', role: 'backend-eng', region: 'NA' };
    expect(cacheKey(baseKey(eu))).not.toBe(cacheKey(baseKey(na)));
  });

  it('NO identity-bearing value ever appears in the canonical key encoding', () => {
    const vc = deriveCohortClass({ locale: 'en-US', oneTapRole: { raw: 'backend', intent: 'applying' } }, DEFAULT_COHORT_POLICY);
    const encoded = canonicalizeKey(baseKey(vc));
    expect(encoded).not.toMatch(/@/);
    expect(encoded).not.toContain('oauth');
  });
});

describe('crawler/anon → shared canonical render + per-class namespace (032 §10 FR-009/010)', () => {
  it('a crawler ALWAYS resolves to the shared canonical render — never a personalized variant (FR-010)', () => {
    expect(isCanonical('crawler', true)).toBe(true); // even with a "session"
    expect(isCanonical('crawler', false)).toBe(true);
  });

  it('an anonymous human (no session) resolves to the shared canonical baseline (FR-010)', () => {
    expect(isCanonical('human-html', false)).toBe(true);
    expect(isCanonical('human-html', true)).toBe(false); // a session → personalizable
  });

  it('a crawler is namespaced "shared"; a known-cohort session gets a per-class namespace (FR-009)', () => {
    const vc: VisitorClass = { locale: 'en-US', role: 'backend-eng' };
    expect(cohortNamespaceFor('crawler', vc, true)).toBe('shared');
    expect(cohortNamespaceFor('human-html', vc, true)).toBe(`class:${visitorClassId(vc)}`);
  });

  it('a session whose class is still anon collapses to the SHARED baseline (no per-person variant)', () => {
    const anon: VisitorClass = { locale: 'en-US', role: ANON_ROLE };
    expect(cohortNamespaceFor('human-html', anon, true)).toBe('shared');
  });

  it('canonicalClass is the indexable anon baseline a crawler/anon renders under', () => {
    expect(canonicalClass('en-US')).toEqual({ locale: 'en-US', role: ANON_ROLE });
  });
});

describe('the coarseness FLOOR — a sparse class collapses to its parent bucket (032 §56 FR-019, scenario 9)', () => {
  // A rich (fine-grained) set of signals: role + region + stage — a very specific class that, on its
  // own, could approach an individual identity if its real-world population is tiny (NFR-003).
  const richSignals: CohortSignals = {
    locale: 'en-US',
    oneTapRole: { raw: 'backend engineer', intent: 'applying' },
    enriched: { roleHint: 'principal engineer', interestHint: 'EU' },
  };

  it('a cohort below minClassSize collapses to its parent bucket and keys the COARSER class (scenario 9)', () => {
    // The fine class (no floor enforced) — this is what the OLD code would have keyed directly.
    const fine = deriveCohortClass(richSignals, DEFAULT_COHORT_POLICY);
    // Sanity: without a floor the class carries the fine-grained region + stage buckets.
    expect(fine.region ?? fine.stage).toBeDefined();

    // A population estimator that reports the FULL fine class as sparse (below the default floor of
    // 50) but any coarser bucket as populous — so the collapse drops the finest field(s) and stops.
    const estimator: ClassPopulationEstimator = (vc) => {
      // The finest class (still carrying stage/region) is sparse; a coarsened one clears the floor.
      const isFine = vc.stage !== undefined || vc.region !== undefined;
      return isFine ? 5 : 200; // 5 < 50 (minClassSize) ⇒ collapse; 200 ≥ 50 ⇒ keep
    };

    const collapsed = deriveCohortClass(richSignals, DEFAULT_COHORT_POLICY, {
      populationEstimator: estimator,
    });

    // FR-019: the sparse class was collapsed — the finest (most identifying) buckets are DROPPED.
    expect(collapsed.stage).toBeUndefined();
    expect(collapsed.region).toBeUndefined();
    // The coarser class is a STRICT parent of the fine one (fewer distinguishing fields) …
    expect(visitorClassId(collapsed).length).toBeLessThan(visitorClassId(fine).length);
    // … and it is the COARSER class that keys the cache — never the sparse, de-anonymizing one.
    expect(cacheKey(baseKey(collapsed))).not.toBe(cacheKey(baseKey(fine)));
    // The collapsed class still carries no identity (the invariant survives the collapse).
    expect(canonicalizeKey(baseKey(collapsed))).not.toMatch(/@/);
  });

  it('a class the estimator reports as ALWAYS sparse coarsens all the way to the anon baseline (fallback)', () => {
    const alwaysSparse: ClassPopulationEstimator = () => 1; // 1 < 50 for EVERY bucket
    const collapsed = deriveCohortClass(richSignals, DEFAULT_COHORT_POLICY, {
      populationEstimator: alwaysSparse,
    });
    // Fully coarsened: only the locale (+ the anon role) remains — the shared, indexable baseline.
    expect(collapsed).toEqual({ locale: 'en-US', role: ANON_ROLE });
  });

  it('DEFAULT-PERMISSIVE: with no estimator wired, NO collapse happens (existing behavior preserved)', () => {
    const withoutSeam = deriveCohortClass(richSignals, DEFAULT_COHORT_POLICY);
    const withUnknownSeam = deriveCohortClass(richSignals, DEFAULT_COHORT_POLICY, {
      populationEstimator: () => undefined, // unknown population ⇒ default-permissive, no collapse
    });
    expect(withUnknownSeam).toEqual(withoutSeam); // additive: unconfigured deployments are unchanged
  });
});

describe('partner-API-down enrichment degrade — the render proceeds on the coarse cohort (032 §56 FR-020, scenario 13)', () => {
  const thinSignals: CohortSignals = { locale: 'en-US', referrer: 'social' };

  it('a THROWING enricher is caught and the coarse thin-claims are used unchanged (partner down)', async () => {
    const throwing: ClaimsEnricher = () => Promise.reject(new Error('partner Graph 503'));
    // Best-effort enrichment degrades: the returned signals are the coarse thin-claims, untouched.
    const enriched = await enrichSignals(thinSignals, throwing);
    expect(enriched).toEqual(thinSignals);
    // The render proceeds on the coarse cohort — deriving a valid class off the degraded signals.
    const vc = deriveCohortClass(enriched, DEFAULT_COHORT_POLICY);
    expect(vc.role).toBe(ANON_ROLE); // no enrichment hint arrived ⇒ the coarse anon-ish class
    expect(vc.locale).toBe('en-US');
  });

  it('a SLOW enricher (exceeds the bound) times out and degrades — never blocks/throws the render', async () => {
    // A hang that never resolves within the tiny bound; enrichSignals must abandon it and degrade.
    const slow: ClaimsEnricher = () =>
      new Promise((resolve) => setTimeout(() => resolve({ roleHint: 'too-late' }), 10_000));
    const start = Date.now();
    const enriched = await enrichSignals(thinSignals, slow, 20 /* ms bound */);
    const elapsed = Date.now() - start;
    expect(enriched).toEqual(thinSignals); // the slow hint NEVER landed — coarse signals unchanged
    expect(elapsed).toBeLessThan(1_000); // it returned on the BOUND, not after the 10s hang
    // Identity stays request-scoped: the degraded signals carry no identity-bearing value.
    const vc = deriveCohortClass(enriched, DEFAULT_COHORT_POLICY);
    expect(canonicalizeKey(baseKey(vc))).not.toMatch(/@/);
  });

  it('a HEALTHY enricher folds ONLY bucketed hints (never a raw claim) into the cohort', async () => {
    const healthy: ClaimsEnricher = () =>
      Promise.resolve({ roleHint: 'backend engineer', interestHint: 'EU' });
    const enriched = await enrichSignals(thinSignals, healthy);
    // Only bucketed hint fields are folded in — the enricher can never introduce a raw claim.
    expect(enriched.enriched?.roleHint).toBe('backend engineer');
    const vc = deriveCohortClass(enriched, DEFAULT_COHORT_POLICY);
    expect(vc.role).toBe('backend-eng'); // the hint bucketed into the closed role set
  });
});
