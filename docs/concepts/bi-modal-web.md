---
title: The Bi-Modal Web
sidebar_position: 3
description: "How one model core serves humans (rendered UI) and agents (Markdown/JSON/MCP) from a single plan, through four projections and content negotiation — structural, not bolt-on."
---

# The Bi-Modal Web

A growing share of web traffic in 2025–26 is not from human browsers — it is from agents acting on a user's behalf. Standards like **NLWeb**, **MCP Apps/MCP-UI** (official January 2026), **llms.txt**, and **WebMCP** all treat the web as a machine-legible, machine-actionable space. A framework that ignores this builds the same app twice.

Ever Zero does not build it twice. The bi-modal web is a first-class design constraint derived in §1.1 as a *forced consequence* of how the framework computes responses:

> **Constitution P7** — One source, every audience: bi-modal (human UI + agent Markdown/JSON/MCP) by construction.

## The problem with page-tree frameworks

In a page-tree world, serving humans and agents means building several separate things:

- an HTML site for browsers
- a REST or GraphQL API for programmatic consumers
- a Markdown feed (e.g. `llms.txt`) for reading LLMs
- an MCP server for acting agents

Each layer is hand-authored separately, diverges over time, and multiplies maintenance burden. There is no single source of truth.

## One core, four projections

Ever Zero's model already holds an internal, structured understanding of the response — the *plan*. Rendering is the final projection of that plan into a target representation. The expensive step (planning) is shared; the cheap step (projecting to a format) is per-audience.

> **Figure:** `[ Intent + data ] → [ Model (structured plan) ] → [ Projection (HTML · JSON · MD · MCP) ]`
>
> *Figure 2 from §3 — One core, many projections.*

The four projections from a single plan:

| Audience | Projection | Format / Protocol | Selection mechanism |
| --- | --- | --- | --- |
| Human in a browser | Rendered UI | HTML / CSS / JS (optionally hydrated, sandboxed app) | Default |
| Reading agent | Readable content | Markdown (the format an LLM consumes most cheaply and reliably) | `Accept: text/markdown` header or `.md` URL suffix |
| Programmatic agent | Structured data | JSON against a published schema, or GraphQL | `Accept: application/json` / schema negotiation |
| Acting agent | Callable interface | MCP tools/resources (NLWeb); interactive MCP-UI | MCP protocol / NLWeb endpoint |

A fifth projection is also produced: a deterministic, cacheable HTML surface for **crawlers**, with structured data, keeping the generated web indexable (addressed in §24).

:::note
Adding a new audience means adding a projection, never rebuilding the app. The plan is already there.
:::

## Content negotiation

Format selection is handled by standard HTTP content negotiation. The framework inspects the `Accept` header and the URL extension before handing off to a projection plugin:

- `Accept: text/html` (or no preference) — human browser, HTML projection
- `Accept: text/markdown` or a `.md` URL — reading agent, Markdown projection
- `Accept: application/json` — programmatic agent, JSON projection
- MCP transport / NLWeb session — acting agent, MCP projection

The routing layer (§2) resolves intent from `URL + headers + visitor + agent-or-human` before any generation starts. The same URL may yield different representations — that is intentional and by design.

## The key design distinction: read vs. act

> **Markdown is the format for agents that *read*; MCP is the protocol for agents that *act*.**

Both are the same plan, projected differently. A reading agent (an LLM summarising your docs, a retrieval pipeline, an AI assistant answering a question about your product) gets clean Markdown — the same format behind `llms.txt` and the `.md` views that documentation sites now serve natively. An acting agent (a workflow that needs to submit a form, trigger an action, or call a capability) gets MCP tools/resources it can invoke.

NLWeb frames this as potentially "playing a similar role to HTML in the agentic web," and every NLWeb instance is also an MCP server. Ever Zero exposes both surfaces from one plan.

## Why this is structural, not bolt-on

The separation that makes bi-modal natural in Ever Zero — and awkward in page-tree frameworks — is stated in §3 as a design principle:

:::info Design principle (§3)
Separate *planning* (expensive, model-driven, cached) from *projection* (cheap, deterministic, per-format). This separation is what lets one Ever Zero app serve a browser and an agent without doubling cost — and it is the structural reason the bi-modal web is natural here and awkward in a page-tree framework.
:::

In a page-tree framework, the "plan" does not exist as a reusable artefact — each route handler pre-computes its own representation. Adding an agent-facing format means a parallel handler, parallel data-fetching, and parallel maintenance. There is nothing to share because the planning and projecting were never separated.

In Ever Zero, the model produces a structured output plan (see `@ever-zero/core`'s `Output` plan type) as an intermediate representation. Projection plugins (`proto-rest`, `proto-mcp`, `proto-mcp-apps`, `proto-graphql`, `llms-txt`) each consume that plan and emit the target format. The plan is cached by `(intent, data-version, seed)` at L1/L2; projections are cheap enough to run per-request or cached separately.

:::warning Constraint
The bi-modal design applies to the *same* underlying facts. Projections do not add new information — they reformat the model's grounded plan. Agents that *act* (MCP) can only invoke capabilities the framework explicitly exposes as tools; they cannot reach outside the policy gate. This is Constitution P5 (no hallucinated facts, provenance required) and P6 (sandboxed execution) applied to the agent-facing surface.
:::

## Relationship to the plugin system

Each projection is a swappable plugin (Constitution P8). The default set ships with Ever Zero:

- `@ever-zero/proto-rest` — JSON/REST projection
- `@ever-zero/proto-mcp` — MCP resources/tools
- `@ever-zero/llms-txt` — `llms.txt` and Markdown feed
- `@ever-zero/proto-graphql` — GraphQL projection (post-MVP)
- `@ever-zero/proto-mcp-apps` — MCP-UI interactive apps (post-MVP extension)

Removing a projection means removing its plugin from `ever.yml`. Adding a projection (e.g. a custom schema or a proprietary agent protocol) means writing a plugin that consumes the `Output` plan and emits the new format — no changes to the core or to any other projection.

## Learn more

- [Part I · The Thesis — §3 The bi-modal web](../design/01-the-thesis.md) — full §3 text, including Figure 2 and the design-principle callout
