---
title: "Protocols: One Data Repo, Every Machine Surface"
sidebar_position: 4
---

# Protocols: One Data Repo, Every Machine Surface

An Ever Zero site is **bi-modal by construction** (Constitution [Principle 7](../concepts/the-constitution.md) — *one source, every audience*). The same grounded facts that render to HTML for people are projected, unchanged, to the machine surfaces agents and crawlers consume: REST, MCP, GraphQL, and `llms.txt`. You never hand-write a second API — the projection *is* the API.

Every protocol surface is a swappable plugin ([Principle 8](../concepts/the-constitution.md)) that **contributes** to the kernel's `ProtocolPoint` extension point. Contributions *accumulate* — REST, MCP, and `llms.txt` coexist on one server, and adding or removing one leaves the others byte-for-byte unchanged (spec 009-interface-protocols, FR-008/FR-009). All of this is grounded in the same [data repo of facts](../concepts/the-data-repo.md): the surfaces are different *lowerings* of the one shared plan, never different sources of truth.

## The four surfaces

Each ships as a plugin selected by token in [`ever.yml`](./configuration.md) under `extensions:` — never a build edit ([Principle 9](../concepts/the-constitution.md)). All read from the **one** Standard-Schema data definition; nothing is hand-written per collection (FR-001, FR-002).

| Surface | Package | Path(s) | What it generates | Capability |
|---------|---------|---------|-------------------|------------|
| **REST** | `@ever-zero/proto-rest` | `/api`, `/api/openapi.json` | h3 routes + query validators + an **OpenAPI 3.1** document | `read` (MVP) |
| **MCP** | `@ever-zero/proto-mcp` | `/mcp` | MCP **tools / resources / prompts** over Streamable-HTTP | `read` (MVP) |
| **GraphQL** | `@ever-zero/proto-graphql` | `/graphql` | a **GraphQL schema** (Pothos types + resolvers) via graphql-yoga | `read` (post-MVP) |
| **llms-txt** | `@ever-zero/llms-txt` | `/llms.txt`, `/llms-full.txt` | two static **Markdown indexes** of the site | `read` |

> *"Markdown for agents that read, MCP for agents that act"* (design §36). `llms.txt` is the cheapest discovery surface — pure static generation with **no** third-party protocol dependency; MCP is the surface an agent calls to *do* something.

Select them with the same kind of one-line diff:

```yaml
# ever.yml — selection is a declarative diff (spec 009 quickstart)
extensions:
  - proto-rest      # REST + OpenAPI at /api
  - proto-mcp       # MCP server (tools/resources/prompts) at /mcp
  - llms-txt        # /llms.txt + /llms-full.txt
```

or via the [`0` CLI](../cli.md), which resolves the alias through `@ever-zero/catalog` and appends the same reviewable diff:

```bash
0 add rest        # → @ever-zero/proto-rest
0 add mcp         # → @ever-zero/proto-mcp
0 add llms-txt    # → @ever-zero/llms-txt
0 add graphql     # → @ever-zero/proto-graphql
```

Every surface ships a **creds-free, fact-grounded default**: with no model key and no database it reads real records from the local data repo over `node:fs` and serves them out of the box. An absent repo serves a grounded *empty* result (fail-closed), never invented records ([Principle 5](../concepts/the-constitution.md)).

## REST + OpenAPI — `@ever-zero/proto-rest`

The day-0 machine surface. From the data definition the plugin **generates** the route set, the inbound query validators, and the spec — a schema change reflows to every route on regeneration (FR-002, FR-004, FR-015):

- `GET /api/<collection>` per declared collection, stable and crawlable (NFR-006). MVP is read-only; write methods (`act`) are gated on the auth decision (design D11) and are **not** generated.
- An **OpenAPI 3.1** document published at `/api/openapi.json` that describes exactly the generated routes.
- A composed Standard-Schema validator on each route: unknown params and schema misses are **rejected with 400**, never silently passed through or fabricated (FR-013).

