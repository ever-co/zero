---
title: Worked Extensions
sidebar_position: 4
description: "Three worked extensions from §74 plus the canonical Appendix J provider walkthrough, each at understanding level — enough to see the shape — illustrating every shape in the plugin SDK."
---

# Worked Extensions

This page walks three extensions from §74 end to end — from a sentence of intent to a working capability — plus the canonical Appendix J provider walkthrough. Together they cover every shape in the SDK (§73): a contribution, a Skill-wrapping contribution, a provider you write yourself, and a first-party provider with a two-tier capability model. The slogan throughout is from §72: **"need X? add the extension, and the Agent configures it."**

Before diving in, the two-shape rule that governs the whole catalog (§32):

- A **provider** answers *which one?* — exactly one implementation wins per token per environment, resolved through a `first/bail` hook (`ever.yml` selects it).
- A **contribution** answers *what else?* — many accumulate against an extension point; all run.

---

## §74.1 `0 add graphql` — a protocol contribution from one schema

GraphQL is a **contribution**, not a provider: it coexists with REST and MCP rather than replacing either. The plugin lowers the same Standard-Schema data definition (§36) to Pothos types and serves them with graphql-yoga — both Fetch-native, so they slot into the h3 server without friction.

### What the Agent does

```
~/acme $ 0
> expose a graphql endpoint for the same content
  ? add @ever-zero/proto-graphql? it CONTRIBUTES to /graphql alongside your REST + MCP (y) y
  + 0 add @ever-zero/proto-graphql
  + read manifest: contributes ever.protocol · needs nothing new
  + ever.yml: extensions += graphql
  + built 9 GraphQL types + resolvers from the data schema (Pothos)
  + /graphql live (yoga)  ·  /api (REST) + /mcp unchanged       preview updated
```

### The plugin

```ts
// @ever-zero/proto-graphql — the whole idea, as a contribution
import { definePlugin, ProtocolPoint } from '@ever-zero/plugin'
import SchemaBuilder from '@pothos/core'
import { createYoga } from 'graphql-yoga'

export default definePlugin({
  name: '@ever-zero/proto-graphql',
  register(reg) {
    reg.get(ProtocolPoint).add({
      path: '/graphql',
      build: (dataSchema) => {                       // dataSchema = the Standard-Schema (§36)
        const b = new SchemaBuilder({})
        for (const t of dataSchema.types) b.objectType(t.name, mapFields(t))  // schema -> Pothos
        return createYoga({ schema: b.toSchema() })  // Fetch handler -> h3 mounts it
      },
    })
  },
})
```

No resolver was written by hand, and REST + MCP did not move. One schema, three audiences — the bi-modal thesis (§3) made literal. tRPC is the same shape with no codegen at all (it rides TS types).

:::note Shape: contribution against `ProtocolPoint`
The plugin calls `register(reg)` and adds to `ProtocolPoint`. Because contributions accumulate, `/graphql`, `/api`, and `/mcp` all live together — removing one never touches the others. See the full protocol catalog in §72.5.
:::

---

## §74.2 An analytics plugin that wraps an Agent Skill

This extension shows the **facts → repo, code → cache** discipline (§45, §63) at its sharpest. Analytics is a *contribution* (PostHog and Sentry can run side by side). The plugin is a thin typed harness around a vendor `SKILL.md` — PostHog publishes an AI setup wizard, so Ever Zero inherits its maintenance instead of re-implementing it.

### What the Agent does

```
> add posthog analytics
  + 0 add @ever-zero/analytics-posthog  (bundles posthog's setup SKILL.md)
  + ever.yml: analytics += posthog ; secrets.posthog = env:POSTHOG_KEY   (FACTS, committed)
  + ran skill -> baked instrumentation into ever.output/  (CODE, cached — NOT committed)
  + contributes to ObservabilityPoint alongside any existing sinks      preview updated
```

### The plugin

```ts
// @ever-zero/analytics-posthog — a Skill-wrapping contribution
import { definePlugin, ObservabilityPoint } from '@ever-zero/plugin'
// `bakeSkill` is the plugin's OWN harness — the framework exports no skill-runner.
import { bakeSkill } from './skill-harness'

export default definePlugin({
  name: '@ever-zero/analytics-posthog',
  hooks: {
    // FACTS go to ever.yml (provider choice + env-var NAME); CODE is baked to the cache.
    build: async (ctx) => {
      const result = await bakeSkill('./skills/posthog-setup', { mode: ctx.outputMode })
      ctx.cache.write('analytics/posthog', result.code)   // outside the data repo (§45)
    },
  },
  register(reg) {
    reg.get(ObservabilityPoint).add({ name: 'posthog', emit: (e) => /* baked client */ })
  },
})
```

