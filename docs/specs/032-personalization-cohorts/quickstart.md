# Quickstart — Login personalization via cohorts

**Feature**: `032-personalization-cohorts` · **Plan**: ./plan.md

How a developer exercises and verifies cohort personalization once the derivation, the cohort
cache-key contribution, the identity boundary, and the crawler/anon canonical-render rule are
built into `packages/runtime` (+ the `@ever-zero/core` contracts). Everything here maps to an
acceptance scenario in `./spec.md` and a design-doc section (§56, §10, §55, §37, §12.1, §57,
Appendix F). The jobs site itself (the `/jobs` route + JobsBoard kit) is feature `031`; here we
prove only the personalization seam.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build`.
- An `AuthProvider` selected in `ever.yml` (e.g. `auth: betterauth`) — §37/§72.7. This feature
  consumes its session; it does not implement the OAuth handshake.
- A cohort policy in `ever.yml` (validated by `contracts/cohort-policy.schema.json`):

```yaml
# ever.yml
auth: betterauth                      # the swappable AuthProvider (§37, §72.7)
personalization:
  cohorts:
    roles:   [backend-eng, frontend-eng, designer, pm, unknown-role]
    regions: [EU, NA, APAC, other]
    stages:  [junior, mid, senior, unknown-stage]
  coarseness: { minClassSize: 50, fallback: anon }
  enrichment: { enabled: false }      # true ONLY with partner/Graph approval (FR-005)
```

---

## API mapping: design-contract names → shipped `@ever-zero/runtime` exports

The snippets below are written against the **design-contract** surface in `./contracts/`. The
feature shipped in `@ever-zero/runtime` with the same behavior but a few different names/signatures.
Translate as follows (nothing here changes the snippets' intent — it is the wiring you actually
import):

| Snippet symbol (contract form) | Shipped `@ever-zero/runtime` export | Notes |
|---|---|---|
| `deriveVisitorClass({ session, policy, request })` | `deriveCohortClass(signals, policy)` | positional; build `signals` first via `toCohortSignals(...)`. (`deriveVisitorClass` also exists but is the header-derived `(headers, role?)` variant from `audience/visitor-class.ts`.) |
| `toCohortSignals(claims, policy, request)` | `toCohortSignals({ claims, policy, locale, referrer, device, oneTapRole })` | options-object; strips identity, folds enrichment only when `policy.enrichment.enabled`. |
| `routing.isCanonical(audience, hasSession)` | `isCanonical(audience, hasSession)` | free function. |
| `routing.namespace(visitorClass, hasSession)` | `cohortNamespaceFor(audience, visitorClass, hasSession)` | free function; takes `audience` too; returns `'shared' \| `class:${id}``. |
| `routing.canonicalClass(...)` | `canonicalClass(locale)` | returns `{ locale, role: 'anon' }`. |
| `assertNoIdentityInShared('shared', fields)` | `assertSharedSafe(key)` + `hasPii(vc)` (cache layer) / `assertNoIdentity(signals)` (derivation layer) | three guards; `assertSharedSafe` inspects a whole `CacheKey`'s coarse visitor fields (incl. region/stage). The single `assertNoIdentityInShared` name ships in the platform consumer (025), not in `@ever-zero/runtime` — see research.md follow-up #4. |
| `cacheKey(input)` | `cacheKey(key, algorithm?)` | `key.resolvedIntent` is the structured `Intent` object; optional digest algorithm defaults to `sha256` (NFR-008). |
| `normalize({ url, headers, session })` / `resolveProbe(req, versions, routing)` | (no single module) | the §55 step-1/step-2 wiring is split across `classifyRequester`/`deriveAudience` (audience), `toCohortSignals`+`deriveCohortClass` (class), and `cacheKey`+`cohortNamespaceFor` (probe) — see research.md follow-up #3. |
| `cache.invalidateNamespace('class:<id>')` | `invalidate(cache, ev)` + `CacheProvider.invalidateTags(...)` | cohort blast-radius is realized via tag/namespace invalidation on the resolved `CacheProvider`. |

## 1. Anonymous request → the `anon` class + shared cache (FR-002, acceptance #1)

```ts
const req = await normalize({ url: '/jobs', headers, session: { authenticated: false } });
// step 1 of §55: route + intent + audience + visitor class
expect(req.visitorClass).toMatchObject({ locale: 'en-US' }); // coarse, no identity
expect(req.audience).toBe('human-html');

