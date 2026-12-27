---
title: The @ever-zero/plugin Authoring SDK
sidebar_position: 2
description: definePlugin, providers, contributions, hooks, the plugin lifecycle end to end, and the pre-install manifest the model reads before wiring a capability into ever.yml.
---

# The @ever-zero/plugin Authoring SDK

A plugin authors against **`@ever-zero/plugin`** (the base package every plugin builds on, §65.3) and is loaded by **`@ever-zero/kernel`** (§31). The entire authoring surface is the `EverPlugin` shape defined in Listing 14 (§31) — three things, in priority order:

- **`provides`** — register one implementation of a typed token (a *provider*; exactly one wins per token, §32).
- **`register(reg)`** — add to a typed extension point (a *contribution*; many accumulate and all run, §32).
- **`hooks`** — tap the typed lifecycle bus (`config`, `repo:resolve`, `model:resolve`, `render:setup`, `server:setup`, `build`, `deploy`, `observe`).

`definePlugin` is the single entry point — a typed identity helper that does no runtime work; it gives you inference and validates the shape at compile time. Tokens are imported from `@ever-zero/plugin`, never referenced by string, so a typo is a compile error, not a silent miss.

## The three shapes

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

### Providers vs contributions

Two ideas from §32 govern every row of the [extension catalog](../design/21-extending-ever-zero.md):

- A **provider** answers *which one?* — exactly one wins per environment, resolved by config through a `first/bail` hook. Provider ref names end in `Ref` (`GitProviderRef`, `AgentProviderRef`, `DataSourceRef`, …).
- A **contribution** answers *what else?* — many accumulate and all run. Extension point names end in `Point` (`ProtocolPoint`, `ObservabilityPoint`, `MiddlewarePoint`, …).

## §73.1 The lifecycle, end to end

A plugin's life is a typed sequence the kernel drives (§31). Understanding it is most of understanding the SDK:

```
load        kernel reads package.json "ever" manifest (provides / needs)
            -> grants only the declared net hosts, secrets, fs (§33)
config      every plugin's config() runs as a WATERFALL, deep-merged;
            ever.yml (and the Agent) then SELECT a token per provider layer
resolve     repo:resolve / model:resolve run FIRST/BAIL -> the one winner binds
register    contributions add to their points (all kept)
render:setup / server:setup   the runtime wires the resolved providers + points
build       SEQUENTIAL: transform (Oxc) -> bake -> emit ever.output/
deploy      SEQUENTIAL: the resolved DeployTarget ships the artifact
observe     PARALLEL: telemetry sinks fire (no ordering, side-effects only)
```

### Hook kinds and their contracts

| Hook | Kind | Contract |
|---|---|---|
| `config` | waterfall | refine the accumulated config; return a partial deep-merged in |
| `repo:resolve` / `model:resolve` | first/bail | first plugin that answers binds the singleton |
| `render:setup` / `server:setup` | sequential | wires resolved providers and contribution points |
| `build` | sequential, awaited | transform → bake → emit |
| `deploy` | sequential, awaited | ship the artifact via the resolved `DeployTarget` |
| `observe` | parallel, fire-and-forget | telemetry sinks; no ordering guarantees |

:::warning Plugin failure is contained
A plugin that throws in any lifecycle phase is attributed and contained — one bad extension degrades a capability, it does not crash the renderer (§33).
:::

### Provider resolution is boot-time only

Provider resolution happens **once at boot**. The request path never re-resolves tokens. This makes render-time inference fast and the capability graph auditable without tracing live traffic.

## §73.2 The manifest the model reads before install

This is the linchpin of the "the Agent configures it" story. A plugin's `package.json` carries an `ever` manifest (§47, Appendix J) declaring the tokens it *provides*, the points it *contributes* to, and the resources it *needs*:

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

Because the manifest is data — a Standard-Schema `configSchema` plus declared `needs` — the Agent can **reason about a capability before installing it** (§31, §33).

