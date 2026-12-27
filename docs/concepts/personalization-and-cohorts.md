---
title: Personalization & Cohorts
sidebar_position: 10
---

# Personalization & Cohorts

Ever Zero personalizes by **coarse cohort, never by individual**. A visitor's signals are reduced — at a single chokepoint — to a `VisitorClass` drawn from a finite, declared set of buckets, and **that class is the only personalization dimension of the cache key**. No identity claim (`email`, `name`, `sub`) ever enters a shared cache key or a shared render. Anonymous and crawler traffic always get the same shared **canonical** render, keeping cache hit-rates high (Constitution [Principle 4](./the-constitution.md)) and crawlability intact (Constitution [Principle 11](./the-constitution.md)).

This lives on the runtime side of the personalization seam in `@ever-zero/runtime` (`packages/runtime/src/personalization/`).

## The cohort policy

What buckets exist is **declarative data**, Agent-editable, validated against a schema — never an `ever.config.ts` ([Principle 1](./the-constitution.md)). The default policy (`cohort-policy.ts`, `DEFAULT_COHORT_POLICY`) is a small finite set:

| Dimension | Default buckets |
|-----------|-----------------|
| `roles` | `backend-eng`, `frontend-eng`, `designer`, `pm`, `unknown-role` |
| `regions` | `EU`, `NA`, `APAC`, `other` |
| `stages` | `junior`, `mid`, `senior`, `unknown-stage` |

The bucket sets are **finite and closed**: derivation emits *only* values that are members of these sets. A coarseness floor (`minClassSize`) collapses a too-small class to its parent bucket, and **enrichment defaults to OFF** — third-party profile enrichment is enabled only with explicit partner approval. A deployer overrides this in [`ever.yml`](../guides/configuration.md), and the runtime validates the override.

## Deriving a VisitorClass — the single chokepoint

`deriveVisitorClass(signals, policy)` (`derive-class.ts`) is the one place a class is produced, and it enforces every invariant:

1. **Identity is asserted absent.** `assertNoIdentity(signals)` runs first — the `IDENTITY_FIELDS` (`email` / `name` / `sub` …) must already be stripped (`claims.ts`). This is the chokepoint guard.
2. **Every emitted field is a declared bucket.** Role, region, stage, device, and referrer cohort each pass through a `bucket*` function that maps a raw signal to a *member of the closed policy set* — anything unrecognized maps to the catch-all (`unknown-role`, `other`, …).
3. **Role precedence is consented-first.** The role is the **one-tap self-declaration** (a consented answer) if present, else an enrichment hint, else `anon` (`ANON_ROLE`). With no role signal at all the class stays anon-ish, keeping the shared cache hit-rate high.
4. **The result is a coarse class, never an identity.** `visitorClassId(vc)` builds a stable, order-independent id over the coarse fields only.

Region and stage are only ever set from enrichment hints — a thin free-tier session (which carries neither) simply omits them.

## Canonical vs personalized renders

`anon-canonical.ts` routes traffic so PII never reaches a shared key or value:

- **Anonymous and crawler traffic** resolve to the **canonical class** and share one render (`isCanonical`, `canonicalClass`). This is what keeps [stable, crawlable URLs](./the-constitution.md) cache-friendly.
- **Personalized renders** are **namespaced per class** (`namespaceFor`) so a `backend-eng` render and a `pm` render never collide — and, because the namespace is derived from the *class* alone, never from identity.

## The cache-key contribution

