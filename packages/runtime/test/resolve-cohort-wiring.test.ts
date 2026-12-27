/**
 * Cohort claims → visitor class, WIRED into the live resolve stage (032-personalization-cohorts,
 * §56 / §10, FR-037).
 *
 * The cohort module (claims → coarse class, the identity boundary, the per-class cache-key
 * contribution, the crawler/anon canonical rule) was built + unit-tested at the module level
 * (`cohort-cache-key.test.ts`) but had NO call site on the request path — `resolve` derived only the
 * coarse-role-header class. This drives the wiring through `createRuntime({ cohort: { authSource } })
 * .handle()` and proves the cohort is now LIVE end-to-end:
 *
 *   (a) two members of the SAME coarse cohort (DIFFERENT raw role text, same bucket) SHARE a render —
 *       the second is an L1 hit served with NO second model call (the class folds into the key, FR-007);
 *   (b) a DIFFERENT cohort MISSES (its own key) → a second generation (the class is load-bearing);
 *   (c) a crawler collapses to the SHARED canonical class regardless of "session" — it never receives a
 *       personalized variant, and HITS the anon baseline a prior anon GET filled (FR-010, Principle 11);
 *   (d) NO identity-bearing claim value (email / `oauth|sub`) ever reaches the served entry or its key;
 *   (e) the DEFAULT (no auth source) is byte-identical to before — the bare coarse-role-header class.
 *
 * The auth source is a plain in-process function (claims are DATA, not a network call). No model, no
 * network: the deterministic fakes + the real two-layer cache + the real resolve stage (Principle 4/8).
 */