The handler is a plain `(Request) => Promise<Response>` (`buildRestSurface`): it matches the route, validates, brands the inbound args untrusted, normalizes them to the shared `Intent`, resolves through the cache-first pipeline, lowers the plan to `agent-json`, and runs the provenance guard before responding.

## MCP — `@ever-zero/proto-mcp`

Exposes the site as an MCP **server** (the site *is* an MCP endpoint — distinct from MCP tools the render loop *consumes*). From the one data definition it projects:

- **tools**: read-first `list_<collection>` and `get_<collection>`;
- **resources**: one per collection;
- **prompts**: from collection guidance.

`/mcp` is a real Streamable-HTTP endpoint built on the official `@modelcontextprotocol/sdk` Web-standard transport, run **stateless** (a fresh transport + server per request, JSON responses on). A `GET` returns a crawlable discovery payload (server identity + generated tool/resource/prompt counts); a JSON-RPC `POST` serves real `tools/call`, `tools/list`, `resources/*`, and `prompts/*` results. A `tools/call` maps through the **authoritative** arg validation to the *same* typed `Intent` a human `GET` resolves to — a malformed or unmappable call returns a typed error, never an ungrounded result (FR-013).

> For agent **hosts** (Claude, ChatGPT, Goose), `@ever-zero/proto-mcp-apps` adds a fourth projection: the same plan lowered to an MCP Apps `ui://` resource (spec 025-mcp-apps-projection, post-MVP). It is the no-iframe rule's one nuance — Zero never frames anything on a surface *it* controls; a foreign host frames the inert bundle in *its own* sandbox. See [the §58 policy gate & sandbox](../concepts/policy-gate-and-sandbox.md).

## GraphQL — `@ever-zero/proto-graphql`

Lowers the data definition to **Pothos** object types + resolvers (one object type and one query field per collection — no resolver is hand-written, FR-007) and serves the generated schema at `/graphql` via **graphql-yoga**. GraphQL is **post-MVP** (design §36 Table 18, "later"): the package is scaffolded now precisely so coexistence is provable — adding `/graphql` must leave REST, MCP, and `llms.txt` untouched. The landing page and GraphiQL are **off** by default: a machine surface emits data, not client script ([Principle 6](../concepts/the-constitution.md)).

## llms-txt — `@ever-zero/llms-txt`

The cheapest agent surface: static generation from repo facts + the data definition, with runtime deps of exactly `@ever-zero/core` + `@ever-zero/plugin`. One contribution owns **two** stable paths:

- `/llms.txt` (concise): one entry per top-level collection/page, headed by the site title;
- `/llms-full.txt` (full): the concise set plus per-item entries with their `agent-markdown` bodies inlined, so a reading agent ingests the whole site in one fetch.

Ordering is deterministic (declared nav order, ties broken on route). The rendered artifacts are **build outputs written to the cache, never committed to the data repo** ([Principle 1](../concepts/the-constitution.md)).

> The per-route Markdown projection (`Accept: text/markdown` on any page URL) needs **no** plugin at all — it is a projection of the shared plan, not a contribution (FR-012). `llms.txt` is the site-level *index* on top of it.

## One plan, lowered — not four APIs

Every surface lowers the **same** grounded plan; planning, grounding, and the [two-layer cache](../concepts/render-tiers.md) live in the runtime, which produces the plan **once** — *"the agent path is the human path minus the lowering"* (design §42/§65.1). Each surface only converts that plan to its own wire format. A schema change therefore reflows to every surface at once, and a fact edit invalidates every surface's cached projection together.

This is what keeps the surfaces honest: there is no place for REST to drift from MCP, because neither owns the data.

## The FR-014 provenance guard