> `@ever-zero/plugin` exports no `runSkill`/`bakeSkill` helper — running the vendor `SKILL.md` is
> the plugin's own responsibility (the "typed contract that runs the Skill" above). `bakeSkill`
> here stands in for that harness; `ctx.cache.write` and `ctx.outputMode` are real.

### The split in full

| What | Where it lives | Why |
| --- | --- | --- |
| The **Skill** (`posthog-setup/SKILL.md`) | `.ever/skills/` in the data repo (§16b) | Fact — travels with the repo, portable across models |
| The **plugin** (`@ever-zero/analytics-posthog`) | npm package | Typed contract that runs the Skill |
| The **baked result** (instrumentation code) | `ever.output/` cache (§45) | Code — never committed to the data repo |
| The **selection fact** (`analytics: posthog`) | `ever.yml` | One line; reviewable diff |

Because nothing is committed, pinning a newer skill version simply re-bakes on the next build — the integration keeps itself current with zero code in your repo (§63).

:::tip Skills catalog entry for this plugin
`analytics-posthog` is listed in §72.7 as the **recommended** analytics default (`ObservabilityPoint`, contribution). `analytics-sentry` follows the same shape and can run alongside it.
:::

---

## §74.3 A custom DataSource — a provider you write yourself

The third extension closes the "need X" loop for the long tail: a system Ever Zero has never heard of. A DataSource is a *provider* (one wins per token), and it has the same one-file shape as the GitLab provider below — just a different interface. Here, an internal "Acme Shop" REST inventory, queried live at render and groundable by the Agent (§13, §35).

### The manifest

```json
// ever-plugin-acme-shop/package.json (excerpt)
{ "name": "ever-plugin-acme-shop",
  "ever": {
    "provides":      ["ever.datasource"],          // a DataSource token
    "contributes":   ["ever.protocol"],            // also adds a /shop API
    "needs":  { "net": ["api.acme-shop.com"], "secrets": ["ACME_SHOP_KEY"] },
    "configSchema":  "./ever.schema.json"          // Standard-Schema of its options
  } }
```

Because the manifest is data — a Standard-Schema `configSchema` plus declared `needs` — the Agent can **reason about a capability before installing it** (§31, §33). When you say "list our in-stock products on /shop from the Acme inventory", the Agent searches the registry, reads this manifest, sees it needs `ACME_SHOP_KEY`, confirms the secret is present, and only then runs `0 add ever-plugin-acme-shop`.

### The plugin

```ts
// ever-plugin-acme-shop — a custom DataSource PROVIDER
import { definePlugin, DataSourceRef } from '@ever-zero/plugin'

class AcmeShopSource implements DataSource {
  id = 'acme-shop'
  constructor(private key: string) {}              // from needs.secrets, by reference (§33)

  // live read at render time — feeds grounding + the render kit (§13, §58)
  async query(q: { sku?: string; category?: string }) {
    const r = await fetch(`https://api.acme-shop.com/v1/items?${new URLSearchParams(q)}`,
                          { headers: { authorization: `Bearer ${this.key}` } })
    return (await r.json()).items
  }
  // optional: pull a snapshot into the repo as files (the §24.3 import story)
  async import(into) { /* write items as content/products/SKU.md */ }
  async subscribe(onChange) { /* register webhook -> re-render affected pages */ }
}

export default definePlugin({
  name: 'ever-plugin-acme-shop',
  provides: [{ ref: DataSourceRef, impl: (ctx) => new AcmeShopSource(ctx.secret('ACME_SHOP_KEY')) }],
})
```

With the package published and its manifest in place, the end-user experience is one sentence. The Agent writes `source: acme-shop` into `ever.yml` and renders `/shop` from a live `query()` — humans get HTML, agents get the same items as MCP resources (§36). No core change, no build re-wire, one diff to the data repo.

:::note DataSource interface: three optional methods
`query` is called at render time. `import` pulls a snapshot into the repo as content files (§24.3). `subscribe` registers a webhook for re-syncing affected pages. All three are optional beyond `query`; implement only what the backing system supports.
:::

---

## Appendix J — A GitLab Git provider (complete worked provider)

This is the canonical end-to-end provider walkthrough from Appendix J. It shows the two capability tiers (§35), capability flagging, auth by reference, and the manifest the kernel and the model read before installation. Every new Git host needs exactly this shape — one file, no core changes.

### The manifest (Listing 21)

```json
// package.json (excerpt) - the manifest the kernel + model read
{
  "name": "@ever-zero/git-gitlab",
  "ever": {
    "provides": ["ever.git"],          // the GitProvider token (§31)
    "needs": { "net": ["gitlab.com"], "secrets": ["GITLAB_TOKEN"] }
  }
}
```

The model reads `provides` and `needs` to reason about the capability before installing it (§31, §33). Least-privilege grants flow straight from `needs`: the kernel hands the plugin exactly those hosts and secrets, nothing more.

### The provider (Listing 22)

```ts
import { definePlugin, GitProviderRef } from '@ever-zero/plugin'
import { Gitlab } from '@gitbeaker/rest'        // control-plane SDK
import gitClone from 'isomorphic-git'           // data-plane (pure JS)

