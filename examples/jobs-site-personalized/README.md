# examples/jobs-site-personalized — the login-personalized jobs site

The secondary, gated variant of the headline jobs-site example (§56, FR-024). It layers **coarse
visitor-class personalization** over the **same** `jobs/` data as `examples/jobs-site/` — a signed-in
visitor's `/jobs` is reordered/skinned by cohort and cached per `(route, visitorClass)`, while
**identity never enters a shared cache key** and the canonical shared render is **never displaced**.

> This directory is an Ever Zero **data repo**: facts, never code (Constitution Principle 1, FR-020). It is
> only `ever.yml` plus the framework-owned `.ever/` guidance — no `package.json`, no `src/`, no
> application code. It does not even fork the jobs: `data.collections.jobs` points at
> `../jobs-site/jobs`, so the facts live once.

## What this variant adds over `examples/jobs-site/`

Diff its `ever.yml` against the core example's and the delta is small and entirely declarative:

- **One new provider token**: `auth: auth:oauth` — an `AuthProvider`, selected **by token** like
  every other provider (FR-022); no vendor is hard-wired.
- **A `personalization:` block** (§56): `enabled: true`, `cacheBy: [route, visitorClass]`, and a
  visitor-class policy derived from **coarse** claims only (`locale`, `referrerCohort`, optional
  one-tap `role`) into named cohorts (e.g. `eu-senior-backend`, `us-design`, `remote-generalist`,
  `anon`) — a cohort, **not** a per-person page, and never raw PII.
- **Shared data, shared canonical render**: same `site:` voice, same `seed: 1` +
  `structuredData: JobPosting`, so crawlers and anonymous visitors always get the canonical,
  crawlable render (FR-019, NFR-007). A personalized render lives in its per-`(route, visitorClass)`
  namespace and never displaces it.

The load-bearing invariant (Appendix F): **identity-bearing claims (`email` | `name` | `sub`) stay
request-scoped and MUST NEVER enter a shared cache key.** A similar visitor reuses the same cached
render; a person never gets a personally keyed shared entry.

## How it is consumed

There is nothing to run in this folder — it is configuration + guidance, exercised by the sibling
harness `examples/jobs-site.test/` (npm name `@ever-zero/example-jobs-site`). The personalization
behaviors this variant documents are pinned in `test/personalization.test.ts` there (cohort cache
reuse, identity-free cache keys, canonical render never displaced), driven over the same `jobs/`
data:

```bash
pnpm --filter @ever-zero/example-jobs-site test    # includes test/personalization.test.ts
```

## What to look at

- `ever.yml` — the entire variant: the `auth:oauth` token, the `personalization:` block, and the
  `data.collections.jobs: ../jobs-site/jobs` reuse of the core example's facts.
- `.ever/instructions.md` — committed, reviewable grounding/voice prose plus the personalization
  rules in plain language (coarse cohorts only; identity never in a shared key; canonical render
  never displaced).
- `../jobs-site/README.md` — the core example this one extends; read it first.

## What's real vs mocked

Everything here is real committed data — there is no code to mock. The acceptance tests that
exercise these behaviors live in `examples/jobs-site.test/`, which models the runtime/cache seams
deterministically (no model, no network, no live auth vendor); see that package's README.

## License

[Apache-2.0](../../LICENSE)