Bi-modal output does not weaken grounding — it *extends* it. Before any record leaves any surface, a **provenance guard** runs: a served record is admitted only if it cites a grounding `SourceRef` that is actually in the plan's provenance. Each surface ships the same gate (`defaultProvenanceGuard` in `@ever-zero/proto-rest`/`@ever-zero/proto-mcp`; `provenanceGuard.assertGrounded` in `@ever-zero/llms-txt`), and an ungrounded body is the loud failure `UngroundedOutputError` — never a silently-served hallucination ([Principle 5](../concepts/the-constitution.md), FR-014). The same discipline the human-facing [faithfulness gate](../concepts/the-agent.md#projection) enforces applies byte-for-byte to the machine surfaces.

## Worked example — one repo, every surface serves the same truth

Two e2e suites pin the cross-surface invariant against the **real** handlers, with no mocks in the read path:

- **`apps/e2e/test/f7-cross-surface.e2e.test.ts`** proves it at the reader level: MCP's `localDataRepoResolver` and GraphQL's `localDataRepoReader` read **byte-identical** normalized records from one on-disk repo (two records, stored as both JSON and Markdown front-matter), and the real `kit-html` engine projects those same records to genuine inert HTML.

- **`apps/e2e/test/e-f8-protocol-serve.e2e.test.ts`** takes it the last mile — a genuine HTTP-style `Request` through each plugin's real Fetch handler:
  - **REST** — `GET /api/jobs` returns a 200 carrying both grounded rows (each citing a `datarepo:jobs/<id>` source the guard passed); `?team=ml` narrows to one; `/api/openapi.json` serves the generated 3.1 doc; an unknown path is a real 404; an unknown filter param is a real **400** from the generated validator.
  - **MCP** — a JSON-RPC `tools/list` advertises the generated `list_jobs`/`get_jobs`, and `tools/call list_jobs{team:"ml"}` returns the **same** grounded record, carrying its `datarepo:jobs/ml-researcher` provenance.
  - **GraphQL** — `{ jobs(team:"ml") { title team location } }` returns the same row.

The closing assertion drives the same `team=ml` request through all three transports and asserts the served records are **byte-identical after normalization** — an agent over MCP, an app over GraphQL, and a client over REST all see one truth (Principle 7, FR-010). All of it runs creds-free: no model, no network, no DB.

## One schema, many protocols — how contributions accumulate

The linchpin is **Standard Schema** (Zod, Valibot, or any compliant library): the same typed field definitions that describe a collection feed REST, MCP, and (later) GraphQL without any per-surface hand-writing. Design §36 names this the *interface layer*: "one schema, two audiences" — and then immediately generalises to *four projections*.

### Protocol extensions at a glance (design §36 Table 18 — package names updated to match canonical codebase names)

| Extension | Surface | Built on | Generated from | Phase |
|-----------|---------|----------|----------------|-------|
| `@ever-zero/proto-mcp` | agent tools / resources / prompts at `/mcp` | `@modelcontextprotocol/sdk` | schema → MCP resources + tools | day 0 |
| `@ever-zero/proto-rest` | REST + OpenAPI at `/api` | Nitro h3 + zod-openapi | schema → routes + spec | day 0 |
| `@ever-zero/llms-txt` | `/llms.txt` + `/llms-full.txt` | static generation | content → Markdown index | day 0 |
| `@ever-zero/proto-graphql` | GraphQL at `/graphql` | Pothos + graphql-yoga | schema → types + resolvers | later |
| `@ever-zero/proto-trpc` | internal typed RPC | tRPC v11 | TS types (no codegen) | later |
| `@ever-zero/proto-mcp-apps` | interactive agent UI (`ui://` resource) | MCP Apps SEP-1865 (host-sandboxed iframe) | reuses the render kit | post-MVP |

Each row is an independent `ProtocolPoint` contribution. Because they all accumulate rather than replace, you can run every one simultaneously — adding `/graphql` leaves REST and MCP responses byte-for-byte unchanged.