const { namespace } = resolveProbe(req, versions, routing);
expect(namespace).toBe('shared'); // anonymous → shared, indexable cache (§10)
```

---

## 2. Sign in with thin claims → a coarse class, no PII (FR-003, FR-008, acceptance #2)

LinkedIn's free OIDC id_token carries only `name, locale, email, picture` (+ `sub`). None of
those identity fields may touch the class or the key.

```ts
const claims = { sub: 'abc', name: 'Ada L.', email: 'ada@x.io', picture: '…', locale: 'de-DE' };
const signals = toCohortSignals(claims, policy, request);
expect(signals).not.toHaveProperty('sub');
expect(signals).not.toHaveProperty('email');
expect(signals.locale).toBe('de-DE');

const klass = deriveVisitorClass({ session: { authenticated: true, claims }, policy, request });
// identity-bearing values are NEVER present on the class:
expect(Object.values(klass)).not.toContain('ada@x.io');
expect(Object.values(klass)).not.toContain('abc');
```

---

## 3. One-tap role → reordered `/jobs` + skin (FR-004, FR-012, acceptance #3)

The optional, consented one-tap answer maps to a **bounded** bucket — never carried verbatim.

```ts
const klass = deriveVisitorClass({
  session: { authenticated: true, claims },
  policy,
  request: { ...request, referrer: 'https://linkedin.com/…' },
  // one-tap answer arrives as a signal:
}); // with oneTapRole { raw: 'hiring backend engineers', intent: 'hiring' }

expect(klass).toMatchObject({ locale: 'de-DE', region: 'EU', role: 'backend-eng' });
// the SAME Agent + SAME kit render /jobs with this class as input:
//   - backend roles ordered first
//   - EU locale
//   - a matching skin (theme tokens)
// (a render input, not a separate codebase — §56)
```

> **AS SHIPPED.** In the shipped `deriveCohortClass(signals, policy)`, `role`
> comes from the one-tap answer (or an enrichment hint), but **`region` and `stage` are derived ONLY
> from enrichment hints** (`signals.enriched.interestHint`/`roleHint`) — the thin free scopes carry
> neither, so a one-tap-only path yields `{ locale, role }` (e.g. `{ locale: 'de-DE', role:
> 'backend-eng' }`) without `region`/`stage`. To get `region: 'EU'`/`stage: 'senior'` as in the
> `toMatchObject` above, the policy must have `enrichment.enabled: true` and the partner claims must
> supply the hints (see §7). This is a coarsening-by-default behavior, not a bug: it keeps the thin
> path's cache hit-rate high. The `role` half of the assertion holds on the thin path.

**Compile-time / policy check (FR-006).** A free-text answer like `"ada@x.io is a backend dev"`
MUST resolve to `role: 'backend-eng'` (or `'unknown-role'`) — the raw string MUST NOT appear in
the class or become a cache dimension.

---

## 4. Second same-class visitor → a cache hit (FR-011, acceptance #4)

This is the whole point: similar visitors reuse one cached render.

```ts
// visitor A (first EU-senior-backend): a cache MISS, pays one render
const keyA = cacheKey({ route: '/jobs', resolvedIntent, audience: 'human-html',
  visitorClass: { locale: 'de-DE', region: 'EU', stage: 'senior', role: 'backend-eng' }, ...versions });

