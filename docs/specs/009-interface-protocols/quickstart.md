# Quickstart — Interface protocols (REST, MCP, GraphQL, llms.txt)

**Feature**: `009-interface-protocols` · **Plan**: ./plan.md · **Data model**: ./data-model.md

How a developer exercises and verifies this feature once built. Each step maps to acceptance
scenarios / FRs in `spec.md`. The through-line: **one data definition, many surfaces; humans
and agents converge on one pipeline and diverge only at projection** (§3, §36, §42 p. 106).

> Prerequisites: the kernel (001) resolves `ProtocolPoint`; the render/IR engine (004)
> provides `RenderEngine.project`; a data repo with a typed `jobs` collection exists. The
> protocol plugins are workspace packages under `packages/plugins/proto-*`.

> **As-shipped mount paths:** REST `/api` (`/api/<collection>` +
> `/api/openapi.json`); MCP server `/mcp`; llms.txt `/llms.txt` + `/llms-full.txt`; GraphQL
> `/graphql`; MCP-Apps discovery token `/mcp-apps` (an agent-host `ui://` resource request,
> not a crawlable URL). The MCP-Apps surface (`@ever-zero/proto-mcp-apps`) ships as a POST-MVP
> extension enabled via `extensions: [mcp-apps]`. There is **no** `@ever-zero/proto-shared` package —
> each plugin inlines its conflict/provenance/projection/data-definition helpers against one
> shared contract.

---

## 0. Author the data definition ONCE (the linchpin — FR-001)

In the data repo, declare a `jobs` collection (a fact, declarative — never code, Principle 1):

```yaml
# content/jobs/  shaped by convention; fields typed via Standard Schema (Zod default)
# title: string · team: string (filterable) · remote: boolean (filterable)
```

You write **no** routes, resolvers, MCP tools, or OpenAPI — they are projected from this.

## 1. Enable the day-0 protocol plugins via ever.yml (FR-003, FR-008)

```yaml
# ever.yml — selection is a declarative diff; never an ever.config.ts, never a build edit
extensions:
  - proto-rest      # REST + OpenAPI at /api      (h3 + zod-openapi)
  - proto-mcp       # MCP server (tools/resources/prompts)
  - llms-txt        # /llms.txt + /llms-full.txt
```

Boot the dev server. The kernel loads the three plugins; each contributes to `ProtocolPoint`;
all three surfaces come up side by side. **Verify**: no per-protocol artifact was hand-written.

## 2. Exercise the REST surface + OpenAPI (Scenario 1; FR-004)

```bash
curl 'http://localhost:3000/api/jobs?team=robotics'        # -> JSON projected from the jobs definition
curl 'http://localhost:3000/api/openapi.json'              # -> OpenAPI 3.1 describing the routes
```

**Verify**: the response is projected from the data definition; the OpenAPI doc describes the
generated routes. Send a bad arg (`?team[]=x` / unknown field) → the surface **rejects** it
rather than emitting unvalidated output (FR-013, Edge Case).

## 3. Exercise the MCP surface and prove intent convergence (Scenarios 2 & 3; FR-005, FR-010)

```jsonc
// MCP tools/call over the MCP server (POST to the /mcp endpoint; GET /mcp advertises the surface)
{ "method": "tools/call", "params": { "name": "list_jobs", "arguments": { "team": "robotics" } } }
```

As-shipped, the read-first default tools are `list_<collection>` and `get_<collection>`
(`list_jobs`, `get_jobs`); a malformed/unmappable call returns a typed `McpCallError` /
`mcpErrorResult`, never an ungrounded result (FR-024).

**Verify the bi-modal core** — assert that the agent call and the human `GET /jobs?team=robotics`:
- normalize to the **same** `Intent { collection: 'jobs', filter: { team: 'robotics' } }` (FR-010),
- share the same **grounding snapshot** and **data-version** (§42 p. 106),
- produce results from **one** shared plan,
- differ **only** at the final projection — HTML for the human, an `agent-json` MCP tool result
  for the agent (FR-011; §65.1 "the agent path is the human path minus the lowering").

Send args that fail the tool's input schema → **rejected** (FR-013). Send a `tools/call`
carrying an injected instruction in a string field → it is **never executed**; output stays
grounded and provenanced (FR-014, §5).

## 4. Exercise llms.txt (Scenario 4; FR-006)

```bash
curl http://localhost:3000/llms.txt        # concise index — one line per collection/page
curl http://localhost:3000/llms-full.txt   # expanded — Markdown bodies inlined
```

**Verify**: both are generated from repo content, served at stable URLs (NFR-006), and are
built to the cache — **not** committed to the data repo (Principle 1).

## 5. The cheapest read surface needs NO plugin (Scenario 6; FR-012)

```bash
curl -H 'Accept: text/markdown' http://localhost:3000/jobs/robotics-engineer
curl http://localhost:3000/jobs/robotics-engineer.md
```