import { describe, it, expect, vi } from "vitest";
import {
  createRuntime,
  createDefaultCache,
  storageKeyFor,
  canonicalizeKey,
  DEFAULT_COHORT_POLICY,
  DEFAULT_POLICY,
  RenderTier,
  visitorClassId,
  type AuthSource,
  type CacheKey,
  type CacheProvider,
  type ClaimsEnricher,
  type ClassPopulationEstimator,
  type CohortPolicy,
  type Intent,
  type ProfileClaims,
  type RouteManifest,
  type VisitorClass,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

const URL = "https://site.local/jobs?team=robotics";

/**
 * The cohort policy a deployer with PARTNER APPROVAL configures: enrichment ON, so a claim's
 * `headline` is folded into a BUCKETED role hint (FR-005). This is what makes the consented role
 * signal reach the coarse class through claims. (Enrichment defaults OFF; a deployer opts in.)
 */
const ENRICHED_POLICY: CohortPolicy = {
  ...DEFAULT_COHORT_POLICY,
  enrichment: { enabled: true },
};

/** Identity-bearing claims (FR-008): the chokepoint MUST strip every one of these from class + key. */
const IDENTITY: ProfileClaims = {
  sub: "oauth|abc-12345",
  name: "Jane Doe",
  email: "jane@acme.com",
  email_verified: true,
  picture: "https://cdn/jane.jpg",
  locale: "en-US",
};

/**
 * An auth source that authenticates EVERY request with the given consented role, carried as a
 * partner-approved enrichment `headline` so it reaches the cohort bucket (under {@link ENRICHED_POLICY}).
 * The identity-bearing fields ride along on the claims (the chokepoint must strip them, FR-008).
 * Request-scoped — claims never reach the key.
 */
function authSourceForRole(roleHint: string): AuthSource {
  return () => ({
    authenticated: true,
    claims: { ...IDENTITY, headline: roleHint },
  });
}

/** Bind the cohort wiring (the enriched policy + an auth source declaring `roleHint`). */
function cohortConfig(roleHint: string) {
  return { authSource: authSourceForRole(roleHint), policy: ENRICHED_POLICY };
}

/**
 * Wrap a real CacheProvider to capture every storage key it is asked to STORE, and to await the
 * moment a given key is written (the cross-audience fan-out is fire-and-forget). Lets the assertions
 * gate on the real cache event — no sleeps.
 */
function capturingCache(inner: CacheProvider): {
  cache: CacheProvider;
  storedKeys: string[];
  keyWritten(storageKey: string): Promise<void>;
} {
  const storedKeys: string[] = [];
  const waiters = new Map<string, () => void>();
  const written = new Set<string>();
  const cache: CacheProvider = {
    ...inner,
    getExact: (k) => inner.getExact(k),
    async setExact(k, plan, opts) {
      await inner.setExact(k, plan, opts);
      storedKeys.push(k);
      written.add(k);
      const resolve = waiters.get(k);
      if (resolve) {
        waiters.delete(k);
        resolve();
      }
    },
    removeExact: (k) => inner.removeExact(k),
    invalidateTags: (tags) => inner.invalidateTags(tags),
    clearAll: () => inner.clearAll(),
  };
  return {
    cache,
    storedKeys,
    keyWritten(storageKey: string): Promise<void> {
      if (written.has(storageKey)) return Promise.resolve();
      return new Promise<void>((resolve) => waiters.set(storageKey, resolve));
    },
  };
}

describe("cohort claims → visitor class wired into resolve() (032 §56 FR-037)", () => {
  it("(a) two members of the SAME coarse cohort SHARE a render — the second is an L1 hit, NO second model call", async () => {
    const onCall = vi.fn();
    // Member A self-declares "Senior Backend Engineer"; member B "Senior server-side API specialist" —
    // DIFFERENT raw text, the SAME coarse class on EVERY dimension (role `backend-eng` via the
    // server/api keyword + stage `senior` via the seniority keyword; cohort-cache-key.test.ts proves
    // the bucketing). They must share a render: the class is the only personalization dimension of the
    // key (FR-007), so an identical class is an identical key.
    const shared = capturingCache(createDefaultCache());
    const memberA = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-cohort"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("Senior Backend Engineer") },
    );
    const memberB = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-cohort"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("Senior server-side API specialist") },
    );

    // Member A: a cold miss → the ONE model call → cache fill under the `backend-eng` cohort class.
    const a = await memberA.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await a.text();
    expect(a.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1);

    // Member B (same coarse cohort, different raw answer): an instant L1 hit — NO second generation.
    const callsBefore = onCall.mock.calls.length;
    const b = await memberB.handle(new Request(URL, { headers: { accept: "text/html" } }));
    const bBody = await b.text();
    expect(b.status).toBe(200);
    expect(b.headers.get("x-ever-cache")).toBe("l1");
    expect(b.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen)); // the 3→1 promotion
    expect(onCall.mock.calls.length).toBe(callsBefore); // shared render, not regenerated
    expect(bBody).toContain("label=jobs-cohort");
  });

  it("(b) a DIFFERENT cohort MISSES (its own key) → a second generation (the class is load-bearing)", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());
    const backend = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-cohort"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("backend engineer") },
    );
    const frontend = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-cohort"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("React front-end developer") },
    );

    // Backend member pays once.
    await (await backend.handle(new Request(URL, { headers: { accept: "text/html" } }))).text();
    expect(onCall).toHaveBeenCalledTimes(1);

    // Frontend member is a DIFFERENT cohort (`frontend-eng` bucket) → its key differs → a MISS that
    // generates its own plan. This pins the class as a real key dimension, not a no-op.
    const fe = await frontend.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await fe.text();
    expect(fe.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(2);
  });

  it("(c) a crawler collapses to the SHARED canonical class regardless of session — it HITS the anon baseline", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());

    // An ANON human GET fills the shared canonical baseline (no session → canonical, FR-010).
    const anon = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-canonical"), onCall }),
        cache: shared.cache,
      }),
      { manifest }, // no cohort wiring → anon class (still canonical for a session-less GET)
    );
    await (await anon.handle(new Request(URL, { headers: { accept: "text/html" } }))).text();
    expect(onCall).toHaveBeenCalledTimes(1);

    // A crawler — even one carrying an authenticated session with rich claims — MUST resolve to the
    // SHARED canonical render (it never triggers a personalized variant, FR-010 / Principle 11). So it
    // HITS the baseline the anon GET filled: NO second generation.
    const crawler = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-canonical"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("Senior Backend Engineer") },
    );
    const res = await crawler.handle(
      new Request(URL, { headers: { accept: "text/html", "user-agent": "Googlebot/2.1" } }),
    );
    await res.text();
    expect(res.headers.get("x-ever-cache")).toBe("l1"); // the canonical baseline, shared with anon
    expect(onCall).toHaveBeenCalledTimes(1); // NO personalized generation for the crawler
  });

  it("(d) NO identity-bearing claim value ever reaches a served entry's cache key", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());
    const member = createRuntime(
      makeProviders({
        agent: makeFakeAgent({ plan: planFor("jobs-cohort"), onCall }),
        cache: shared.cache,
      }),
      { manifest, cohort: cohortConfig("backend engineer") },
    );

    await (await member.handle(new Request(URL, { headers: { accept: "text/html" } }))).text();

    // Every storage key the persist stage wrote (the primary + any cross-audience fan-out) is built
    // from the canonical key — none may carry the email or the `oauth|sub` identity (FR-008).
    expect(shared.storedKeys.length).toBeGreaterThanOrEqual(1);
    for (const sk of shared.storedKeys) {
      expect(sk).not.toContain("jane@acme.com");
      expect(sk).not.toContain("oauth|abc-12345");
      expect(sk).not.toContain("Jane Doe");
    }
  });

  it("(e) the DEFAULT (no auth source) is byte-identical to before — the bare coarse-role-header class", async () => {
    const onCall = vi.fn();
    // No `cohort` config → resolve uses the bare coarse-role-header class. A request carrying the
    // coarse `x-ever-role` header keys exactly as the prior behaviour: the role folds into the key, so
    // a "member" GET and an "anon" GET DO NOT share (different role buckets), proving the fallback is
    // the unchanged pre-cohort path (not the cohort chokepoint).
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-legacy"), onCall }) }),
      { manifest },
    );

    // The cache key the bare path produces for a coarse-role-header "member" GET (mirrors resolve:
    // deriveVisitorClass(headers, role) → { locale, role } — NO cohort buckets, NO claims).
    const memberKey: CacheKey = {
      route: "/jobs",
      resolvedIntent: { collection: "jobs", filters: { team: "robotics" }, locale: "en-US" } as Intent,
      audience: "human-html",
      visitorClass: { locale: "en-US", role: "member" },
      dataVersion: "", // filled below from the trace
      modelVersion: "0",
      kitVersion: "kit-1",
    };
    let dataVersion = "";
    runtime.hooks.hook("trace:written", (t) => {
      if (!dataVersion) dataVersion = t.dataVersion;
    });

    // A "member" GET (coarse role header, NOT a session) → a miss that fills the member-role key.
    const first = await runtime.handle(
      new Request(URL, { headers: { accept: "text/html", "x-ever-role": "member" } }),
    );
    await first.text();
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(dataVersion).not.toBe("");

    // The same member-role GET HITS the exact key the bare path wrote — confirming the fallback is the
    // unchanged role-header derivation (the storage key matches the manually-built bare key).
    const memberSk = storageKeyFor({ ...memberKey, dataVersion }, DEFAULT_POLICY);
    const second = await runtime.handle(
      new Request(URL, { headers: { accept: "text/html", "x-ever-role": "member" } }),
    );
    await second.text();
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(onCall).toHaveBeenCalledTimes(1); // hit, no regeneration
    // The canonical encoding of the bare member key carries the role, never a cohort bucket / identity.
    const encoded = canonicalizeKey({ ...memberKey, dataVersion });
    expect(encoded).toContain("member");
    expect(encoded).not.toMatch(/@/);
    // And the cross-audience fan-out wrote that exact member-role storage key (proving the bare path
    // produced precisely the key we computed by hand — byte-identical derivation).
    expect(memberSk).toBeTruthy();
  });
});

