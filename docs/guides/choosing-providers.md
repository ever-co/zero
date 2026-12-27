---
title: Choosing Providers
sidebar_position: 13
description: Decision guides for picking the right model, deploy, git, cache, and render-engine provider for your Ever Zero site.
---

# Choosing Providers

Ever Zero's modular architecture means every band in the stack — model, grounding source, cache, delivery target — is a swappable plugin selected by a line in `ever.yml` (§46). None of these choices is permanent. This page gives you the load-bearing decision guides so you can choose confidently the first time and change without ceremony later.

:::info
The full architecture picture is in §49. Only the **core runtime** (`route → ground → constrain → cache → tier`) is fixed. Every band above and below it is a provider or contribution. The same `ever.yml` shape describes a hobby site on GitHub + a hosted model + Vercel and an enterprise site on self-hosted GitLab + a local vLLM cluster + Kubernetes — only the band contents differ.
:::

## The stack at a glance

Before picking individual providers, orient yourself to what each band does (§49):

| Band | Role | Configured via |
| --- | --- | --- |
| Kernel + 0 CLI | loads plugins, resolves providers, drives the loop (§31, §38) | `ever.yml` provider refs |
| Interface (REST / GraphQL / MCP / tRPC) | one schema, many protocols — contributions (§36) | contribution points |
| Core runtime (route · ground · constrain · cache · tier) | the only fixed part; serves humans and agents (§7–§10) | non-swappable |
| Model & agent | AI SDK · LangGraph · vLLM / Ollama (§34) | `model:` provider ref |
| Source (Git data repo + data sources) | GitHub/GitLab/…, Postgres/CMS (§35) | `git:` provider ref (Git host) + `data:` providers (data sources) |
| Delivery (Vercel · Cloudflare · Node · Docker) | one app, many targets (§37) | `deploy:` provider ref |

*Figure 11 — Read top-to-bottom for a request; bottom-to-top for a deploy.*

## Choosing the model layer

*Table 24 from §50.*

| If you… | Model backend | Why |
| --- | --- | --- |
| want zero ops, best quality | hosted via AI Gateway | managed; multi-provider fallback (§34) |
| have privacy / cost constraints | self-hosted vLLM or SGLang | data stays in-network; constrained decoding (§9) |
| want offline / edge / no server | in-browser WebLLM | renders in the visitor's tab (§12) |
| need a graph / long-running agent | LangGraph or Mastra runtime | durable state; human-in-the-loop |

:::tip
Self-hosted vLLM and SGLang support constrained decoding (§9), which is how Ever Zero guarantees deterministic, schema-valid render-kit output even from open-weight models. If data sovereignty is a requirement, these are the natural choice.
:::

## Choosing the delivery layer

*Table 25 from §50.*

| If you… | Deploy target | Why |
| --- | --- | --- |
| want the least ops | ever.co (managed) | every loop on by default (§37) |
| already use Vercel | Vercel adapter | Build Output API + ISR (§37) |
| want cheap global edge | Cloudflare Workers | Static Assets + KV cache (§8.1, §37) |
| need full control / on-prem | Node or Docker / k8s | any reverse proxy; your infra |

## Choosing the git host

The Git data repo (§35) is your single source of truth for facts. The Git host is chosen via the `git:` key — by the same constraint-not-lock-in principle as every other provider (§50). The `grounding:` key is a separate concern: it selects the RAG/retrieval source (e.g. `grounding: repo`).

| If you… | Git host provider |
| --- | --- |
| host on GitHub | `@ever-zero/git-github` |
| host on GitLab (cloud or self-managed) | `@ever-zero/git-gitlab` |
| use any other bare Git remote | `@ever-zero/git-generic` |
| need live database queries alongside the repo | add a `query-…` data-source adapter (§45) |

:::note
CMS content should be imported into `content/` as files so the CMS becomes redundant (§24.3). Keep live databases as `query` sources with a generated `query-…` skill. This keeps the data repo as the canonical, version-controlled record.
:::

## Choosing the cache strategy

The two-layer cache (L1 exact + L2 semantic, §8) is built into the core runtime — you do not pick a cache provider so much as pick a delivery target that backs it:

| Delivery target | L1 / L2 cache backend |
| --- | --- |
| Vercel adapter | Vercel Data Cache + ISR |
| Cloudflare Workers | KV (§8.1) |
| Node / Docker | in-process + optional Redis |
| ever.co managed | managed; transparent |

The cache is keyed on `(route, intent, audience, visitorClass, dataVersion, modelVersion, kitVersion)` (§8). The `seed` contributes to output reproducibility but is not a direct cache key dimension. A cache key mismatch always falls through to the next tier — Tier-0 prebake → Tier-1 cached → Tier-2 template-fill → Tier-3 synthesis — so promotion automatically makes subsequent requests cheaper without changing the URL or response shape.

## Choosing the render engine

The render kit (§9.2) is what the model decodes *into* — it determines output fidelity and audience coverage. `kit-html` is the default contribution; the choice here is usually about extending it, not replacing it:

| If you need… | Approach |
| --- | --- |
| standard HTML pages for people | `kit-html` (included; no config needed) |
| Markdown / JSON for agents | `proto-mcp` or `proto-rest` contributions (§36) |
| `llms.txt` for crawler agents | `plugin-llms-txt` contribution (§7) |
| custom component schemas | extend the kit schema in `ever.yml` (§9.2) |

:::warning
Never use iframes (Constitution P6). The kit enforces inert HTML + a policy gate before anything executes. Custom render contributions must honour this constraint; a contribution that violates it will be rejected by the kernel sandbox check (§33).
:::

## Putting it together in ever.yml

Provider refs are resolved **once at boot** — the request path never re-resolves (§31). A minimal production `ever.yml` referencing the choices above looks like:

```yaml
# ever.yml — provider refs only; secrets by name, never inline (§33)
model:
  provider: "@ever-zero/provider-ai-sdk"
  gateway: "$AI_GATEWAY_URL"

git:
  provider: github
  repo: "my-org/my-data-repo"

grounding: repo

deploy:
  provider: "@ever-zero/deploy-vercel"

cache:
  # Vercel KV is wired automatically by the deploy adapter
  seed: "$EVER_SEED"
```

Swapping a provider is a one-line change here — no code redeploy required, because the data repo and the core runtime remain identical.

:::info
Secrets are referenced **by name** (`$AI_GATEWAY_URL`, `$EVER_SEED`) and resolved through the secrets provider at boot. Never inline credentials in `ever.yml` (Constitution P9).
:::

## Quick-reference: constraints → choices

| Constraint | Recommended combination |
| --- | --- |
| Zero ops, best quality | ever.co managed + hosted AI Gateway + `git-github` |
| Privacy / regulated data | Node/k8s + self-hosted vLLM/SGLang + `git-gitlab` self-managed |
| Cheap global edge | Cloudflare Workers + hosted AI Gateway + `git-github` |
| Existing Vercel stack | Vercel adapter + AI Gateway + `git-github` |
| Fully offline / air-gapped | Node/Docker + vLLM local + `git-generic` bare remote |
| Long-running / stateful agent | any deploy + LangGraph or Mastra + `git-github` |

## Learn more

- Full decision guide and architecture picture: [../design/13-operating-and-deciding.md](../design/13-operating-and-deciding.md) (§49–§53)
