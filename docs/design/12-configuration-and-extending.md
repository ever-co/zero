---
title: Part XII · Configuration & Extending
sidebar_position: 21
description: "Everything a Zero site is lives in one Git repo (§13): the content as data, the guidance that shapes rendering, and the configuration that selects provider"
format: md
---

# Part XII · Configuration & Extending

## 45. The data repo, in full

Everything an Ever Zero site *is* lives in one Git repo (§13): the content as data, the guidance that shapes rendering, and the configuration that selects providers and extensions. There is no application code to read — so the repo layout *is* the mental model.

```
acme/                     the data repo (Git - any host, §35)
  ever.yml                site meta · provider + extension selections · render policy
  content/                the site's data - Markdown / YAML / JSON, by convention
    home.md  about.md  jobs/*.md  team/*.yml
  assets/                 media (or referenced from an object store, §35)
  .ever/
    instructions.md       durable guidance the model always reads
    kit/                  component schemas - the shapes it may render (§9.2)
    skills/               how-to files: query-postgres.md, understand-schema.md
    tools/                capability declarations - "call this service"
    evals/                golden (intent, data, seed) -> expected output (§9.1)
    traffic/              rolled-up demand signal for prebake (§8.1)
    journal/              ordered teaching prompts - replayable over a new model (§38.1)
    state.json            promotion state · data/model/kit versions · cache hints
```
*Listing 16 — the data repo. Code: 0 files. Everything is data, guidance, or config.*

- **`content/`** is the site, as data — the only thing most editors ever touch (via §24.4 / the console).
- **`.ever/instructions.md`** is the standing brief: tone, audience, do's and don'ts. Teaching the site in the console (§39) appends here, so guidance compounds.
- **`.ever/kit/`** holds the component schemas the model may render into (the constrained vocabulary of §9.2) — and, optionally, your own design tokens / CSS / JS for fine styling control (§58.1). Swap the kit, swap the design system.
- **`.ever/skills/` and `.ever/tools/`** are how migrated data sources survive (§24.1): a skill teaches the model to query Postgres; a tool lets it call a service.
- **`.ever/evals/` and `.ever/traffic/`** make the site testable and self-tuning — goldens guard quality (§9.1); traffic drives prebake (§8.1).
- **`.ever/journal/`** records every teaching command (§38.1) in order, so the site's learned behaviour is a *replayable history* — `0 replay` re-derives it over a new model or kit (the education is portable, not trapped in one model).

> **[KEY] The data repo holds facts, never code**
> 
> **The data repo stores only what is *true about the project* — content, configuration, guidance, schemas, and state. It NEVER stores code.** Components, styles, and anything the Agent generates are *technology*, not facts: they are built and **cached outside the repo**, never committed to it. A Zero repo you open should read like a description of the business, not a codebase — and that is exactly what keeps it portable, reviewable, and durable across model and kit changes.

Per-folder convention markers (front-matter, or a small `.ever.yml` in a subtree) let a folder declare how it should be treated — a collection, a singleton, a route group — so structure is expressed in data, not code. (Worked end-to-end in Appendix C.)


### 46. Configuration & provider selection

`ever.yml` is where the modular architecture meets the user: a **declarative YAML file — never code (§45)** — that names which provider wins for each swappable layer and which contributions are switched on. It is a *fact about the project*, so it lives in the data repo; the Agent edits it when you `0 add` a capability (§40). (There is no `.ts` config: configuration is data, not a program.)

```
# ever.yml - declarative facts about the project (YAML, never code, §45)
site:   { name: acme, locales: [en] }
output: site                       # 'app' | 'mobile' - the renderer (§61)
git:    github                     # gitlab | gitea | generic            (§35)
model:  { provider: aisdk, route: [anthropic, openai] }   # gateway fallback (§34)
deploy: vercel                     # cloudflare | node | docker          (§37)
extensions: [mcp, rest, auth]      # 0 add ... appends here              (§40)
secrets: { github: env:GITHUB_TOKEN, db: env:DATABASE_URL }  # by reference (§33)
render: { tiers: auto, budget: { tier3PerMin: 30 } }         # §8, §25
```
*Listing 17 — ever.yml selects the Git host, the Agent + model + fallback, the deploy target, and the enabled extensions. It is YAML, a *fact* about the project — swapping any line swaps a vendor, and no code moves.*

> **[KEY] Config is data the model can edit**
> 
> Because provider selection is declarative, the console can change it by conversation: "move us to GitLab and self-host the model" becomes `git: gitlab` plus a local `model.provider`, applied as a reviewable diff. The registry (§32) resolves the rest.


### 47. Authoring an extension

The two extension shapes (§32) look like this in practice. A **provider** plugin registers one implementation of a typed token; a **contribution** plugin adds to an extension point. Both are a few lines around the `EverPlugin` surface of §31.

```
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
*Listing 18 — a provider and a contribution. The core defined the tokens (GitProviderRef, ProtocolPoint); the plugins fill them. Nothing else changes.*

A plugin's `package.json` carries an `ever` manifest declaring the tokens it provides, the points it contributes to, and the resources it needs (§33). That manifest is what `0 add` reads to install — and what the model reads to reason about a capability *before* installing it.


### 48. The extension catalog

A non-exhaustive map of what plugs in. Providers resolve one-per-environment; contributions accumulate (§32). First-party extensions ship with Zero; the rest are the kind of thing the ecosystem fills in. Contributions now explicitly include **Skills** (`SKILL.md` know-how) and **Tools** (AI-SDK `tool()` / MCP) the render Agent uses (§16b).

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
| CLI | contribution | new 0 commands, console tools, slash commands (§40) |
| Skills | contribution | SKILL.md skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog |
| Tools | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b) |

*Table 23 — The extension surface. Every box a vendor might own is a plugin; the core owns only the interfaces between them.*

> **[KEY] The test of the architecture**
> 
> If you can name a capability that *must* be edited into the core rather than added as a plugin, the architecture has a gap. The aim of Parts VII–XII is that you cannot: Git host, model, protocol, data source, deploy target, auth, even the render kit are all on this table — and all swappable.