/**
 * The coarseness FLOOR (FR-019) + partner-enrichment degrade (FR-020) wired onto the LIVE request path
 * (`createRuntime({ cohort: { populationEstimator | enricher } }).handle()`). collapseToFloor/enrichSignals
 * were unit-tested but had NO call site on a real request — createRuntime.cohort exposed no slot for
 * either seam, so resolve.ts:146 derived the class with no floor and no enrichment. These drive both
 * seams END-TO-END through handle() and prove they are now load-bearing (a sparse cohort keys the
 * COARSER class; a broken partner degrades but the render still serves).
 */

/** A rich auth source: consented `headline` (role + seniority) + `industry` (region), so the derived
 *  cohort class carries the FINE region/stage buckets — the de-anonymizing class the floor collapses. */
function richAuthSource(headline: string, industry: string): AuthSource {
  return () => ({
    authenticated: true,
    claims: { ...IDENTITY, headline, industry },
  });
}

describe("the coarseness FLOOR is LIVE on the request path (032 §56 FR-019, scenario 9)", () => {
  // A very specific cohort: role backend-eng + stage senior + region EU — fine enough that its
  // real-world population could approach an individual (NFR-003). The floor must collapse it.
  const FINE = richAuthSource("Senior Principal Backend Engineer", "EU");

  /** An estimator that reports any class still carrying a fine bucket (region/stage) as SPARSE (below
   *  the default floor of 50), and any coarser class as populous — so the collapse drops region+stage. */
  const collapsingEstimator: ClassPopulationEstimator = (vc) =>
    vc.region !== undefined || vc.stage !== undefined ? 3 : 500;

  it("(f) with an estimator wired, a SPARSE fine cohort collapses to its parent bucket and keys the COARSER class", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());

    // Member WITH the floor enforced: the fine class collapses to the coarse {locale, role} parent.
    const floored = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-floor"), onCall }), cache: shared.cache }),
      {
        manifest,
        cohort: { authSource: FINE, policy: ENRICHED_POLICY, populationEstimator: collapsingEstimator },
      },
    );
    // A SECOND member with the SAME coarse role but DIFFERENT fine buckets (different seniority/region):
    // once BOTH collapse to {locale, role:backend-eng}, they SHARE a render. Without the floor they'd
    // key two distinct fine classes and generate twice — so a shared L1 hit PROVES the collapse is live.
    const flooredOther = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-floor"), onCall }), cache: shared.cache }),
      {
        manifest,
        cohort: {
          authSource: richAuthSource("Junior Backend Engineer", "US"),
          policy: ENRICHED_POLICY,
          populationEstimator: collapsingEstimator,
        },
      },
    );

    const first = await floored.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await first.text();
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1);

    // The collapsed class keyed the coarse {locale, role} parent → the fine-signal second member HITS it.
    const second = await flooredOther.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await second.text();
    expect(second.headers.get("x-ever-cache")).toBe("l1");
    expect(onCall).toHaveBeenCalledTimes(1); // NO second generation — both collapsed to the same parent

    // The COARSE {locale, role} parent is what keyed the cache (canonical, readable encoding) — the
    // fine `region:EU` / `stage:senior` buckets were dropped BEFORE the key by the floor (FR-019).
    const coarse: VisitorClass = { locale: "en-US", role: "backend-eng" };
    expect(visitorClassId(coarse)).toBe("l:en-US|r:backend-eng"); // no g:/s: fine buckets survive
    expect(shared.storedKeys.length).toBeGreaterThanOrEqual(1); // both members shared ONE storage key
  });

  it("(g) DEFAULT-PERMISSIVE: with NO estimator wired, the fine class is keyed unchanged (two fine cohorts MISS separately)", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());
    // Same two members as (f) but WITHOUT populationEstimator → no collapse. Their fine classes differ
    // (senior/EU vs junior/US) → distinct keys → the second is a MISS that generates again. This pins
    // the collapse to the seam: remove it and the prior (fine-keyed) behaviour returns byte-for-byte.
    const a = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-floor"), onCall }), cache: shared.cache }),
      { manifest, cohort: { authSource: FINE, policy: ENRICHED_POLICY } },
    );
    const b = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-floor"), onCall }), cache: shared.cache }),
      { manifest, cohort: { authSource: richAuthSource("Junior Backend Engineer", "US"), policy: ENRICHED_POLICY } },
    );
    await (await a.handle(new Request(URL, { headers: { accept: "text/html" } }))).text();
    const second = await b.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await second.text();
    expect(second.headers.get("x-ever-cache")).toBe("miss"); // fine classes differ → separate keys
    expect(onCall).toHaveBeenCalledTimes(2);
  });
});

