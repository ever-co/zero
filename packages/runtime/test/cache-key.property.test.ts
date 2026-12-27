/**
 * PROPERTY tests for the composite cache key (cache/key.ts).
 *
 * The cache key is a SECURITY + correctness surface: it is the only personalization dimension folded
 * into a shared cache (§10 Listing 3, §56 NFR-009, 032 FR-007/008). Two universally-true invariants
 * decide whether the cache is correct:
 *
 *   1. NO CROSS-COHORT COLLISION — two CacheKeys that differ in ANY cohort dimension (route,
 *      audience, locale, role, device, referrerCohort, region, stage, dataVersion, modelVersion,
 *      kitVersion, or any intent filter) MUST produce DIFFERENT keys. A collision = one cohort served
 *      another cohort's cached page (a privacy leak / wrong personalization).
 *
 *   2. NO SPURIOUS SPLIT — two CacheKeys that are EQUAL up to filter insertion order MUST produce the
 *      SAME key (the bi-modal invariant, FR-025). A spurious split = a cache miss for an identical
 *      cohort (lost hit-rate, and the human/agent paths diverging).
 *
 * fast-check asserts these over thousands of generated key pairs; a counterexample is a real bug.
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { cacheKey, canonicalizeKey, dataTag, routeTag, DATA_TAG_PREFIX, ROUTE_TAG_PREFIX } from "../src/cache/key.js";
import type { Audience, CacheKey } from "../src/types.js";

// ── Generators for each cohort dimension (the closed cohort vocab from types.ts) ────────────────
const audiences: Audience[] = ["human-html", "agent-md", "agent-json", "mcp", "crawler"];
const devices = ["mobile", "desktop", "tablet"] as const;

/** A small, distinguishable token alphabet so distinct cohorts stay distinct in the generator. */
const token = fc.string({ minLength: 1, maxLength: 8 });
const optToken = fc.option(token, { nil: undefined });

const arbIntent = fc.record({
  collection: fc.option(token, { nil: undefined }),
  filters: fc.option(fc.dictionary(token, token, { maxKeys: 4 }), { nil: undefined }),
  locale: token,
});

const arbVisitor = fc.record({
  locale: token,
  role: optToken,
  device: fc.option(fc.constantFrom(...devices), { nil: undefined }),
  referrerCohort: optToken,
  region: optToken,
  stage: optToken,
});

const arbKey: fc.Arbitrary<CacheKey> = fc.record({
  route: token,
  resolvedIntent: arbIntent,
  audience: fc.constantFrom(...audiences),
  visitorClass: arbVisitor,
  dataVersion: token,
  modelVersion: token,
  kitVersion: token,
}) as fc.Arbitrary<CacheKey>;

/** Deep-ish clone so mutating one key never bleeds into the other in a pair. */
function cloneKey(k: CacheKey): CacheKey {
  return {
    route: k.route,
    audience: k.audience,
    dataVersion: k.dataVersion,
    modelVersion: k.modelVersion,
    kitVersion: k.kitVersion,
    resolvedIntent: {
      collection: k.resolvedIntent.collection,
      locale: k.resolvedIntent.locale,
      filters: k.resolvedIntent.filters ? { ...k.resolvedIntent.filters } : k.resolvedIntent.filters,
    },
    visitorClass: { ...k.visitorClass },
  };
}

