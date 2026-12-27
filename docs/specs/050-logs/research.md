# Phase 0 — Research: Logs view (a queryable, provenance-rich log surface for a project)

**Feature**: `050-logs` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design doc (§15.2 provenance-rich traces, §76.2 the structural
`GenerationTrace`/`Span`/`ProvenanceKeys` model + the token-selected exporter, §7 render tiers, §62
deployment/env, §67 the dashboard-as-Ever Zero-app + the token-gated relay, §37/§48 one provider per ref)
and the design. Nothing is invented. The
headline finding the whole feature answers: **there is no log STORE and no query surface today** —
console output is an ephemeral byte relay, `DeployTargetOps.logs()` is implemented only by a test
fake, `ObservabilityContribution.emit` takes an untyped bag, and the rich trace model lives only in
`apps/e2e`.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. Entry shape — `LogEntry` EXTENDS `RenderTrace`, don't reinvent

**Decision:** The canonical `LogEntry` re-states the six `RenderTrace` fields verbatim
(`requestId`/`route`/`tier`/`cacheHit`/`provenance`/`timestamp`, from `apps/cli/src/ops/contracts.ts:36`)
and WIDENS them with exactly the three filter dimensions a Logs page needs and `RenderTrace` lacks —
`level` (`debug|info|warn|error`), `source` (`request|build|runtime|console`), and optional
`deploymentId` (plus optional `env`) — and an optional richer payload (`message`, the reused
`ProvenanceKeys` replay recipe, primitive `attributes`). A bare `RenderTrace` is a structural PREFIX
of a `LogEntry`; `logEntryFromRenderTrace(t)` lifts one with no field loss, stamping `level: 'info'`
+ `source: 'request'`.

**Rationale:** The design is explicit: "Base the structured entry on
`RenderTrace` … and the richer `GenerationTrace`/`ProvenanceKeys`/`Span` in `apps/e2e/src/otel`. Add
the missing dimensions a Logs page filters on: `level`, `deploymentId`, `timestamp` (RenderTrace
already has `requestId`/`route`/`timestamp`/`provenance`/`tier`/`cacheHit`)." §15.2 names `RenderTrace`
the provenance-rich trace, strictly richer than a bare host log line (Principle 5). Extending it (rather than
a parallel type) keeps the existing `0 logs` path feeding the store with no loss — the repo rule is
"improve additively, never remove."

**Alternatives considered:**
- *A fresh `Log` type unrelated to `RenderTrace`* — rejected: forks the contract, loses the
  no-loss lift, and re-invents provenance the design says to reuse.
- *Put `level`/`source` on `RenderTrace` itself* — rejected: `RenderTrace` is the vendored 034
  contract a deploy target implements; widening it there would ripple into every target. The new
  fields belong on the new `LogEntry` subtype, with a pure lift.

---

## D2. `LogEvent` TIGHTENS the open `Event` for the logs path — without narrowing it

**Decision:** Define a typed `LogEvent` that is ASSIGNABLE to the open
`ObservabilityContribution.Event` (`Record<string, unknown>`, `packages/core/src/lifecycle/index.ts:238`)
— it carries a `kind: 'log'` discriminant + `level`/`source`/`at` + correlation keys, and keeps an
index signature so it remains structurally an `Event`. A logs sink narrows an arbitrary incoming
`Event` to a `LogEvent` via `isLogEvent(e)`, normalises it to a `LogEntry`, and persists it; a non-log
`Event` is ignored. The open `Event` and `ObservabilityContribution.emit`'s signature are UNCHANGED.

**Rationale:** "Tighten `Event` from `Record<string, unknown>` to a structured
`LogEvent` (level/ts/ns/requestId/deploymentId) for the Logs path." The runtime ALREADY fires
structured-ish step events through `makeEmit`/`emitStep` (`runtime/src/materialize/observe.ts` stamps
`{ ns:'materialize', step, target, at, ... }`) and `makeChannelEmit`/`emitChannelStep`
(`runtime/src/channels/observe.ts`) — a logs sink is naturally an `ObservabilityContribution` on
`ObservabilityPoint` (`packages/plugin/src/points.ts:75`) that recognises these. Narrowing the
PARAMETER of `emit` would be a breaking change; a subtype the sink recognises is additive (NFR-010,
Principle 8).

**Alternatives considered:**
- *Change `emit(event: Event)` to `emit(event: LogEvent)`* — rejected: narrows a public API; the
  `observe` phase carries many event shapes, not only logs.
- *A separate `LogPoint` extension point* — rejected: the design says the logs sink IS an
  observability contribution; a parallel point duplicates the parallel-`observe` plumbing for no gain.

---

## D3. `LogsProvider` (`query`/`tail`) generalises `DeployTargetOps.logs(opts)`