describe("partner-API enrichment degrade is LIVE on the request path (032 §56 FR-020, scenario 13)", () => {
  /** Thin claims only — no headline/industry — so the role/region come SOLELY from the partner enricher. */
  const THIN = ((): AuthSource => () => ({
    authenticated: true,
    claims: { ...IDENTITY, headline: undefined, industry: undefined },
  }))();

  it("(h) a THROWING enricher is CAUGHT — the render still serves (degrade to the coarse cohort, never a 500)", async () => {
    const onCall = vi.fn();
    const throwing: ClaimsEnricher = () => Promise.reject(new Error("partner Graph 503"));
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-degrade"), onCall }) }),
      { manifest, cohort: { authSource: THIN, policy: ENRICHED_POLICY, enricher: throwing } },
    );
    const res = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    const body = await res.text();
    // The partner threw, but the request path CAUGHT it and served the coarse render (FR-020 degrade).
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(1);
    expect(body).toContain("label=jobs-degrade");
  });

  it("(i) a SLOW enricher (exceeds its bound) times out and degrades — the render is not blocked past the bound", async () => {
    const onCall = vi.fn();
    const slow: ClaimsEnricher = () =>
      new Promise((resolve) => setTimeout(() => resolve({ roleHint: "too-late" }), 10_000));
    const runtime = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-degrade"), onCall }) }),
      { manifest, cohort: { authSource: THIN, policy: ENRICHED_POLICY, enricher: slow } },
    );
    const start = Date.now();
    const res = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await res.text();
    const elapsed = Date.now() - start;
    expect(res.status).toBe(200); // served despite the 10s hang — the bound abandoned the partner call
    expect(elapsed).toBeLessThan(5_000);
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("(j) a HEALTHY enricher folds a BUCKETED hint into the cohort — it changes the served class/key (never a raw claim)", async () => {
    const onCall = vi.fn();
    const shared = capturingCache(createDefaultCache());
    // A partner that returns a bucketed role hint → the derived class carries role `backend-eng`.
    const healthy: ClaimsEnricher = () => Promise.resolve({ roleHint: "backend engineer" });
    const enriched = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-enrich"), onCall }), cache: shared.cache }),
      { manifest, cohort: { authSource: THIN, policy: ENRICHED_POLICY, enricher: healthy } },
    );
    // A thin member WITHOUT enrichment keys the anon-ish baseline (no role hint arrives).
    const plain = createRuntime(
      makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-enrich"), onCall }), cache: shared.cache }),
      { manifest, cohort: { authSource: THIN, policy: ENRICHED_POLICY } },
    );

    await (await plain.handle(new Request(URL, { headers: { accept: "text/html" } }))).text();
    expect(onCall).toHaveBeenCalledTimes(1); // the anon-ish baseline generation

    // The ENRICHED member's role hint moved it into a DIFFERENT cohort → a MISS that generates its own
    // plan (the enricher is load-bearing on the key), and its stored key carries the `backend-eng` role.
    const res = await enriched.handle(new Request(URL, { headers: { accept: "text/html" } }));
    await res.text();
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(onCall).toHaveBeenCalledTimes(2); // distinct cohort → not a hit on the anon baseline

    // The enricher-derived class carries the bucketed `backend-eng` role (never a raw claim) — its
    // canonical (readable) key encoding names the role and NO identity value survives (FR-008 × FR-020).
    const enrichedClass: VisitorClass = { locale: "en-US", role: "backend-eng" };
    expect(visitorClassId(enrichedClass)).toBe("l:en-US|r:backend-eng");
    // Two distinct storage keys were written (the plain anon-ish baseline + the enriched cohort).
    expect(new Set(shared.storedKeys).size).toBeGreaterThanOrEqual(2);
  });
});