class GitLabProvider implements GitProvider {
  id = 'gitlab'
  capabilities = new Set(['pr', 'webhooks', 'checks'])
  constructor(private auth: GitAuth) {}

  // --- data-plane (works on any remote, §35) ---
  clone(url, ref) { return gitClone({ url, ref, ...this.auth.https() }) }
  readTree(ref, path) { /* isomorphic-git walk */ }
  commit(files, msg)  { /* stage, commit, push */ }

  // --- control-plane (capability-flagged) ---
  async openPullRequest({ from, to, title }) {        // PR == MR on GitLab
    const api = new Gitlab({ token: this.auth.token() })
    return api.MergeRequests.create(this.project, from, to, title)
  }
  verifyWebhook(headers, body) {                       // HMAC signing token
    return hmacEqual(headers['x-gitlab-token'], this.auth.webhookSecret(), body)
  }
}

export default definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitProviderRef, impl: (ctx) => new GitLabProvider(ctx.auth) }],
})
```

A complete provider: data-plane via isomorphic-git, control-plane via Gitbeaker, capabilities flagged, auth by reference. Selected with `git: gitlab` in `ever.yml` (§46) — nothing else in the framework changes.

### The two capability tiers

| Tier | Interface | Backed by | Always available? |
| --- | --- | --- | --- |
| Data-plane | `clone`, `readTree`, `commit` | isomorphic-git (pure JS) | Yes — the universal floor (`git-generic`) |
| Control-plane | `openPullRequest`, `verifyWebhook`, `checks` | vendor REST SDK (Gitbeaker) | Only when `capabilities` declares support |

The kernel checks `capabilities` before calling any control-plane method, so a provider that omits `pr` simply never receives those calls — no runtime guard needed in the provider itself (§35).

:::info Contribution vs provider — the same `definePlugin` entry point
A contribution extension (a protocol, middleware, render kit) uses `register()` instead of `provides` — exactly as shown in §74.1 and §74.2 above. This one file is the entire surface area a new Git host needs; the pattern scales to any provider shape in the catalog (§72).
:::

---

## The authoring SDK at a glance

All three §74 extensions plus the Appendix J GitLab provider use the same three-shape API from `@ever-zero/plugin` (§73):

```ts
// the three shapes, side by side — all via definePlugin
import { definePlugin, GitProviderRef, ProtocolPoint } from '@ever-zero/plugin'

// (1) PROVIDER — one wins, chosen by ever.yml
export const gitlab = definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitProviderRef, impl: (ctx) => new GitLabProvider(ctx.auth) }],
})

// (2) CONTRIBUTION — accumulates against a point
export const graphql = definePlugin({
  name: '@ever-zero/proto-graphql',
  register(reg) { reg.get(ProtocolPoint).add({ path: '/graphql', build: makeYoga }) },
})

// (3) HOOKS — refine config, resolve, observe
export const tuned = definePlugin({
  name: 'ever-plugin-tuned',
  enforce: 'post',                              // order vs core (Vite-style)
  hooks: {
    config: (cfg) => ({ render: { budget: { tier3PerMin: 10 } } }),  // waterfall
    observe: (e) => metrics.emit(e),                                 // parallel
  },
})
```

Hook kinds are a contract: `config` is a waterfall; `repo:resolve` / `model:resolve` are `first/bail`; `build` / `deploy` are sequential and awaited; `observe` is parallel and fire-and-forget (§73.1). Tokens are imported from `@ever-zero/plugin` — never referenced by string — so a bad capability reference is a compile error, not a silent miss.

:::warning Secrets are always by reference
`ctx.secret('ACME_SHOP_KEY')` fetches the value at boot through the secrets provider — the string `ACME_SHOP_KEY` is what goes in `ever.yml` and in the manifest `needs`, never the secret value itself (§33, §73.2). The kernel grants access to exactly the hosts and secrets declared in `needs`; anything undeclared is unreachable.
:::

---

## Learn more

- [Part XXI · Extending Ever Zero](../design/21-extending-ever-zero.md) — full catalog, SDK reference, manifest schema, and lifecycle walkthrough (§72–§74)
- [Appendix J · A Worked Extension: a GitLab Provider](../design/appendix-j-gitlab-provider.md) — the GitLab provider in full, with Listings 21–22