When you say *"pull our catalog from the Acme shop API"*, the Agent:

1. Searches the registry.
2. Reads this manifest; sees it provides a `DataSource` and needs `ACME_SHOP_KEY`.
3. Confirms that secret is present.
4. Runs `0 add ever-plugin-acme-shop`.
5. Writes the resolved options into `ever.yml` as a reviewable diff (§46).

Least-privilege grants flow straight from `needs`: the kernel hands the plugin exactly those hosts and secrets, nothing more (§33).

:::info Config is data the model edits
The manifest is read-only metadata; `ever.yml` is the writable selection (§46). "Add X" never edits the core or hand-writes wiring — it (1) installs the package, (2) lets the Agent validate `needs` against the environment, (3) appends the provider/contribution to `ever.yml` as a diff. The registry's resolve hooks do the rest. That is the entire mechanism behind "the Agent configures it."
:::

## Naming and package conventions

- Third-party plugins: `@ever-zero/plugin-NAME` or `ever-plugin-NAME` (§31).
- First-party plugins (ship in `packages/plugins/`, §65.3): follow the `provider-ai-NAME` / `git-NAME` / `proto-NAME` / `deploy-NAME` monorepo convention.
- Provider ref names: `…Ref` suffix (`GitProviderRef`, `DataSourceRef`).
- Extension point names: `…Point` suffix (`ProtocolPoint`, `ObservabilityPoint`).
- Token imports: always from `@ever-zero/plugin`, never string literals.
- `enforce: 'pre' | 'post'`: Vite-style hook ordering relative to the core.

## Writing a DataSource provider

A `DataSource` is a *provider* (one wins for that token). Implement `query` for live reads at render time, and optionally `import` for snapshotting into the repo and `subscribe` for webhook re-sync (§35):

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

:::note Secrets by reference only
`ctx.secret('ACME_SHOP_KEY')` resolves through the secrets provider at boot — the key name must match what `needs.secrets` declared. The literal secret value is never stored in `ever.yml` or the data repo (Constitution P9, §33).
:::

## Writing a protocol contribution

A protocol contribution adds a new API surface alongside the existing REST and MCP endpoints; it accumulates against `ProtocolPoint` — nothing moves, nothing breaks (§36):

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

## Wrapping a vendor Skill

When a vendor publishes a `SKILL.md` AI setup wizard, the plugin is a thin typed harness that runs it and caches the baked result *outside* the data repo (§45, §63). Facts go to `ever.yml`; code goes to `ever.output/` (the cache):

```ts
// @ever-zero/analytics-posthog — a Skill-wrapping contribution
import { definePlugin, ObservabilityPoint } from '@ever-zero/plugin'
// `bakeSkill` here is your own thin harness that runs the vendor SKILL.md —
// the framework exports no skill-runner; the plugin owns how the skill is executed.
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

:::note `bakeSkill` is your harness, not a framework export
`@ever-zero/plugin` does not export a `runSkill`/`bakeSkill` helper — running a vendor `SKILL.md`
is the plugin's own responsibility (§45, §63). `ctx.cache.write` and `ctx.outputMode` are
real lifecycle-context members; the skill-runner is illustrative.
:::

The split everywhere in Ever Zero: the **Skill** is *how to do it*, the **plugin** is *the typed contract that runs it*, the **cache** holds *the baked result*, the **data repo** holds *only the fact* `analytics: posthog` (§63). Pinning a newer skill version simply re-bakes on the next build — zero code in your repo.

:::tip One verb, one diff
`0 add <name>` is always the install verb. After install, the only change committed to your data repo is the `ever.yml` diff enabling the provider or contribution — no boilerplate, no wiring, no core edits.
:::

## Learn more

- [Part XXI · Extending Ever Zero](../design/21-extending-ever-zero.md) — the full extension catalog (§72), three worked extensions end to end (§74), and the Appendix J manifest reference.