The `VisitorClass` is folded into the cache key as the **only** personalization dimension (see [Render Tiers → the two-layer cache](./render-tiers.md#the-two-layer-cache)). Concretely, personalized renders are cached per `(route, visitorClass)` — a coarse cohort. Because the key is the *class* and not the person:

- the cache stays small and shareable (one entry per cohort, not per user);
- **no identity claim ever enters a shared cache key**, so personalization cannot leak PII through the cache.

## Visitor class signals and login

**A login can set the class.** When a visitor authenticates via an OAuth provider (e.g. LinkedIn or Facebook), Zero maps the available profile claims to a coarse cohort. Free OIDC/Graph scopes are deliberately thin (`name`, `locale`, `email`, `picture`); richer fields such as headline or company require partner approval. The runtime therefore derives role and interest from `locale` + referrer + an optional one-tap role question, and enriches from partner APIs only if the deployer has them enabled.

The identity itself stays **request-scoped**; only the coarse class touches the cache key (see §56 of the design (Part XIV · What Ever Zero Can Do)). This is cohort-level personalization — the disciplined default that avoids variant blow-up — not per-individual targeting.

:::note How signals map to the class
Signals enter through three ranked sources:

| Priority | Source | Example |
|----------|--------|---------|
| 1 (highest) | Consented one-tap self-declaration | "I'm a backend engineer" |
| 2 | OAuth enrichment hint (partner-approved) | profile `headline` → role bucket |
| 3 (fallback) | `locale` + referrer cohort | geo-IP region, UTM source |

If enrichment is unavailable or fails, Zero **degrades gracefully** to `locale + referrer (+ optional one-tap role)` and renders without blocking (§56).
:::

## Cohort-size floor and class collapse

A configurable minimum cohort size *N* (`minClassSize`) governs every class. When the expected population of a class falls below the floor, the class **collapses to its parent bucket**:

```
EU · senior · backend-eng   →  (too thin)
EU · backend-eng            →  (still thin)
EU                          →  canonical / regional bucket
```

This mechanism serves two goals:

- **Privacy**: small cohorts can be quasi-identifying even without explicit PII; collapse prevents de-anonymization.
- **Cache efficiency**: fewer, fuller buckets mean higher hit-rates across the two-layer cache.

:::warning Class collapse is not an error
Collapse is a designed safety valve, not a degradation. The render the visitor receives is simply the parent-class variant — still personalized at a coarser grain, still served from cache on subsequent hits.
:::

## Personalization without a combinatorial explosion

A page-tree framework personalizes by building and caching a variant per audience ahead of time, which explodes combinatorially with the number of cohorts. Zero generates the variant on demand and caches by *visitor class*, so the long tail costs a first-request render — not a build-time matrix. Because the variant is keyed by cohort, similar visitors share one cached render: the second `EU · senior · backend-eng` visitor is a cache hit, not a new build (§56).

| Approach | Variants at build time | Cost of adding a new cohort |
|----------|-----------------------|----------------------------|
| Page-tree (static per-audience) | `O(routes × cohorts)` | Re-build all routes for that cohort |
| Zero (generate-and-cache) | 0 (generated on demand) | First-request render per route; thereafter a cache hit |

## Localization (i18n)

Localization is a first-class dimension of the visitor class, not a separate page tree. A `locale` field in the intent is sufficient — one data set renders many languages, and the result is cached per `(route, locale)`. No duplicated content trees, no static locale-prefixed route explosion (§56).

```yaml
# ever.yml — declare supported locales; the runtime validates intent locales against this list
locales:
  - en
  - fr
  - de
  - ja
default_locale: en
```

:::tip Locale is just another cache-key dimension
Because locale is part of the visitor class, an `en · backend-eng` render and a `fr · backend-eng` render are two cache entries from one data set — not two separate content repos or build outputs.
:::

## Privacy by construction

The design's privacy guarantee (§56 of the design (Part XIV · What Ever Zero Can Do)) flows from three structural constraints:

1. **Classes are buckets, not people.** `visitorClassId` is a hash of coarse categorical fields only; it cannot be reversed to an individual.
2. **Identity is request-scoped.** Any identity-bearing data (tokens, claims, profile fields) is scoped to the in-flight request and is never written to a shared cache entry or exposed to another tenant's context.
3. **No PII in keys.** The two-layer cache (`L1` exact + `L2` semantic) is keyed on `(route, intent, audience, visitorClass, kitVersion, dataVersion, seed)` — none of which are identity fields.

## Related

- [Render Tiers & the Promotion Loop](./render-tiers.md) — how `(route, visitorClass)` keys the two-layer cache.
- [Configuration → personalization](../guides/configuration.md) — declaring the cohort policy in `ever.yml`.
- [The `jobs-site-personalized` example](../examples.md) — a pure-data repo that adds visitor-class personalization with no code.
- [Personalization & i18n guide](../guides/personalization-and-i18n.md) — step-by-step: declaring cohorts, setting locale, testing class collapse.

## Learn more

- [Part XIV · What Ever Zero Can Do — §56 Personalization, i18n & visitor classes](../design/14-what-ever-zero-can-do.md) — the design paper section covering visitor classes, login signal mapping, cohort-size floor, localization, and the combinatorial-explosion contrast.
