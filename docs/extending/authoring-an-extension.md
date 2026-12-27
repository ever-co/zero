---
title: Authoring an Extension
sidebar_position: 3
description: A walkthrough of authoring an Ever Zero extension end to end — provider plugin and contribution plugin shapes, the package.json manifest, and how 0 add installs a capability.
---

# Authoring an Extension

Ever Zero's plugin system exposes exactly two extension shapes (§32): a **provider** plugin registers one implementation of a typed token, and a **contribution** plugin adds to an extension point. The core defines the tokens and extension points; plugins fill them. This page walks through both shapes end to end.

For a catalog of published extensions see [Worked Extensions](./worked-extensions.md). For the full SDK surface see [Plugin SDK](./plugin-sdk.md).

## The two plugin shapes

Both shapes are authored against the `EverPlugin` surface exported from `@ever-zero/plugin` (§31). The entry-point is always `definePlugin` — a work-free identity helper that types the manifest and enables static analysis.

```ts
// @ever-zero/git-gitlab - a PROVIDER (one wins, chosen by config)
import { GitProviderRef, definePlugin } from '@ever-zero/plugin'
export default definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitProviderRef, impl: new GitLabProvider() }],  // data + control plane (§35)
})

// @ever-zero/proto-graphql - a CONTRIBUTION (many coexist)
import { ProtocolPoint, definePlugin } from '@ever-zero/plugin'
export default definePlugin({
  name: '@ever-zero/proto-graphql',
  register(reg) {
    reg.get(ProtocolPoint).add({
      path: '/graphql',
      build: (schema) => yoga(pothosFrom(schema)),   // data schema -> GraphQL (§36)
    })
  },
})
```

*Listing 18 — a provider and a contribution. The core defined the tokens (`GitProviderRef`, `ProtocolPoint`); the plugins fill them. Nothing else changes.*

### Provider plugins

A provider plugin binds one implementation to a typed ref token. The ref is **imported** from the package that owns the seam, so a mis-spelled or missing capability reference is a compile error — not a runtime surprise. Provider resolution happens **once at boot**; the request path never re-resolves.

Key rules:
- Exactly one provider wins per ref per environment. The winning provider is chosen by the `ever.yml` selection (§46); if more than one plugin claims the same ref, the kernel rejects the configuration at boot.
- The `provides` array lists every ref the plugin intends to fulfill.
- The implementation must satisfy the interface attached to the ref — enforced by TypeScript.

### Contribution plugins

A contribution plugin calls `reg.get(SomePoint).add(...)` inside its `register` hook. All contributions to a given extension point accumulate — there is no "one wins" constraint. This is how the extension catalog grows capabilities without touching the core:

- protocol handlers (`ProtocolPoint`) — REST, GraphQL, tRPC, MCP, etc.
- CLI verbs (`CliPoint`) — new `0` commands or console slash commands
- Skills (`SkillPoint`) — `SKILL.md` know-how files ranked in the Skills catalog
- Tools (`ToolPoint`) — AI-SDK `tool()` definitions or MCP servers joined to the render Agent's tool loop (§16b)
- cross-cutting concerns — rate limiting, OpenTelemetry, i18n, analytics, sitemap

## The `ever` package manifest

A plugin's `package.json` carries an `ever` manifest block. This is what `0 add` reads to install the capability, and what the Agent model reads to reason about the capability **before** installing it (§47).

```json
{
  "name": "@ever-zero/proto-graphql",
  "version": "0.1.0",
  "ever": {
    "contributes": ["ProtocolPoint"]
  }
}
```

For a provider plugin the manifest uses `"provides"` instead, and declares any secrets or network hosts it needs under a `needs` object (Appendix J, Listing 21):

```json
{
  "name": "@ever-zero/git-gitlab",
  "version": "0.1.0",
  "ever": {
    "provides": ["GitProviderRef"],
    "needs": {
      "net": ["gitlab.com"],
      "secrets": ["GITLAB_TOKEN"]
    }
  }
}
```

The `needs.secrets` field lists the names of secrets the plugin needs. Secrets are always resolved **by name** through the secrets provider — they are never stored in `ever.yml` (§33, Constitution P9). The `needs.net` field lists the external hosts the plugin may contact, enforcing least-privilege network access (§73.2).

## Selecting a plugin via ever.yml

Once published (or available locally), a plugin is switched on by listing it in `ever.yml` and — for provider plugins — naming the correct key in the relevant provider field:

```yaml
# ever.yml — declarative facts about the project (§46)
model:  { provider: aisdk, route: [anthropic, openai] }
deploy: vercel
extensions: [mcp, rest, proto-graphql, auth]   # 0 add appends here
secrets: { gitlab: env:GITLAB_TOKEN }
```

