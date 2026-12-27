# Implementation Plan: Logs view (a queryable, provenance-rich log surface for a project)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the framework-side Logs seams + the `/logs` dashboard page. Concretely: a canonical
> `LogEntry` (the existing `RenderTrace` WIDENED with `level`/`source`/`deploymentId`), a typed
> `LogEvent` (a subtype that TIGHTENS the open `ObservabilityContribution.Event` for the logs path),
> a `LogsProvider` resolved under `LogsProviderRef = 'ever.logs'` (`query`/`tail`, generalising
> `DeployTargetOps.logs(opts)`), a `QueryableSpanExporter` (the existing `SpanExporter` WIDENED with
> `query`, selected by the `ever.yml` `otel:log-store` token), a `log` relay frame appended to the
> frame union for live tail, and a Logs `DashboardPage` at `/logs` built from the 048 `table` +
> `log-stream` + filter node kinds. OUT of scope (separate work / separate repo): the platform's
> all-projects Logs view + durable host store + Prisma model; the production
> log-store backend behind the exporter seam; the `Deployment` model (spec 049); the 048 page-
> registration + IR catalog + `ui-json-api` (consumed, not defined); the console PTY relay server +
> the existing frame kinds (only a `log` kind is appended). Everything traces to the design doc
> (§15.2, §76.2, §7, §62, §67, §37/§48) and the design;
> nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | CLAUDE.md baseline; Constitution Principle 12 (one TS runtime). The seams are normal `@ever-zero/*` package types — no new runtime. |
| Canonical entry shape | **`LogEntry` EXTENDS `RenderTrace`** (`apps/cli/src/ops/contracts.ts:36`) with `level`/`source`/`deploymentId`/`env` + optional `message`/`replay`/`attributes` | "Base the structured entry on `RenderTrace` … add the missing dimensions a Logs page filters on." §15.2: `RenderTrace` is the intended provenance-rich entry. Additive — a `RenderTrace` is a `LogEntry` prefix (NFR-010). |
| Replay provenance | **REUSE `ProvenanceKeys`** (`apps/e2e/src/otel/provenance.ts`) on a build/runtime entry | The design + §76.2: the replay recipe (intent·dataVersion·seed·model/kit/cache) already exists; do NOT reinvent it. The contract re-declares it opaquely (vendorable) with the same field names so the real Zod type drops in. |
| Collection seam | **`LogEvent` TIGHTENS `ObservabilityContribution.Event`** (`packages/core/src/lifecycle/index.ts:238`) for the logs path | the runtime already fires `{ ns, step, target, at, ... }` step events via `makeEmit`/`emitStep` + `makeChannelEmit`/`emitChannelStep`; a logs sink subscribes and narrows. `Event` stays an open `Record<string, unknown>` (additive — `emit` is not narrowed). |
| Query/tail contract | **`LogsProvider` (`query`/`tail`) under `LogsProviderRef = 'ever.logs'`**, generalising `DeployTargetOps.logs(opts)` (`contracts.ts:85`) | `logs(opts)` is already the intended tail/stream contract; generalise its `opts` to a rich `LogQuery` resolved by token like every provider (§37/§48). `LogQuery` supersets `{ follow?, deployment?, json? }` (additive). |
| Store / exporter seam | **`QueryableSpanExporter extends SpanExporter`** (`apps/e2e/src/otel/contribution.ts:36`) with `query(filter)`, selected by `ever.yml` `observability.exporter: otel:log-store`; **DEFAULT-ON to the local `ever.output/logs.jsonl` store when the plugin is present and no token is set** (FR-026) | "A persistent, queryable exporter drops in behind this seam exactly like `InMemorySpanExporter`/`OtlpHttpSpanExporter` — add a `query(filters)` method alongside `export()`," chosen by the existing `selectSpanExporter` token (P8/P9, §76.2). The default-on makes a fresh `/logs` non-empty with zero config (the render-trace + runtime step-events already fire); `none` stays the explicit opt-out, an explicit token always wins. |
| Live-tail transport | **A `log` relay frame APPENDED to the frame union**, carrying `LogEntry` JSON over the token-gated attach/publish legs | "add a new frame kind (`log`) to the discriminated union … the base64 `data` codec is the documented swap point." §67: the token-gated loopback relay. Five existing kinds unchanged (additive). |
| UI page | **A Logs `DashboardPage` at `/logs`** CONTRIBUTED through the 048 `UiSurfacePoint` (`{ plugin: '@ever-zero/plugin-logs', pages: [LogsPage] }`, registered after the built-ins, with `nav: { group: 'Observability', label: 'Logs' }`), resolving its data via `ctx.resolve(LogsProviderRef)` / the 048 `PageDataResolver`, using 048 `TableNode` + `LogStreamNode` + filter nodes, returning a 019 `RenderedView` | The design + spec 048: 048 already defines `UiSurfacePoint`/`DashboardPage`/`TableNode`/`LogStreamNode` ("the shared mount for a deploy-logs view (049) / build-logs (052)") + the `ctx.resolve`/`PageDataResolver` seam (048 FR-032) — the Logs page is the canonical consumer. §67: rendered as an Ever Zero app over the same tiers/cache; `0 ui` ROUTES + SHOWS it in the nav, `…/pages` lists it (048 FR-024/FR-033). The page resolves ITS provider (not `ctx.data`) and degrades to `table.emptyText` when unbound (FR-027). |
| Cache / tiers | **`tier: 'cached'` for the table/filter view; `'live'` only when following** | Constitution Principle 4 + 019 FR-019: a `query` derivation is a cached view; the live `log-stream` tail is the earned `'live'` exception. The `query` path never touches a model (NFR-008). |
| Config format | **`ever.yml` `observability.exporter` token** (declarative) | Constitution Principle 1 + the existing `selectSpanExporter` token contract (`exporter.ts`). `otel:log-store` is the additive sibling of `otel:in-memory`/`otel:otlp`/`none`. |
| Safety | **Inert log content + no-secret-in-log + no iframe** | Constitution Principles 5/6/9: log `message`/`attributes` render inert (never executed, never an iframe); secrets by name only; the level-inference seam never fabricates a severity (no hallucinated facts). |
| Testing | **Vitest** (contract + unit + integration: the lift adapters, the provider over a fixture store, the page projection, the frame codec) | CLAUDE.md: vitest everywhere; creds-free, no network. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (peer, `workspace:*`) — owns `ObservabilityContribution`/`Event` (the seam `LogEvent` tightens) and the lifecycle types; the contract re-states them opaquely so the package substitutes the real types (Principle 8).
- `@ever-zero/plugin` (direct, `workspace:*`) — owns `defineToken` (for `LogsProviderRef`), `ObservabilityPoint`/`CommandPoint` (the logs sink + the widened `0 logs` verb contribute here), and the provider-ref machinery (feature 001).
- The 048 surface package (`@ever-zero/plugin-ui`'s `render/kit/catalog.ts` + the 048 `ui-surface` additions) — owns `UiSurfacePoint`/`DashboardPageRegistry`/`DashboardPage`/`TableNode`/`LogStreamNode`/`PageContext` (incl. `ctx.resolve` + the `PageDataResolver` seam, 048 FR-032)/`RenderedView`; the Logs page is CONTRIBUTED through `UiSurfacePoint` from `@ever-zero/plugin-logs`'s `register(reg)` (after the built-ins, with `nav` metadata) and resolves its `LogsProvider` via `ctx.resolve(LogsProviderRef)` — consumed, not forked.
- The 049 `Deployment` shape — referenced only for the `deploymentId`/`env` correlation fields (no dependency on the deployments store).
- `apps/cli/src/ops/contracts.ts` (vendored 034 contract) — the `RenderTrace`/`DeployTargetOps.logs()` shapes the entry + query GENERALISE; the widened `0 logs` flags line up against it.

**The plan deliberately does NOT depend on:** the hosted platform, Postgres/Prisma, any time-series/object-store vendor, Sentry/Logtail/BetterStack (the platform's infra logging — the app cannot query those back; the framework store is its own), `@trigger.dev/*`, or any auth/host vendor. The production log-store backend stays behind the `QueryableSpanExporter` seam; the shipped default is a dependency-free local `ever.output/logs.jsonl` store. No iframe, ever.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001: the Logs page is projected from store data + the package's 048 IR nodes — no page/component/style code in any data repo; log entries are facts (timestamps/levels/provenance), `ever.yml` selection stays declarative. The local store writes `ever.output/logs.jsonl` (NEVER committed to the data repo, like `manifest.json`). |
| 2 | Agent is the request handler | **PASS** | FR-022: `/logs` renders at request time from store data over the same tiers/cache (§67), as an Ever Zero app — not a build-time-generated page. |
| 3 | Probabilistic planning, deterministic output | **PASS** | The page projection is pure + deterministic for a fixed `(filter, store snapshot)` (FR-024); entries are primitive-valued + diffable (FR-009); reading logs involves no model output at all. |
| 4 | Cache-first: inference is the exception | **PASS** | FR-021/NFR-008: the `query` path reads the persisted store and never touches a model; the default view is `'cached'`, the live tail is the earned `'live'` exception (FR-024). |
| 5 | No hallucinated facts — everything grounded | **PASS** | NFR-002: every entry carries provenance; the level-inference seam MUST NOT fabricate a severity from message text; log content is surfaced inert and never executed (FR-017) — the design's anti-injection rule. |
| 6 | Sandboxed execution — no iframes ever | **PASS** | FR-023/NFR-006: the live tail mounts into the 048 `LogStreamNode` (a DOM stream over a token-gated loopback socket), explicitly NOT an iframe; log content is inert text. |
| 7 | One source, every audience — bi-modal | **PASS** | FR-007/NFR-003: one `LogEntry`/page projects to a human table AND an agent JSON view (via 048 `ui-json-api`) from one definition. |
| 8 | Everything swappable except the substrate | **PASS** | FR-011/FR-014: the store/provider sit behind `LogsProviderRef` + the token-selected `QueryableSpanExporter` seam — swappable (local default / hosted) without touching the page or CLI. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | FR-020: the provider resolves at boot by token under least privilege; the logs sink is an `ObservabilityPoint` contribution; secrets stay by-name and never land in a log (NFR-004). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The self-improvement loop is `packages/runtime` (feature 013), not this feature. Logs are an observe-side read surface; they feed signals but do not auto-modify the site. |
| 11 | Stable, crawlable URLs | **PASS (scoped)** | NFR-009: `/logs` is a stable, shareable route with filter state in the query string. Like the other dashboard pages it is a local/authenticated tool, so public crawl/index does not apply the way it does to public sites (scoped, per the 019/048 precedent). |
| 12 | TypeScript first; one spec across languages | **PASS** | TS-only seams in the Apache-2.0 framework repo; no Python/Rust scope; the contract is the authoritative shape the platform consumes. |

**Violations / gates:** No principle is violated. The five `[NEEDS CLARIFICATION]` items (retention/ownership, stderr→warn/error + PTY-split, the correlation join key, secret-in-log handling, attribute cap / inverted window) are open questions routed to Governance, each with a shipped/MVP default behind a documented seam — not constitutional conflicts. The single load-bearing risk is the **correlation join key** (FR-018): without it the page cannot link a console frame, a render trace, and a deployment, which is the design's GAP 8.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The seams live next to the surfaces they extend (the OTel exporter in `apps/e2e/src/otel`, the dashboard page in the 048 UI surface, the CLI verb in `apps/cli`).

```
docs/specs/050-logs/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    log-entry.ts                 # LogEntry (RenderTrace WIDENED) + LogLevel/LogSource + LogEvent + LogLevelInference + lift adapters
    logs-provider.ts             # LogsProvider + LogsProviderRef('ever.logs') + LogQuery + QueryableSpanExporter + LogFrame + the widened 0 logs verb
    logs-page.ts                 # the Logs DashboardPage (048 table + log-stream + filters) + LogsFilter + projections

# Implemented later by other agents (NOT created by this spec package):
packages/plugins/logs/           # @ever-zero/plugin-logs — the optional logs store + sink + provider (NEW package)
  src/
    log-entry.ts                 # the canonical LogEntry + LogLevel/LogSource + LogEvent + logEntryFromRenderTrace/fromEvent
    level-inference.ts           # the default LogLevelInference (stderr→warn / stdout→info / merged→info; never fabricate error)
    provider.ts                  # the LogsProvider over the store; resolves under LogsProviderRef('ever.logs')
    store/
      queryable-exporter.ts      # QueryableSpanExporter (extends SpanExporter; export()+query()) — the store's write+read side
      local-store.ts             # the dependency-free default: a byte/row-bounded ever.output/logs.jsonl index
      select.ts                  # add 'otel:log-store' to the token table behind selectSpanExporter (additive)
    sink.ts                      # the ObservabilityPoint contribution: narrow Event→LogEvent (isLogEvent), normalise, persist
    relay/
      log-frame.ts               # the 'log' frame kind + LogFrameCodec (appended to the union; base64-over-JSON default)
    verb/
      logs-flags.ts              # the widened 0 logs flags (--level/--source/--since/--until/--project/--limit)
  test/
    log-entry.contract.test.ts   # RenderTrace-prefix + LogEvent-assignable + lift-no-loss
    level-inference.test.ts      # conservative default; never-fabricate-error
    provider.test.ts             # query/tail over a fixture store; empty-is-ok; not-configured
    queryable-exporter.test.ts   # export()+query(); token selection; SpanExporter still assignable
    log-frame.test.ts            # appended kind; unknown-kind dropped; codec round-trip + malformed→null
    sink.test.ts                 # Event→LogEvent narrowing; non-log Event ignored; no secret persisted

packages/plugins/ui/             # the 048 surface package — the Logs page registers here (consumed)
  src/surfaces/logs/
    logs-page.ts                 # the LogsPage (DashboardPage at /logs) + parseLogsFilter + projectLogTable
  test/
    logs-page.test.ts            # /logs render; cached default + live-on-follow; no-iframe; degrade-clean

apps/cli/src/commands/
  logs.ts                        # WIDEN the existing 0 logs verb with the new filter flags (additive)

# NOT created here (separate repo / separate feature — boundary made explicit):
#   the hosted platform: the all-projects Logs route + durable host store + Prisma Log model — OUT OF SCOPE
#   the production log-store backend behind the QueryableSpanExporter seam — provider-owned, OUT OF SCOPE
#   the Deployment model + deployments store — spec 049
#   the 048 DashboardPage registration + IR catalog + ui-json-api — spec 048 (consumed)
```

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §15.2/§76.2/§7/§62/§67/§37/§48):

1. **Entry shape — extend `RenderTrace`, don't reinvent.** The exact widened `LogEntry` fields, why `level`/`source`/`deploymentId` are the missing three, and how a bare `RenderTrace` lifts with no loss.
2. **`LogEvent` tightening without narrowing.** How a typed subtype rides the open `Event` so the logs sink narrows on `ObservabilityPoint` while `emit` stays `Record<string, unknown>`.
3. **`LogsProvider` generalising `logs(opts)`.** The `LogQuery` superset, the `query`/`tail` split, and resolution under `LogsProviderRef = 'ever.logs'`.
4. **The store behind the exporter seam.** `QueryableSpanExporter` = `SpanExporter` + `query`; selection via the existing `selectSpanExporter` token table (`otel:log-store`); the dependency-free local default + the retention/ownership clarification.
5. **Live-tail transport — the `log` frame.** Appending a kind to the relay union, the base64-over-JSON codec swap point, and the loopback + token gate.
6. **The Logs page on the 048 surface.** Reusing `TableNode` + `LogStreamNode`, the cached-vs-live tier, total filter parsing, the bi-modal agent projection. (spec 048.)
7. **Correlation join key.** Why `requestId` is the chosen key, what the console-frame producer must stamp, and the remaining gap that the relay frame carries no deployment key today. (the load-bearing clarification.)
8. **stdout/stderr level inference + secret masking.** The conservative default that never fabricates a severity, and best-effort masking of token-shaped values. (the secrets rule.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design section + the design finding.

## Phase 1 — Design

- **`data-model.md`** — the entities as TS-ish interfaces with validation rules: `LogEntry` (the `RenderTrace` extension; on-disk `logs.jsonl` line shape), `LogLevel`/`LogSource` (closed ordered sets), `LogEvent` (the `Event` subtype), `LogQuery`, `QueryableSpanExporter` (export+query; the `otel:log-store` token), `LogFrame` (the appended kind), and `LogsPage`/`LogsFilter` — with invariants (RenderTrace-prefix, additive-Event, no-secret-in-entry, conservative-inference, cache-first-query, no-iframe).
- **`contracts/`**:
  - `log-entry.ts` — the canonical `LogEntry` (RenderTrace WIDENED), `LogLevel`/`LogSource`, the reused `ProvenanceKeys`, `LogEvent` (+ `isLogEvent`), `LogLevelInference`, and the pure lift adapters.
  - `logs-provider.ts` — `LogsProvider` + `LogsProviderRef('ever.logs')` + `LogQuery`, the `QueryableSpanExporter` widening + the `otel:log-store` token, the `LogFrame` kind + codec, and the widened `0 logs` verb shape.
  - `logs-page.ts` — the Logs `DashboardPage` at `/logs` using the 048 `TableNode` + `LogStreamNode` + filter nodes, `LogsFilter`, and the projection seams.
- **`quickstart.md`** — how a developer exercises it once built: select `otel:log-store`, generate entries, open `/logs`, filter, follow (live tail, no iframe), run `0 logs --level --source --since`, confirm "not configured" degrades cleanly, confirm no secret is persisted.

## Complexity & Risks

- **The correlation join key (the load-bearing one).** Today a `RelayFrame` has no `requestId`/`route`; a `RenderTrace` has both but no link to a console session; sessions are keyed by `sessionId`, deployments by render `id`. The Logs page's "filter by deployment, see the matching console + render entries" promise needs ONE key. Mitigation: `requestId` is the canonical key on `LogEntry`; the console-frame producer stamps a `requestId` when relaying into the store (the wire frame stays unchanged). Carrying a deployment-correlation key onto the relay frame is the seam left for Governance (FR-018).
- **No store exists today — retention + ownership.** The relay buffers are ephemeral/byte-bounded/per-process and reclaimed on session end. A real store needs retention + an owner. Mitigation: ship a dependency-free byte/row-bounded local `ever.output/logs.jsonl` default behind the `QueryableSpanExporter` seam, DEFAULT-ON when the plugin is present and no token is set (FR-026) so `/logs` is non-empty with zero config (`none` is the explicit opt-out); defer retention window + provider-owned-vs-core-owned to Governance (FR-014).
- **Merged stdout/stderr.** Console output has no level today. Mitigation: the `LogLevelInference` seam — conservative default, never fabricate `error`; a future split-PTY producer supplies the real level (FR-010).
- **Secret leakage into logs.** A `message`/`attributes` value could carry a token. Mitigation: best-effort masking at the sink + the by-name rule; the store MAY upgrade to reject (FR-016, NFR-004).
- **Live-tail back-pressure.** A slow browser consumer must not unbound the buffer. Mitigation: a documented buffer/drop-oldest policy + a byte/row-bounded live buffer like the existing relay scrollback (NFR-007).
- **Open `[NEEDS CLARIFICATION]` routed to Governance:** FR-014 (retention/ownership), FR-010 (stderr level + PTY split), FR-018 (correlation key), FR-016 (secret handling), FR-009 (attribute cap + inverted window). Each has a shipped/MVP default behind a seam (see spec.md Clarifications) — a ruling changes the default without changing callers.

## Progress

- [x] Spec read; all FR/NFR traced to §15.2/§76.2/§7/§62/§67/§37/§48 + the design
- [x] Phase 0 research complete (`research.md`) — 8 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1, 2, 4, 5, 6, 7, 8, 9, 11 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `LogEntry` proven a `RenderTrace` extension (six fields verbatim) + `LogEvent` assignable to the open `Event` — canonical shapes vendored into `@ever-zero/core` `src/logs/` (`packages/plugins/logs/test/log-entry.contract.test.ts`)
- [x] `LogsProvider` (`query`/`tail`) resolves under `LogsProviderRef = 'ever.logs'` (`@ever-zero/plugin` tokens.ts); `LogQuery` supersets `logs(opts)` (`provider.test.ts`, `logs-flags.test.ts`)
- [x] Log store is a `QueryableSpanExporter` (`@ever-zero/plugin-logs` `LocalJsonlLogStore`) selected by the `otel:log-store` token (`selectLogsStore` — the plugin-side sibling of the host's `selectSpanExporter`); DEFAULT-ON to the local `ever.output/logs.jsonl` store when the plugin is present + no token is set (FR-026), `none` an explicit opt-out (`queryable-exporter.test.ts`)
- [x] `log` relay frame appended (self-contained codec in `@ever-zero/plugin-logs` `relay/log-frame.ts` — the relay server itself is out of this repo's scope); unknown kinds dropped; codec round-trips; malformed → `null` (`log-frame.test.ts`)
- [x] `/logs` page is CONTRIBUTED through the 048 `UiSurfacePoint` (after built-ins, with `nav: { group: 'Observability', label: 'Logs' }`), routes + shows in the composed nav + `…/pages` lists it with `plugin: '@ever-zero/plugin-logs'`; resolves `LogsProvider` via `ctx.resolve`/`PageDataResolver` (not `ctx.data`); renders from store data + 048 nodes; cached default + live-on-follow; no iframe; degrades clean to `table.emptyText` (`packages/plugins/ui/src/surfaces/logs/`, `packages/plugins/ui/test/logs-page.test.ts`). NOTE: the 048 request path is synchronous, so the page reads through the shipped provider's ADDITIVE `querySync` facet; an async-only provider degrades honestly (documented seam).
- [x] Log content inert; no secret persisted (best-effort token masking at the store's `append` — `maskLogEntry`); level inference never fabricates a severity (`level-inference.test.ts`, `sink.test.ts`)
- [x] Five `[NEEDS CLARIFICATION]` items carry a shipped/MVP default behind a documented seam; routed to Governance — encoded as: FR-014 retention/ownership → `LocalJsonlLogStore` row-bound drop-oldest behind `QueryableSpanExporter`; FR-010 stderr level → `createDefaultLevelInference` options; FR-018 correlation key → `requestId` on `LogEntry` (the relay frame unchanged); FR-016 secret handling → `maskLogEntry` (mask, store MAY reject); FR-009 attribute cap + inverted window → primitive-only attrs + drop-the-bounds widening in `matchesLogQuery`