**Decision:** Define `LogsProvider { query(q: LogQuery): Promise<LogEntry[]>; tail(q: LogQuery):
AsyncIterable<LogEntry> }`, resolved once at boot under `LogsProviderRef = defineToken<LogsProvider>('ever.logs')`.
`LogQuery` = `{ project?; deployment?; level?; source?; since?; until?; follow?; limit? }` — a strict
SUPERSET of the existing `logs(opts: { follow?; deployment?; json? })` (`contracts.ts:85`), so the
legacy `DeployTargetOps.logs()` stays assignable and the existing `0 logs` verb is widened, not
replaced. `query` is the one-shot newest-first drain; `tail` is the live async-iterable.

**Rationale:** "`logs(opts)` … is already the intended tail/stream contract; a
`LogsProvider` should generalize its `opts` to `{ project?; deployment?; level?; source?; since?;
until?; follow? }` and is resolved by token like every other provider." This mirrors spec 049's
`DeploymentsProvider` exactly (read-first `list`/`get` under `DeploymentsProviderRef = 'ever.deployments'`),
so the two interlock. §37/§48: one provider per ref, resolved at boot (Principle 8/9).

**Alternatives considered:**
- *Only widen `DeployTargetOps.logs()` in place* — rejected: a Logs page should not require a deploy
  target; `LogsProvider` is the home so a local store (no deploy target) still serves the page. The
  widened `logs()` remains as a legacy bridge.
- *A synchronous `query` returning an array* — rejected: a store read is async (file/network); the
  `AsyncIterable` tail matches the existing `logs()` return shape.

---

## D4. The store behind the exporter seam — `QueryableSpanExporter` + the `otel:log-store` token

**Decision:** A persistent, queryable log store is a `QueryableSpanExporter extends SpanExporter`
(`apps/e2e/src/otel/contribution.ts:36`) — it KEEPS `export(trace)` and ADDS `query(filter):
Promise<LogEntry[]>`, so one object is the store's write + read side. It is selected by the existing
`ever.yml` `observability.exporter` token via `selectSpanExporter` (`exporter.ts`), with a new
`otel:log-store` token added to the table as the additive sibling of `otel:in-memory`/`otel:otlp`/`none`.
The shipped default is a dependency-free local store writing a byte/row-bounded
`ever.output/logs.jsonl` index (the additive sibling of `manifest.json` / the 049 deployments index).
Crucially, this local store is **DEFAULT-ON** (FR-026): when the logs plugin is present and NO token is
set, `selectSpanExporter` resolves the local store rather than `none`, so a fresh `0 ui` → `/logs` shows
the project's OWN dev render-traces + runtime step-events with zero config (those events already fire
on the render/runtime path; an opt-in token would have left the page empty). `observability.exporter:
none` stays the explicit opt-out, and any explicitly-set token always wins over the default (additive,
NFR-010). Retention window + ownership (provider-owned host store vs core-owned local) is **[NEEDS
CLARIFICATION — FR-014]**, routed to Governance behind this seam.

**Rationale:** "A persistent, queryable exporter (the Logs store) drops in behind this
seam exactly like `InMemorySpanExporter`/`OtlpHttpSpanExporter` — add a `query(filters)` method
alongside `export()`," chosen by `ever.yml` `observability.exporter` (P8/P9, §76.2). `selectSpanExporter`
already returns the exporter chosen by a vendor-neutral `otel:`-namespaced token and throws
`OtelExporterPendingError` on a typo — the precedent for a token-selected store. The local
`logs.jsonl` mirrors the existing creds-free, deterministic `InMemorySpanExporter` posture (no network,
no extra dep) and is never committed to the data repo (Principle 1).

**Alternatives considered:**
- *A standalone `LogStore` interface unrelated to `SpanExporter`* — rejected: the design says to
  extend the exporter seam so the store rides the existing token selection; a parallel store needs
  parallel selection plumbing.
- *Reuse the relay `scrollback` as the store* — rejected: it is in-memory, byte-bounded (64 KiB),
  per-process, and reclaimed on session end — explicitly NOT a store.
- *Keep the local store OPT-IN (require `observability.exporter: otel:log-store`)* — rejected (FR-026):
  the default `none` makes a fresh `/logs` empty even though render-traces + runtime step-events are
  already being fired, so the page looks broken with zero config. Defaulting-on the local
  `ever.output/logs.jsonl` store when the plugin is present (with `none` as the explicit opt-out) makes
  the page show real data out of the box, while keeping every explicit token authoritative.

---

## D5. Live-tail transport — a `log` relay frame appended to the union

