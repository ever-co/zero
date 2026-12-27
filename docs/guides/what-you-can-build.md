---
title: What You Can Build
sidebar_position: 4
description: "A catalog of site and app shapes Ever Zero supports — from content sites and directories to agent endpoints and personalized dashboards — and how the same framework serves them all."
---

# What You Can Build

Zero is not limited to brochure sites. Because the model renders from data against a typed kit, with skills and tools for live systems, the same framework spans static content, dynamic apps, and agent endpoints. What you build is a question of which data, kit, and extensions you bring — not a different framework.

## Capability catalog (§54)

The table below maps common site and app shapes to the Zero layers they use. The differences are data, kit, and extensions — never a fork of the framework.

| You want… | How Zero does it | Layers used |
| --- | --- | --- |
| Content site / blog / docs | Markdown in `content/`; Tier-0 prebake | core (§8); kit (§9.2) |
| Directory / catalogue | data rows → generated listings + detail pages; search | data source (§35) |
| Forms / contact / lead capture | kit form components; a tool posts to a service | kit; tools (§45) |
| Auth-gated / member content | auth provider + RBAC; per-visitor rendering | auth (§37); §56 |
| Personalized landing / recs | visitor class in the intent + grounding | core (§7); §56 |
| Dashboards / reports from a DB | query skill at render; cached tiers | data source (§35) |
| Commerce / pricing pages | product data + a checkout tool / extension | data; tools; ext |
| Localized (i18n) site | locale in the intent; one data set, many renders | core; §56 |
| Public API (REST / GraphQL) | add the protocol extension over your schema | interface (§36) |
| Agent endpoint (MCP) | `0 add mcp` — resources + tools from the schema | interface (§36) |

*Table 28 — A spread of what the same framework renders.*

:::note Honest boundaries (§6, §27)
Zero is for surfaces where a response is worth *generating* — dynamic, personalized, data-backed, or agent-facing. For a handful of truly static pages with no variation, a plain static file is simpler; Zero's Tier-0 simply becomes that.
:::

## The request lifecycle (§55)

One trace ties the tiers (§8), the cache (§10), grounding (§13), and the modular layers (Parts VII–VIII) together. A request for a route the model has not served before — the expensive case — flows like this:

1. **Arrive.** The interface layer (§36) normalizes the request — an HTTP GET, or an MCP `resources/read` — into a route + intent + audience (human / agent) + visitor class.
2. **Cache probe.** The runtime hashes `{route, intent, audience, visitor class, data/model/kit versions}` and checks the two-layer cache (§10): exact, then semantic. A hit returns at edge speed; most traffic stops here.
3. **Ground.** On a miss, the grounding provider (§34) fetches the relevant data — files from the Git data repo, rows from a `query` source (§35), retrieved passages — scoped to this request (no cross-tenant context, Appendix F).
4. **Tier & constrain.** The runtime picks the cheapest viable tier (§8): fill a distilled template (Tier-2) if one fits, else synthesize (Tier-3). Decoding is constrained to the kit schema (§9), so output is structurally valid by construction.
5. **Validate & heal.** Output is schema-checked and faithfulness-checked against the grounding; invalid output is repaired, or falls back to a safe template — never shipped raw.
6. **Cache & serve.** The validated plan is cached (becoming Tier-1 for identical intents) and served through the delivery layer (§37); the trace is recorded (§15.2), and the route becomes a candidate for promotion and prebake (§8, §8.1).

Every numbered step touches a swappable layer except the cache and tier logic, which *are* the core. The core orchestrates; the plugins supply.

## Personalization, i18n, and visitor classes (§56)

Because a response is generated per request, *who* and *in what context* is just more input — not a separate codebase. The cache key already carries a **visitor class** (§10): a coarse, privacy-preserving bucket (locale, role, device, referrer cohort) rather than an individual identity.

### How visitor classes work

**A login can set the class.** When a visitor authenticates via an OAuth provider (LinkedIn/Facebook), Zero maps the available profile claims to a coarse cohort. Because free OIDC/Graph scopes are deliberately thin (`name, locale, email, picture`; richer fields like headline/company need partner approval), it derives role/interest from `locale` + referrer + an optional one-tap role question, enriching from partner APIs only if the deployer has them. The identity stays request-scoped; only the coarse class touches the cache key (Appendix F).

This is cohort-level personalization — the disciplined default — not per-individual targeting.

**Cohort-size floor.** A configurable minimum cohort size *N* governs every class: below the floor, the class collapses to its parent (e.g. a thin `EU · senior · backend` cohort falls back to `EU · backend`, then `EU`). This avoids de-anonymizing small cohorts and keeps the cache hit-rate high.

**Graceful degradation.** On partner-API or enrichment failure, Zero never blocks the render: it degrades to the coarse `locale + referrer (+ optional one-tap role)` cohort and renders. Identity stays request-scoped regardless of which path is taken.

### Localization

Localization is a locale in the intent: one data set renders many languages, cached per `(route, locale)`. No duplicated page tree.

### Personalization range

Personalization ranges from coarse (a returning-visitor variant) to fine (a role-specific dashboard), bounded by the visitor class so the cache stays effective and the blast radius of a bad render stays small.

:::info Privacy by construction
Visitor classes are buckets, not people. Identity-bearing data is scoped to the request and never enters a shared cache key or another tenant's context (Appendix F).
:::

:::tip Personalization without combinatorial explosion
A page-tree framework personalizes by building and caching a variant per audience ahead of time, which explodes combinatorially. Zero generates the variant on demand and caches by *visitor class*, so the long tail costs a first-request render — not a build-time matrix. Because the variant is keyed by cohort, similar visitors share one cached render — the second `EU · senior · backend` visitor is a cache hit, not a new build.
:::

## Non-goals: what Zero is not (§57)

Saying what a framework is *not* is part of understanding it — and of being candid (§6):

- **Not a design-time code generator.** It does not emit a Next.js app you then own and edit (§6); it renders at request time and keeps the data, not the code.
- **Not a replacement for every static page.** Where nothing varies, a static file is simpler; Zero's Tier-0 degrades to exactly that and adds nothing beyond it.
- **Not a single-vendor stack.** It hard-codes no Git host, model, protocol, or cloud (Parts VII–VIII); "the Zero way" is the *interfaces*, not a vendor list.
- **Not a chatbot bolted onto a site.** The model *is* the renderer (§1); the console (§39) is how you author, not a widget you embed.
- **Not a license for un-grounded generation.** Every response is grounded, constrained, and validated (§9, §13); Zero is the opposite of "let the model say whatever."
- **Not a profile-harvesting tool.** Zero personalizes from a coarse, consented cohort and the OAuth claims a provider actually returns (§56) — it does not scrape or assume full LinkedIn/Facebook profiles.

## Learn more

- [Part XIV · What Ever Zero Can Do](../design/14-what-ever-zero-can-do.md) — full design deep-dive covering §54–§57, including the complete request lifecycle, personalization architecture, and non-goals.