**Verify**: clean Markdown is returned **without any protocol plugin** for that surface — it is
a projection of the same plan (`agent-markdown`), not a contribution.

## 6. Prove cache cross-warming (NFR-004)

Issue the human `GET` first (cold), then the agent `tools/call` for the same intent. **Verify**:
the second request is a cache **HIT** that skips the Agent entirely; the two cache keys differ
in **one** field, `audience` (§42 p. 106). Reverse the order — same result. A plan paid for
once serves both audiences.

## 7. Add GraphQL later, disturb nothing (Scenario 5; FR-007, FR-009)

```text
~/acme $ 0
> expose a graphql endpoint for the same content
  + 0 add @ever-zero/proto-graphql        # contributes to /graphql alongside REST + MCP
  + ever.yml: extensions += graphql
  + built N GraphQL types + resolvers from the data schema (Pothos)
  + /graphql live (yoga) · /api (REST) + /mcp unchanged
```

**Verify** (coexistence test): `/graphql` serves types/resolvers generated from the **same**
data definition; `/api`, the MCP server, and `/llms.txt` are byte-for-byte **unchanged**
(FR-009). No resolver was hand-written (§74.1).

## 7b. Enable the MCP-Apps interactive surface (Scenario 7; FR-019, FR-020)

```yaml
# ever.yml — the fourth agent projection, a POST-MVP extension selected by token
extensions:
  - mcp-apps        # @ever-zero/proto-mcp-apps — the ui:// (text/html;profile=mcp-app) projection
```

Request the interactive UI for the same resource from an agent host. **Verify**: Ever Zero lowers
the **same** UI plan to a self-contained `ui://` (`text/html;profile=mcp-app`, SEP-1865) bundle
that is **inert** (no ambient authority / no client-eval); tools are wired via `_meta.ui`
(default visibility `["model","app"]`) and a **mutating** tool requires `"app"` + host approval
(an un-elevated mutation is refused, never silently executed); `_meta.ui.csp` allow-lists are
derived fail-closed from the grounded data versions. Ever Zero renders **no** iframe on its own
human path — the foreign host owns the iframe sandbox (no-iframe rule scoped to human output,
§9.4). The human projection of the same plan is **unchanged** by installing this plugin. Detail
in [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md).

## 8. Remove/disable a plugin, leave the rest intact (Scenario 7; FR-009)

Delete `proto-mcp` from `ever.yml`. **Verify**: the MCP surface is **absent** (not
partially wired — Edge Case), and REST + llms.txt + GraphQL are unaffected.

## 9. Schema change propagates everywhere (Scenario 8; FR-002, FR-015)

Add a `location` field to `jobs`. Regenerate. **Verify**: REST routes/OpenAPI, MCP
tools/resources, and (if present) GraphQL types/resolvers **all** reflect the new field — you
edited **no** per-protocol artifact by hand.

## 10. Conflict surfacing (Edge Case; FR-017)

Install a second plugin that also claims `/api`. **Verify**: registration **fails
deterministically** with a `ConflictReport` naming both claimants — never a silent merge.

## 11. The bi-modal proof as an acceptance artifact (FR-018)

Run the proof harness: a single human `GET /jobs?team=robotics` and a single agent
`tools/call list_jobs{team:"robotics"}` traced through the pipeline, asserting they converge on
one **intent / grounding / data-version / cache-key family / plan** and diverge only at the
last lowering. This is the **acceptance proof** that REST + MCP + llms.txt sit on one pipeline
(§42 / §65.1; §44 M4).

---

## Done-when (maps to the spec's Review & Acceptance Checklist)

- [ ] All three day-0 surfaces serve from one data definition, no hand-written per-protocol artifact
- [ ] MCP `tools/call` and the equivalent human request resolve to the same intent; differ only at projection
- [ ] Every page reachable as Markdown via content negotiation with no protocol plugin
- [ ] GraphQL addable later from the same definition without disturbing REST/MCP/llms.txt
- [ ] Each surface is a swappable `proto-*` plugin on `ProtocolPoint`; core has no protocol-vendor dep
- [ ] Add/remove/disable any plugin leaves the others unchanged; path conflicts surfaced deterministically
- [ ] All surfaces validate inbound args and reject non-conforming requests
- [ ] All output grounded, provenanced, injection-safe
- [ ] Agent and human requests warm each other in the cache (keys differ essentially in audience)
- [ ] Projections deterministic for fixed (intent, data-version, seed)
- [ ] MCP-Apps served as the fourth agent projection (`@ever-zero/proto-mcp-apps`, `ui://`
      `text/html;profile=mcp-app`), inert bundle, mutating tools gated on `_meta.ui` `"app"` +
      host approval; Ever Zero renders **no** iframe on its own human path (the host owns the
      sandbox; no-iframe rule scoped to human output, §9.4)
- [ ] Bi-modal proof demonstrable as an acceptance artifact