**Decision:** Append a new `LogFrame { kind: 'log'; data: string }` to the relay frame union (the live
transport), carrying a `LogEntry` JSON in `data` (optionally base64-over-JSON, matching the console
codec), with a `LogFrameCodec` (`encode`/`decode`, `decode` returns `null` on malformed). The five
existing kinds (`stdout`/`stdin`/`resize`/`exit`/`error`) are UNCHANGED; a consumer that does not
understand `log` drops it. The browser renders these into the 048 `LogStreamNode` DOM mount over the
token-gated loopback socket — never an iframe.

**Rationale:** "add a new frame kind (e.g. `log`) to the discriminated union (the
`data` base64 codec is the documented swap point), OR stream `RenderTrace`/`LogEvent` JSON over the
same `wss://<base>/<id>` attach + `POST /<id>/publish` legs." The relay-frame header itself notes "a
future binary transport can swap the codec without changing the frame *kinds*." Reusing the deployed,
token-gated relay (§67) avoids inventing parallel transport (Principle 6/9).

**Alternatives considered:**
- *A new dedicated logs WebSocket service* — rejected: duplicates the durable, token-gated relay the design says to reuse; more attack surface, more infra.
- *Server-Sent Events* — rejected: the relay is the established bidirectional, token-gated transport;
  SSE forks the auth/gate story for no benefit (the tail is read-only but reuse beats a second path).

---

## D6. The Logs page on the 048 surface — cached table + live-on-follow