describe("cacheKey — property invariants", () => {
  it("is DETERMINISTIC: same key hashes identically every time", () => {
    fc.assert(
      fc.property(arbKey, (k) => {
        expect(cacheKey(cloneKey(k))).toBe(cacheKey(cloneKey(k)));
      }),
    );
  });

  it("digest is a lowercase hex string safe as a storage segment", () => {
    fc.assert(
      fc.property(arbKey, (k) => {
        const h = cacheKey(k);
        expect(h).toMatch(/^[0-9a-f]+$/);
        expect(h).toHaveLength(64); // sha256 default
      }),
    );
  });

  it("NO SPURIOUS SPLIT: filter insertion order is irrelevant (bi-modal, FR-025)", () => {
    fc.assert(
      fc.property(
        arbKey,
        // A non-empty set of filter entries to permute. The entries MUST carry UNIQUE keys: this
        // property is "same logical content, different INSERTION ORDER ⇒ identical key". Two entries
        // sharing a key are NOT the same logical content — last-write-wins makes the forward map
        // (`{k: v2}`) and the reversed map (`{k: v1}`) carry DIFFERENT values, so distinct keys are
        // the CORRECT outcome (the NO-COLLISION invariant), not a spurious split. Deduping by key keeps
        // the generator faithful to the invariant under test (a seed-dependent flake otherwise:
        // a whitespace-token counterexample `[["key"," "],["key","!"]]` was a generator artifact, not a
        // cache-key bug — the key correctly distinguished `{key:"!"}` from `{key:" "}`).
        fc.uniqueArray(fc.tuple(token, token), {
          minLength: 1,
          maxLength: 6,
          selector: ([k]) => k,
        }),
        (base, entries) => {
          const ordered: Record<string, string> = {};
          for (const [kk, vv] of entries) ordered[kk] = vv;
          // Reverse the same entries to force a different insertion order, same logical content.
          const reversed: Record<string, string> = {};
          for (const [kk, vv] of [...entries].reverse()) reversed[kk] = vv;

          const a = cloneKey(base);
          const b = cloneKey(base);
          a.resolvedIntent.filters = ordered;
          b.resolvedIntent.filters = reversed;
          // Same logical filter map, different insertion order ⇒ identical key.
          expect(cacheKey(a)).toBe(cacheKey(b));
          expect(canonicalizeKey(a)).toBe(canonicalizeKey(b));
        },
      ),
    );
  });

  it("undefined filter value and absent key stay DISTINGUISHABLE (no leak via coercion)", () => {
    fc.assert(
      fc.property(arbKey, token, (base, fkey) => {
        const withUndef = cloneKey(base);
        const without = cloneKey(base);
        withUndef.resolvedIntent.filters = { [fkey]: undefined as unknown as string };
        without.resolvedIntent.filters = {};
        // `{team: undefined}` coerces to "" but the KEY is still present ⇒ different from `{}`.
        expect(cacheKey(withUndef)).not.toBe(cacheKey(without));
      }),
    );
  });

  // ── NO CROSS-COHORT COLLISION: mutate ONE dimension; the key MUST change ──────────────────────
  type Mutator = { name: string; apply: (k: CacheKey) => void };
  const distinct = (cur: string | null | undefined) => `__delta__${String(cur)}__x`;

  const mutators: Mutator[] = [
    { name: "route", apply: (k) => (k.route = distinct(k.route)) },
    {
      name: "audience",
      apply: (k) => (k.audience = audiences[(audiences.indexOf(k.audience) + 1) % audiences.length]!),
    },
    { name: "dataVersion", apply: (k) => (k.dataVersion = distinct(k.dataVersion)) },
    { name: "modelVersion", apply: (k) => (k.modelVersion = distinct(k.modelVersion)) },
    { name: "kitVersion", apply: (k) => (k.kitVersion = distinct(k.kitVersion)) },
    { name: "intent.collection", apply: (k) => (k.resolvedIntent.collection = distinct(k.resolvedIntent.collection)) },
    { name: "intent.locale", apply: (k) => (k.resolvedIntent.locale = distinct(k.resolvedIntent.locale)) },
    {
      name: "intent.filter",
      apply: (k) => {
        k.resolvedIntent.filters = { ...(k.resolvedIntent.filters ?? {}), __probe__: "yes" };
      },
    },
    { name: "visitor.locale", apply: (k) => (k.visitorClass.locale = distinct(k.visitorClass.locale)) },
    { name: "visitor.role", apply: (k) => (k.visitorClass.role = distinct(k.visitorClass.role)) },
    {
      name: "visitor.device",
      apply: (k) => {
        const i = k.visitorClass.device ? devices.indexOf(k.visitorClass.device) : -1;
        k.visitorClass.device = devices[(i + 1) % devices.length]!;
      },
    },
    { name: "visitor.referrerCohort", apply: (k) => (k.visitorClass.referrerCohort = distinct(k.visitorClass.referrerCohort)) },
    { name: "visitor.region", apply: (k) => (k.visitorClass.region = distinct(k.visitorClass.region)) },
    { name: "visitor.stage", apply: (k) => (k.visitorClass.stage = distinct(k.visitorClass.stage)) },
  ];

  for (const m of mutators) {
    it(`NO COLLISION: changing ${m.name} changes the key`, () => {
      fc.assert(
        fc.property(arbKey, (base) => {
          const before = cloneKey(base);
          const after = cloneKey(base);
          m.apply(after);
          expect(cacheKey(after)).not.toBe(cacheKey(before));
        }),
      );
    });
  }

  it("INJECTIVITY over the whole key: two keys collide ⇒ they canonicalize identically", () => {
    // The hash is a function of canonicalizeKey; equal hashes for our token alphabet imply equal
    // canonical encodings (no observed sha256 collision). This ties the security invariant to the
    // encoding rather than to luck.
    fc.assert(
      fc.property(arbKey, arbKey, (a, b) => {
        if (cacheKey(a) === cacheKey(b)) {
          expect(canonicalizeKey(a)).toBe(canonicalizeKey(b));
        }
      }),
    );
  });

  it("algorithm choice itself is a cache-busting dimension (different digest)", () => {
    fc.assert(
      fc.property(arbKey, (k) => {
        const sha256 = cacheKey(k, "sha256");
        const sha512 = cacheKey(k, "sha512");
        expect(sha256).not.toBe(sha512);
        expect(sha512).toHaveLength(128);
      }),
    );
  });

  it("tags are stable, namespaced, and route/data tags never collide", () => {
    fc.assert(
      fc.property(token, token, (dv, route) => {
        expect(dataTag(dv)).toBe(`${DATA_TAG_PREFIX}${dv}`);
        expect(routeTag(route)).toBe(`${ROUTE_TAG_PREFIX}${route}`);
        // a data tag and a route tag never share a namespace prefix (distinct sweeps).
        expect(dataTag(dv).startsWith(ROUTE_TAG_PREFIX)).toBe(false);
        expect(routeTag(route).startsWith(DATA_TAG_PREFIX)).toBe(false);
      }),
    );
  });
});