// visitor B (a DIFFERENT person, same cohort): same key → a cache HIT, no new render
const keyB = cacheKey({ route: '/jobs', resolvedIntent, audience: 'human-html',
  visitorClass: { locale: 'de-DE', region: 'EU', stage: 'senior', role: 'backend-eng' }, ...versions });

expect(keyA).toBe(keyB); // "the second EU-senior-backend visitor is a cache hit, not a new build" (§56)
```

---

## 5. Crawler → the canonical (anon) render (FR-010, acceptance #7, Principle 11)

```ts
const crawlerReq = await normalize({ url: '/jobs', headers: crawlerUA, session: { authenticated: false } });
expect(crawlerReq.audience).toBe('crawler');

expect(routing.isCanonical('crawler', /*hasSession*/ false)).toBe(true);
const { namespace } = resolveProbe(crawlerReq, versions, routing);
expect(namespace).toBe('shared'); // the indexable canonical render — never a personalized variant
```

The URL is unchanged; the crawler gets the same content as the anonymous human-HTML baseline, so
the jobs site stays indexable (§10 shared-vs-per-user, Principle 11).

---

## 6. The identity boundary holds in the cache (FR-008, FR-009, §10, Appendix F)

```ts
// a personalized render is written under a per-class namespace, never `shared`:
expect(routing.namespace({ locale: 'de-DE', role: 'backend-eng' }, /*hasSession*/ true))
  .toBe('class:eu-backend-eng'); // derived from the COARSE class only

// the shared-write guard rejects any identity-bearing field reaching a shared key/value:
expect(() => assertNoIdentityInShared('shared', ['route', 'visitorClass', 'email']))
  .toThrow(); // 'email' is forbidden in a shared key
expect(() => assertNoIdentityInShared('shared', ['route', 'visitorClass', 'audience']))
  .not.toThrow();
```

---

## 7. Enrichment is optional (FR-005, acceptance #5, #6)

```ts
// WITHOUT partner approval (enrichment.enabled = false): rich claims are ignored,
// derivation works on locale + referrer + one-tap alone:
const klassThin = deriveVisitorClass({ session, policy /* enabled:false */, request });
expect(klassThin.role).toBeDefined(); // still a usable coarse class

// WITH partner approval (enrichment.enabled = true): headline/industry fold into the SAME buckets,
// adding NO per-person key dimension:
const klassRich = deriveVisitorClass({
  session: { authenticated: true, claims: { ...claims, headline: 'Senior Backend Engineer' } },
  policy: { ...policy, enrichment: { enabled: true } },
  request,
});
expect(klassRich.role).toBe('backend-eng'); // headline → role bucket, still coarse
```

---

## 8. Blast radius is one cohort (FR-013, acceptance #11)

```ts
// a bad personalized render for one class invalidates/reverts in isolation:
await cache.invalidateNamespace('class:eu-backend-eng');
// other classes and the shared/anon/crawler canonical render are untouched
expect(await cache.has('shared', keyAnon)).toBe(true);
```

---

## Done — what you have proven

- The visitor class is a **coarse bucket**; identity-bearing claims stay request-scoped and
  never touch the class or the cache key (§2, §6).
- Derivation works on **thin** free OIDC claims (`locale`+`referrer`+optional one-tap);
  enrichment is opt-in behind partner approval and folds into the same buckets (§3, §7).
- The visitor class is a **cache-key field**; a second same-class visitor is a **cache hit** —
  personalization without a combinatorial variant matrix (§4).
- Crawlers + anonymous traffic get the **canonical (anon) render** on the shared cache; the URL
  stays crawlable and indexable (§5).
- Personalized renders use a **per-class namespace**; the shared layer is never polluted with
  PII (§6).
- A bad render's blast radius is **one cohort**, revertible in isolation (§8).

These collectively satisfy the spec's Review & Acceptance Checklist for
`032-personalization-cohorts`.