**Decision:** The Logs view is an 048 `DashboardPage` at the stable route `/logs`, CONTRIBUTED through
the 048 `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from
`@ever-zero/plugin-logs`'s `register(reg)` as `{ plugin: '@ever-zero/plugin-logs', pages: [LogsPage] }`, folded
into the 048 `DashboardPageRegistry` AFTER the built-ins with `nav: { group: 'Observability', label:
'Logs' }` — so a user running `0 ui` actually ROUTES to `/logs`, SEES it in the composed nav (048
FR-033), and `GET /_ever/api/v1/pages` lists it (048 FR-024). It resolves its `LogsProvider` through
the 048 `ctx.resolve(LogsProviderRef)` / `PageDataResolver` seam — run immediately before
`project(ctx)` under the plugin's least-privilege grant (048 FR-032) — NOT from the whole-workspace
`ctx.data`, since the framework's logs data does not live in `ctx.data`. It projects that provider's
data into 048 IR nodes: a `TableNode` of entries (columns: time/level/source/route/deployment/message)
+ filter affordances, and — ONLY when `follow` is requested — a `LogStreamNode` live mount. The default
view is cache `tier: 'cached'` (a `query` derivation); the live tail is `tier: 'live'`. Filter chips
parse TOTALLY from the query string (unknown level/source or unparseable time bound is dropped, never
an error). When `ctx.resolve(LogsProviderRef)` is unbound it returns `undefined` and the page renders
its HONEST EMPTY STATE via the 048 `table.emptyText`, never a hard "not provisioned" error. The same
`RenderedView`/entries project to an agent JSON view via 048's `ui-json-api` (bi-modal).

**Rationale:** The design ("Add `…/logs`; none exists today") + spec 048, which already defines
`DashboardPage`, `TableNode` ("the shared tabular kind so 049–053 do not each invent one"), and
`LogStreamNode` ("the shared mount for a deploy-logs view (049) / build-logs (052) … MUST NOT be an
iframe — Principle 6 … `tier` of the hosting page MUST be `'live'`"). §67: the dashboard renders as a
Ever Zero app over the same tiers/cache (Principles 1/2/4). The Logs page is the canonical first consumer
the 048 contract names.

**Alternatives considered:**
- *A bespoke React/Next logs page* — rejected by Principles 1/2 and the 019/048 precedent: the page
  is projected from data, no UI code in any repo.
- *Always-live (no cached table)* — rejected by Principle 4: most views are cache-first; the live
  tail is the earned exception (FR-024).
- *Build the `LogsPage` IR but register it inside `@ever-zero/plugin-ui`'s `serve.ts` (or only expose a
  builder)* — rejected (FR-027 / 048 FR-003): the page must be CONTRIBUTED through the `UiSurfacePoint`
  from `@ever-zero/plugin-logs` so it routes + appears in the nav with no core edit; an IR builder that is
  never registered would not route in `0 ui` nor list in `…/pages`.
- *Read entries off the whole-workspace `ctx.data`* — rejected (048 FR-032): the framework's logs data
  is not part of `ctx.data`; the page must resolve ITS provider via `ctx.resolve(LogsProviderRef)` and
  degrade to `table.emptyText` when unbound, exactly the seam 048 defines for contributed pages.

---

## D7. The correlation join key (the load-bearing clarification)

**Decision:** `requestId` is the canonical join key on `LogEntry` linking a console frame, a render
trace, and a deployment. The console-frame producer stamps a `requestId` when it relays a chunk into
the store (the wire `RelayFrame` itself stays unchanged — the stamp happens at the sink, not on the
frame). An entry without a `requestId` is valid but un-joinable. Carrying a deployment-correlation key
ONTO the relay frame is the remaining seam. This is **[NEEDS CLARIFICATION — FR-018]**, routed to
Governance.

**Rationale:** "No correlation between console frames, render traces, and deployment
ids. `RelayFrame` has no `requestId`/`route`; `RenderTrace` has both but no link to a console session;
sessions are keyed by `sessionId`, deployments by render `id` — no join key." `RenderTrace` already
carries `requestId` (`contracts.ts:37`), and the OTel model correlates a whole `GenerationTrace` by a
shared provenance triple (`spans.ts` `correlationIssues`/`isCorrelated`) — so `requestId` is the
natural, existing key to standardise on without inventing a new identifier.

**Alternatives considered:**
- *A new opaque `correlationId`* — rejected: `requestId` already exists on the richest entry type;
  inventing a parallel id fragments correlation further.
- *Key on `sessionId` (the console's id)* — rejected: render traces and deployments have no
  `sessionId`; it would link only console entries to each other.

---

## D8. stdout/stderr level inference + secret masking

**Decision:** A `LogLevelInference` seam resolves a console chunk's level because stdout and stderr
are merged into one byte stream today. The default classifier maps a KNOWN `stderr` → `warn` and
`stdout` → `info`; an UNKNOWN (merged) stream → `info`; it NEVER manufactures `error` by scanning the
message text for keywords. Separately, the logs sink applies best-effort MASKING of token-shaped
values in `message`/`attributes` before persisting (the value becomes a redacted placeholder). The
stderr→warn-vs-error mapping + whether the PTY stream can be split is **[NEEDS CLARIFICATION —
FR-010]**; reject-vs-mask for secrets is **[NEEDS CLARIFICATION — FR-016]**.

**Rationale:** "stdout vs stderr is lost. `session-host.ts` and `pty.ts` merge stderr
into the same byte stream as stdout — there is no level/severity dimension on console output."
Principle 5 forbids hallucinated facts — manufacturing `error` from text matching would invent a
severity the system does not actually know. Principle 9 / NFR-004 forbids a secret value in a log.

**Alternatives considered:**
- *Keyword-scan the message to assign a level* — rejected: invents a severity (Principle 5); a chunk
  containing the word "error" is not necessarily an error line.
- *Drop console entries entirely from the store* — rejected: the design names `console` as one of
  the four sources the page filters on; dropping it defeats the live-tail of an agent session.

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The platform all-projects Logs view + durable host store + Prisma `Log` model** — the platform consumes the framework's `LogsProvider`/`LogEntry`/`/logs` page and adds
  multi-tenant orchestration + an org-scoped access predicate around the SAME shapes. The platform's
  Sentry/Logtail/BetterStack wiring is INFRA logging the app
  cannot query back — the framework store is its own, separate surface.
- **The production log-store backend** behind the `QueryableSpanExporter` seam (a hosted time-series/
  object store + retention/billing) — provider-owned; this spec ships only the seam + the local
  `logs.jsonl` default.
- **The `Deployment` model + deployments store** (spec 049) — referenced only for `deploymentId`/`env`.
- **The 048 page registration + IR catalog + `ui-json-api`** — consumed, not defined.
- **The console PTY relay server + the existing frame kinds** — only a `log` kind is appended.

---

## Known gaps / follow-ups

These are the genuine doc gaps, each behind a documented seam (see spec.md Clarifications), routed to
Governance:

1. **FR-014 — retention + store ownership.** Shipped default: a byte/row-bounded local
   `ever.output/logs.jsonl`, DEFAULT-ON when the plugin is present + no token is set (FR-026, `none` the
   explicit opt-out); the `QueryableSpanExporter` seam is the swap to a hosted store.
2. **FR-010 — stderr level + PTY split.** Shipped default: stderr→`warn`, stdout→`info`, merged→`info`,
   never fabricate `error`; the seam admits a future split-PTY producer.
3. **FR-018 — the correlation join key.** Shipped default: `requestId` on `LogEntry`, stamped by the
   console sink; carrying a deployment key onto the relay frame is the open seam.
4. **FR-016 — secret-in-log handling.** Shipped default: best-effort mask at the sink; a store MAY
   upgrade to reject.
5. **FR-009 — attribute value cap + inverted `since > until` window.** Shipped default: a generous
   per-attribute cap with tail-truncation; an inverted/unparseable bound is dropped (the window
   widens), never throws (FR-025 totality).