`0 add @ever-zero/proto-graphql` appends the entry automatically and validates the manifest. There is no TypeScript config file — configuration is data, not a program (§45, Constitution P1).

:::info Configuration is data the model can edit
Because provider selection is declarative YAML, the console can change it by conversation: "add GraphQL support" becomes `proto-graphql` appended to `extensions`, applied as a reviewable diff. The registry (§32) resolves the rest.
:::

## Lifecycle hooks

Plugins may also ride the kernel's lifecycle bus via a `hooks` object:

```ts
export default definePlugin({
  name: '@ever-zero/my-plugin',
  hooks: {
    'server:setup': async (ctx) => {
      // runs once after all plugins have resolved and the server is being wired
    },
    'observe': async (ctx) => {
      // side-effect hook called each render cycle — use for telemetry, logging, metrics
    },
  },
})
```

Hook names are typed by the kernel's event bus contract — an unknown hook name is a compile error. Hooks must be side-effect-only: they cannot re-bind provider tokens or mutate extension points after boot.

## End-to-end checklist

| Step | What to do |
| --- | --- |
| 1. Choose shape | Provider (one wins) or contribution (many accumulate)? |
| 2. Import the token | `import { SomeRef } from '@ever-zero/plugin'` — compile error on typo |
| 3. Implement the interface | Satisfy the type attached to the ref or point |
| 4. Call `definePlugin` | Pass `provides` or `register`; add `hooks` if needed |
| 5. Write the `ever` manifest | Declare `provides`/`contributes` and `needs.secrets`/`needs.net` in `package.json` |
| 6. Publish or link | `npm publish` under your own scope, or `pnpm link` for local dev |
| 7. Add to `ever.yml` | `0 add <name>` appends the entry and validates the manifest |
| 8. Verify at boot | Kernel rejects duplicate providers and unknown tokens at startup, not at request time |

:::tip Tokens are imported — errors are compile-time
Every ref and every extension point is a TypeScript import. If you reference a token the kernel doesn't know about, `pnpm typecheck` fails before the plugin ever runs. Keep `pnpm typecheck` green as your primary correctness check.
:::

:::warning Secrets by name only
Never embed a secret value in `ever.yml` or in the plugin source. Declare the name in the `ever` manifest under `needs.secrets` (e.g. `"needs": { "secrets": ["MY_TOKEN"] }`) and reference it by name in the YAML (`secrets: { my_token: env:MY_TOKEN }`). The secrets provider resolves the value at runtime (§33, Constitution P9).
:::

## Extension catalog (non-exhaustive)

The following table shows every category where a plugin slot exists. Providers resolve one-per-environment; contributions accumulate (§32). First-party extensions ship with Ever Zero; the rest are the kind of thing the ecosystem fills in.

| Category | Shape | Examples |
| --- | --- | --- |
| Git host | provider | GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure, generic-SSH |
| Model / agent | provider | AI SDK (+gateway), LangGraph, Mastra; vLLM, Ollama, WebLLM |
| Grounding / RAG | provider | repo retriever (default), LlamaIndex, vector DBs |
| Data source | provider | Postgres/MySQL (Drizzle/Prisma/Kysely), Contentful, Sanity, Strapi, S3, Typesense |
| API protocol | contribution | REST/OpenAPI, GraphQL, tRPC, MCP, MCP-Apps, A2UI, llms.txt |
| Deploy target | provider | Ever Zero, Vercel, Cloudflare, Node, Docker/k8s |
| Auth | provider | Better Auth (default), Clerk, WorkOS |
| Render kit | provider | HTML (default), Solid, React; Lit (neutral); design systems / themes |
| Cross-cutting | contribution | rate limit, OpenTelemetry, analytics, i18n, sitemap |
| CLI | contribution | new `0` commands, console tools, slash commands (§40) |
| Skills | contribution | `SKILL.md` skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog |
| Tools | contribution | AI-SDK `tool()` / MCP servers — joined to the render tool loop (§16b) |

*Table 23 — The extension surface. Every box a vendor might own is a plugin; the core owns only the interfaces between them.*

:::note The test of the architecture
If you can name a capability that *must* be edited into the core rather than added as a plugin, the architecture has a gap. Git host, model, protocol, data source, deploy target, auth, and the render kit are all in this table — and all swappable.
:::

## Learn more

- [Part XII · Configuration & Extending](../design/12-configuration-and-extending.md) — full design deep-dive covering §45 the data repo, §46 provider selection, §47 authoring an extension, and §48 the extension catalog
- [Worked Extensions](./worked-extensions.md) — annotated real-world extensions you can fork
- [Plugin SDK](./plugin-sdk.md) — complete `@ever-zero/plugin` API reference
