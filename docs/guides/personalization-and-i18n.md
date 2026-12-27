---
title: Personalization & i18n
sidebar_position: 12
description: How to enable per-visitor personalization and internationalization in Ever Zero using visitor classes, cohort bucketing, and locale-keyed cache entries.
---

# Personalization & i18n

Because a Zero response is generated per request, *who* is asking and *in what context* is
just more input — not a separate codebase, a duplicated page tree, or a build-time variant
matrix. The same data set, kit, and agent handle every visitor; the differences between
responses are driven by a **visitor class** carried in the cache key (§10, §56).

## How visitor classes work

A visitor class is a coarse, privacy-preserving **bucket** — not an individual identity.
It is a combination of dimensions such as locale, role, device class, and referrer cohort.
The runtime hashes `{route, intent, audience, visitor class, data/model/kit versions}` to
form the cache key (§10), so visitors who share the same class share the same cached render.

The class is set from four sources, in priority order:

| Source | Available by default | Richer fields require |
|---|---|---|
| `locale` (from `Accept-Language` / URL prefix) | Yes | — |
| Referrer cohort | Yes | — |
| One-tap role question | Yes (optional, deployer-controlled) | — |
| OAuth profile claims (`name`, `locale`, `email`, `picture`) | After auth | Partner approval for richer scopes |

After a visitor authenticates via an OAuth provider (LinkedIn, Facebook, etc.), Zero maps
the available profile claims to a coarse cohort. Because free OIDC/Graph scopes are
deliberately thin, richer fields (headline, company, etc.) are only available if the
deployer has partner API approval. When those richer fields are absent, Zero derives
role/interest from `locale` + referrer + the optional one-tap role question.

The identity itself stays **request-scoped**; only the coarse class touches the cache key
(Appendix F). This is cohort-level personalization — not per-individual targeting.

## Cohort size floor and graceful degradation

Two runtime decisions keep personalization safe and cache-efficient:

:::warning Cohort-size floor
A configurable minimum cohort size *N* governs every class. Below the floor, the class
**collapses to its parent** — for example, a thin `EU · senior · backend` cohort falls
back to `EU · backend`, then to `EU`. This avoids de-anonymizing small cohorts and keeps
the cache hit-rate high by producing fewer, fuller buckets.
:::

:::note Graceful degradation
On partner-API or enrichment failure, Zero **never blocks the render**. It degrades to
the coarse `locale + referrer (+ optional one-tap role)` cohort and renders from there.
Identity always stays request-scoped regardless of which path is taken.
:::

## Enabling personalization in `ever.yml`

Declare visitor classes (cohorts) in `ever.yml`. Zero maps incoming signals to the nearest
declared class at request time.

:::caution Provisional schema
The `personalization:` key and its sub-keys are **not yet finalised** and are **not schema-validated**
by `0 validate` — the CLI validator (`EVER_YML_SCHEMA`) has no `personalization` key yet, so the block
only survives because unknown top-level keys are permitted. Treat the shape below as illustrative and
provisional (mirroring the caution in [configuration](./configuration.md)); check the
[ever.yml Field Reference](../reference/ever-yml.md) before relying on it.
:::

```yaml
# ever.yml
personalization:
  cohorts:
    roles: [backend, frontend, devops]   # optional; populated via OAuth claims or one-tap question
    regions: [eu, us, apac]              # bucketed from locale / Accept-Language
  coarseness:
    minClassSize: 50          # collapse to parent cohort if fewer than 50 visitors share the class
    fallback: anon            # catch-all when no cohort matches
  enrichment:
    enabled: false            # set true to use OAuth profile claims when available
```

:::tip
Keep the number of declared classes small. More classes mean more cache partitions and
more first-request renders for the long tail. Start with locale + one coarse role dimension
and add more only when analytics show meaningful content differences across groups.
:::

## i18n: one data set, many languages

Localization is a **locale in the intent**. Zero renders the same data set into multiple
languages; each `(route, locale)` pair gets its own cache entry. There is no duplicated
page tree, no separate content branch per language.

Locale is resolved in this order:

1. URL prefix (e.g. `/fr/about`) — highest priority; set by the deployer's route config.
2. `Accept-Language` request header.
3. OAuth `locale` claim (if the visitor is authenticated).
4. `default_locale` declared in `ever.yml`.

```yaml
# ever.yml
site:
  name: acme
  locales: [en, fr, de, ja]    # first entry is the default locale; each gets its own cache partition
```

Locale-keyed content is expressed as locale-keyed front-matter or YAML fields within the
data repo's `content/` collections — the same mechanism used for every other structured
fact. The agent selects the right locale during grounding (§13) — no separate build per
language.

## Cache-key impact

Every personalization and i18n dimension you activate adds a partition to the cache. The
table below summarizes the key segments and their cost:

| Dimension added to cache key | Extra cache partitions | First-render cost |
|---|---|---|
| None (single locale, no personalization) | 1 | One Tier-3 render, then cached |
| `n` supported locales | `n` | One per locale, then cached |
| `n` locales × `k` visitor classes | `n × k` | One per combination |
| Individual identity (not supported) | ∞ | — (not allowed; see §56) |

:::info Personalization without combinatorial explosion
A page-tree framework personalizes by building and caching a variant per audience at build
time, which explodes combinatorially. Zero generates the variant on first request and
caches by visitor class, so the long tail costs a first-request render — not a build-time
matrix. Because the variant is keyed by cohort, similar visitors share one cached render:
the second `EU · senior · backend` visitor is a cache hit, not a new build.
:::

## Privacy by construction

- **Classes are buckets, not people.** The cache key never contains a user identifier.
- **Identity is request-scoped.** Any identity-bearing data used during grounding is
  scoped to that single request and never enters a shared cache entry or another tenant's
  context (Appendix F).
- **Zero does not scrape or assume profiles.** Personalization is based on OAuth claims the
  provider actually returns under consented scopes, plus referrer and locale signals — not
  on harvested profile data (§57).

## Capability reference (Table 28, §54)

| You want… | How Zero handles it | Layers |
|---|---|---|
| Localized site | `locale` in the intent; one data set, many renders; cached per `(route, locale)` | core (§7); §56 |
| Personalized landing / recommendations | visitor class in the intent + grounding | core (§7); §56 |
| Auth-gated / member content | auth provider + RBAC; per-visitor-class rendering | auth (§37); §56 |

## Learn more

- [Part XIV · What Ever Zero Can Do](../design/14-what-ever-zero-can-do.md) — §54 (capability table),
  §55 (request lifecycle), §56 (personalization, i18n & visitor classes in depth)
- [Personalization & cohorts concept](../concepts/personalization-and-cohorts.md) — the
  conceptual model: what a visitor class is, how cohort collapse works, privacy guarantees