### The four projections of one plan

Design §36 counts four ways the same plan is lowered for different consumers:

1. **Human HTML** — the default `kit-html` lowering, served on every page URL.
2. **JSON / MCP** — `proto-rest` and `proto-mcp` lower the plan to structured records for agents that *act*.
3. **Markdown** — every page is available at `Accept: text/markdown` (or a `.md` URL) with **no plugin required**; this is content negotiation on the shared plan. `llms-txt` adds the site-level Markdown *index* on top.
4. **MCP-Apps interactive UI** (`ui://` resource) — `proto-mcp-apps` lowers the same UI plan to a `text/html;profile=mcp-app` resource. A foreign agent host (Claude, ChatGPT, Goose) frames and sandboxes the bundle per SEP-1865; the only live surface is the standard `ui/*` JSON-RPC-over-postMessage bridge. Visibility policy defaults to `["model","app"]`; mutating tools require `"app"` plus host approval. The `_meta.ui.csp` connect/resource/frame allow-lists are derived from the data versions the component was grounded against (restrictive by default).

:::note No-iframe rule — and its one nuance
Constitution [Principle 6](../concepts/the-constitution.md) prohibits iframes on surfaces Zero controls. MCP Apps is the single nuance: Zero never iframes anything on a surface *it* controls; a *foreign* host iframes the inert bundle in *its own* sandbox. See [the §58 policy gate & sandbox](../concepts/policy-gate-and-sandbox.md).
:::

### tRPC — typed RPC with no codegen

`@ever-zero/proto-trpc` is a later extension for internal typed RPC between Zero services (or between a Zero back-end and a TypeScript front-end). Because tRPC v11 derives its wire contract from TypeScript types directly — no schema-compilation step, no generated client — it is the only surface in the table that produces *no generated artifact*; the TS types are the spec. It coexists with REST and MCP on the same server and is irrelevant to agent consumers (who speak REST/MCP).

### Markdown negotiation — the zero-cost agent read surface

Because the projector already emits Markdown (design §3, §9.2), every page URL is a valid agent-readable endpoint before any protocol plugin is installed:

```http
GET /jobs/ml-researcher HTTP/1.1
Accept: text/markdown
```

This costs nothing — it is a lowering of the shared plan, not a contribution. `llms.txt` formalises the *site-level index* of these per-page Markdown projections so a reading agent can ingest the whole site in one fetch (via `/llms-full.txt`). MCP is the surface for agents that *act*; Markdown negotiation is the surface for agents that *read*.

:::tip Choosing surfaces
- No protocol plugins at all → every page already serves Markdown and human HTML.
- Add `llms-txt` → a reading agent can discover and ingest the full site from two stable URLs.
- Add `proto-mcp` → an acting agent (Claude, Goose, ChatGPT) can call typed tools grounded in your data.
- Add `proto-rest` → any HTTP client (browser fetch, curl, CI pipelines) gets a documented REST API.
- Add `proto-graphql` (later) → GraphQL consumers get a generated schema with zero hand-written resolvers.
:::

## Related

- [The Agent & the Request Lifecycle](../concepts/the-agent.md) — `route → ground → constrain → project`, and why projection is the API.
- [The Data Repo](../concepts/the-data-repo.md) — the one grounded source every surface reads.
- [Render Tiers & the Promotion Loop](../concepts/render-tiers.md) — the cache-first pipeline that produces the plan the surfaces lower.
- [Plugins & the Kernel](../concepts/plugins-and-the-kernel.md) — `ProtocolPoint`, accumulating contributions, resolve-once-at-boot.
- [Configuration](./configuration.md) — selecting `extensions:` in `ever.yml`.

## Learn more

- [Part VIII · The Swappable Layers](../design/08-swappable-layers.md) — §36 "The interface layer: one schema, many protocols" (Table 18), plus the Agent layer (§34), source layer (§35), and delivery layer (§37).
