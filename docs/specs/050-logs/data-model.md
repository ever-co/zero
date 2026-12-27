# Data Model — Logs view (a queryable, provenance-rich log surface for a project)

**Feature**: `050-logs` · **Plan**: ./plan.md · **Spec**: ./spec.md

The authoritative validators live in `./contracts/` (`log-entry.ts`, `logs-provider.ts`,
`logs-page.ts`); the package substitutes the real `@ever-zero/*` types for the opaque mirrors the contracts
re-state. The "entities" below are (a) the canonical structured `LogEntry` and its closed dimensions,
(b) the runtime objects the seams hold (the provider, the queryable store/exporter, the relay frame),
and (c) the page projection.

> **Core invariant:** every seam here WIDENS an existing one — `LogEntry` extends `RenderTrace`,
> `LogEvent` subtypes the open `Event`, `QueryableSpanExporter` extends `SpanExporter`, `LogFrame`
> appends to the relay union, `LogQuery` supersets `logs(opts)`. **No existing field, method, frame
> kind, or flag is removed or narrowed** (Principle "improve additively", NFR-010). Log entries are
> FACTS (timestamps/levels/provenance), never executable config (Principle 1); they carry NO secret
> value (Principle 9); they are surfaced INERT (Principle 5/6).

Grounding: §15.2 (`RenderTrace`), §76.2 (`ProvenanceKeys`/`Span` + the token-selected exporter), §7
(tiers), §62 (deployment/env), §67 (the dashboard-as-Ever Zero-app + the token-gated relay).

---

## On-disk layout (the local default store)

```
ever.output/                  # the framework's build/render output — NEVER committed to the data repo (Principle 1)
  manifest.json               # existing — the render manifest (034)
  deployments.json            # 049 — the deployments index (sibling)
  logs.jsonl                  # 050 — NEW: one LogEntry per line, byte/row-bounded rolling window
```

The local default `QueryableSpanExporter` writes one JSON `LogEntry` per line to `ever.output/logs.jsonl`
and answers `query`/`tail` over it. It is the additive sibling of `manifest.json`/`deployments.json`,
never committed (Principle 1, NFR-001). It is **DEFAULT-ON** (FR-026): when the logs plugin is present
and NO `observability.exporter` token is set, `selectSpanExporter` resolves THIS local store rather than
`none`, so a fresh `0 ui` → `/logs` shows the project's own dev render-traces + runtime step-events with
zero config; `observability.exporter: none` is the explicit opt-out, and any explicit token
(`otel:in-memory`/`otel:otlp`/`otel:log-store`/`none`) always wins over the default. Retention window +
ownership is **[NEEDS CLARIFICATION — FR-014]**, behind the exporter seam.

---

## Entity: LogEntry (the `RenderTrace` WIDENED)

The canonical structured entry. The six `RenderTrace` fields are preserved verbatim; the new
dimensions and the optional richer payload are additive.

```ts
interface LogEntry {
  // ── RenderTrace prefix (verbatim — apps/cli/src/ops/contracts.ts:36) ──
  requestId: string; // the correlation JOIN KEY (FR-018)
  route: string;                // empty for a non-request entry
  tier: 'static' | 'cached' | 'template-fill' | 'synthesis';
  cacheHit: boolean;
  provenance: { model: string; version: string; seed: number };
  timestamp: string;            // ISO-8601 — primary sort + since/until axis (FR-005)

  // ── NEW filter dimensions ──
  level: LogLevel;              // FR-002 — closed ordered set
  source: LogSource;            // FR-003 — request | build | runtime | console
  deploymentId?: string;        // FR-004 — the Deployment.id (049); absent for local-dev
  env?: 'production' | 'preview' | 'development';

  // ── optional richer payload ──
  message?: string;             // decoded console text / build/runtime step message; NO secret value
  replay?: ProvenanceKeys;      // the reused §76.2 replay recipe (when from the structural trace path)
  attributes?: Record<string, string | number | boolean>;  // primitives only (FR-009)
  degradation?: { kind: string; detail?: string }[];       // FR-028 — how it was served below its normal path; absent when clean
}
```

`degradation` (FR-028): kinds the runtime signals today are `safe-template`, `claims-stripped`,
`heal-fallback`, `skeleton`, `offline-agent` (open for additive kinds; a consumer shows an unknown kind
verbatim). The runtime decides them ONCE in persist, lists them in the `x-ever-degraded` response
header, keeps them on the CACHED plan (so a later hit reports them too) and puts them on every
structural-trace span as `ever.degraded`, which the exporter lifts back into this field. A malformed
value never drops a record: stores and frame decoders normalise it away (`withNormalizedDegradation`);
the sink masks a `detail` then truncates it to 200 chars.

**Validation:** the `RenderTrace` prefix MUST be byte-identical after `logEntryFromRenderTrace`;
`level`/`source` from the closed sets; `attributes` values primitives only; no secret value in
`message`/`attributes` (a sink masks token-shaped values, FR-016/NFR-004). **Relationships:** a bare
`RenderTrace` lifts to a `LogEntry` (FR-001/FR-008); a recognised `LogEvent` normalises to one (FR-006);
the store holds `LogEntry`s (FR-014); the page projects them into a `TableNode` (FR-024).

---

## Entity: LogLevel + LogSource (the closed dimensions)

```ts
type LogLevel = 'debug' | 'info' | 'warn' | 'error';   // ascending severity (FR-002)
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;   // index = severity rank

type LogSource = 'request' | 'build' | 'runtime' | 'console';     // the four producers (FR-003)
const LOG_SOURCES = ['request', 'build', 'runtime', 'console'] as const;
```

**Validation:** both sets are CLOSED; a `level`-minimum filter compares by index in `LOG_LEVELS`; a
future level/source is APPENDED, never reordered (FR-002, invariant I3 of log-entry.ts). **Grounded:**
The design (console has no level today) + SEAM 1.

---

## Entity: ProvenanceKeys (REUSED — the replay recipe)

Reused verbatim from `apps/e2e/src/otel/provenance.ts` (§76.2); the contract re-declares the shape so
it stays vendorable, with field names matching so the real Zod type drops in.

```ts
interface ProvenanceKeys {
  intent: { name: string; params?: Record<string, string> };
  groundingSnapshot: string;
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
  seed: string;
  tier: 0 | 1 | 2 | 3;          // numeric tier (provenance.ts)
  cache: 'hit-exact' | 'hit-semantic' | 'miss';
}
```

**Validation:** carried on a build/runtime entry's `replay`; the detail view reproduces the response
offline from it (NFR-002). **Relationships:** distinct from `LogEntry.provenance` (the minimal
`RenderTrace` triple) — `replay` is the FULL recipe.

---

## Entity: LogEvent (the `Event` subtype the sink recognises)

A typed SUBTYPE of the open `ObservabilityContribution.Event` (`packages/core/src/lifecycle/index.ts:238`).

```ts
interface LogEvent {
  kind: 'log';                  // discriminant the sink keys on
  level: LogLevel;
  source: LogSource;
  at: string;                   // ISO-8601 (the `at` the runtime already stamps)
  ns?: string;                  // 'materialize' | 'channels' | … (maps onto source)
  requestId?: string;           // correlation key
  deploymentId?: string;
  route?: string;
  message?: string;             // NO secret value
  attributes?: Record<string, string | number | boolean>;
  [key: string]: unknown;       // remains structurally an open Event (additive)
}
```

**Validation:** `isLogEvent(e)` returns true iff `kind === 'log'` + valid `level`/`source`/`at`; a
non-log `Event` is ignored (not mis-persisted). **Relationships:** the sink narrows an incoming
`Event` → `LogEvent` → `LogEntry` (FR-006/FR-008). The open `Event` and `emit`'s signature are
UNCHANGED (invariant I2, additive).

---

## Entity: LogLevelInference (the console level seam)

```ts
interface LogLevelInference {
  infer(input: { stream?: 'stdout' | 'stderr'; text: string }): LogLevel;
}
```

**Validation:** with `stream: undefined` (the merged case) it MUST return the conservative configured
default and MUST NOT scan `text` to manufacture `error` (Principle 5, no hallucinated severity).
**As shipped (default):** stderr → `warn`, stdout → `info`, merged/unknown → `info`. **[NEEDS
CLARIFICATION — FR-010]:** stderr→`warn`-vs-`error` + whether the PTY can be split.

---

## Entity: LogQuery (the filter)

```ts
interface LogQuery {
  project?: string;             // single-project page passes its own; platform passes each
  deployment?: string;          // the Deployment.id (049) — the legacy logs() `deployment` opt
  level?: LogLevel;             // minimum severity (inclusive) — FR-002
  source?: LogSource;
  since?: string;               // inclusive lower ISO bound — FR-005
  until?: string;               // inclusive upper ISO bound
  follow?: boolean;             // live mode → use tail()
  limit?: number;               // newest-first page size
  degraded?: boolean;           // FR-028 — true: degraded only; false: clean only; absent: no filter
}
```

**Validation:** all fields optional (an unfiltered query is valid). **Relationships:** a strict
SUPERSET of the existing `logs(opts: { follow?; deployment?; json? })` (`contracts.ts:85`), so
`DeployTargetOps.logs()` stays assignable (invariant I2 of logs-provider.ts). An inverted/unparseable
time bound is dropped (FR-025) — **[NEEDS CLARIFICATION — FR-009]**.

---

## Entity: LogsProvider (resolved under `LogsProviderRef = 'ever.logs'`)

```ts
interface LogsProvider {
  query(q: LogQuery): Promise<readonly LogEntry[]>;   // one-shot, newest-first, read-only, [] for none
  tail(q: LogQuery): AsyncIterable<LogEntry>;          // live, append order, clean unsubscribe
}

// Token (machinery in @ever-zero/plugin, feature 001):
//   export const LogsProviderRef: ProviderRef<LogsProvider> =
//     defineToken<LogsProvider>('ever.logs');
const LOGS_PROVIDER_TOKEN = 'ever.logs';
```

**Validation:** resolved ONCE at boot (FR-020); `query` read-only + never triggers inference
(Principle 4, NFR-008); `tail` ends cleanly on consumer stop (no leak, NFR-007); a missing provider
degrades to "not configured" (FR-013). **Relationships:** mirrors 049's `DeploymentsProvider`
(read-first, `'ever.deployments'`) so the two specs interlock. **Grounded:** §37/§48.

---

## Entity: QueryableSpanExporter (the store — `SpanExporter` WIDENED)

```ts
interface SpanExporter {                         // existing — apps/e2e/src/otel/contribution.ts:36
  export(trace: GenerationTrace): void;
}

interface QueryableSpanExporter extends SpanExporter {
  query(filter: LogQuery): Promise<readonly LogEntry[]>;   // NEW — the read side (FR-014)
}

// ever.yml selection (additive sibling of otel:in-memory / otel:otlp / none):
//   observability:
//     exporter: otel:log-store
const LOG_STORE_EXPORTER_TOKEN = 'otel:log-store';
```

**Validation:** `export(trace)` unchanged → `InMemorySpanExporter`/`OtlpHttpSpanExporter` stay valid
`SpanExporter`s (invariant I3); `query` read-only, `[]` for none; selected by the existing
`selectSpanExporter` token table (`exporter.ts`, P8/P9). The store records ADDRESSES + STATUS +
provenance, never secret values (NFR-004). **As shipped:** a dependency-free local `ever.output/logs.jsonl`
store, **DEFAULT-ON** when the logs plugin is present + no token is set (FR-026) — `selectSpanExporter`
returns it instead of `none`, so the local page is non-empty with zero config; an explicit token
(incl. `none`) always wins. **[NEEDS CLARIFICATION — FR-014]:** retention + ownership. **Grounded:**
§76.2.

---

## Entity: LogFrame (the live-tail transport — appended to the relay union)

```ts
interface LogFrame {              // APPENDED to RelayFrame = stdout | stdin | resize | exit | error | log
  kind: 'log';
  data: string;                   // a LogEntry JSON (optionally base64-over-JSON — the codec swap point)
}

const LOG_FRAME_DIRECTION = 'server->browser';   // read-only tail

interface LogFrameCodec {
  encode(entry: LogEntry): string;
  decode(data: string): LogEntry | null;          // null on malformed → dropped (Principle 5)
}
```

**Validation:** the five existing kinds are UNCHANGED; a consumer drops an unknown kind, never throws
(forward-compatible, invariant I4). The browser renders these into the 048 `LogStreamNode` DOM mount —
never an iframe (Principle 6, FR-022/FR-023). **Grounded:** the relay-frame codec note.

---

## Entity: LogsPage + LogsFilter (the `/logs` projection)

```ts
interface LogsFilter {            // parsed totally from the query string (FR-025)
  level?: LogLevel; source?: LogSource; deployment?: string;
  since?: string; until?: string; follow?: boolean;
}

interface LogsPage {              // an 048 DashboardPage, CONTRIBUTED via UiSurfacePoint (FR-027)
  id: 'logs';
  route: '/logs';                 // stable (Principle 11)
  title: string;
  nav?: { group: string; label: string };   // shipped: { group: 'Observability', label: 'Logs' }
  // render resolves its provider via ctx.resolve(LogsProviderRef) — the 048 PageDataResolver seam,
  // NOT ctx.data; an unbound ref → table.emptyText (048 FR-032).
  render(ctx: PageContext): Promise<RenderedView>;   // 019 RenderedView: route/title/tier/nodes
}

// The 048 contribution @ever-zero/plugin-logs registers through UiSurfacePoint (folded AFTER the built-ins):
//   reg.add(UiSurfacePoint, { plugin: '@ever-zero/plugin-logs', pages: [logsPage] });
```

**Validation:** the page is CONTRIBUTED through the 048 `UiSurfacePoint` from `@ever-zero/plugin-logs`'s
`register(reg)` (`{ plugin: '@ever-zero/plugin-logs', pages: [LogsPage] }`), folded into the 048
`DashboardPageRegistry` AFTER the built-ins with `nav: { group: 'Observability', label: 'Logs' }` — so
`0 ui` ROUTES `/logs`, the nav SHOWS it, and `GET /_ever/api/v1/pages` lists it (048 FR-024/FR-033,
FR-027). `render` resolves its `LogsProvider` via the 048 `ctx.resolve(LogsProviderRef)` /
`PageDataResolver` seam (run immediately before `project(ctx)` under the plugin's grant) — NOT from the
whole-workspace `ctx.data` (048 FR-032); it projects that provider's data + 048 nodes (`TableNode` of
entries + filters; a `LogStreamNode` only when following) — no UI code in any repo (NFR-001);
`tier: 'cached'` default, `'live'` on follow (FR-024); an unbound/ungranted ref (`ctx.resolve` →
`undefined`) or zero matches degrade to a usable state via the 048 `table.emptyText`, never throws
(FR-013, 048 FR-032); content is inert, no secret shown, no iframe (Principles 5/6/9). **Relationships:**
consumes 048 `UiSurfacePoint`/`DashboardPageRegistry`/`DashboardPage`/`TableNode`/`LogStreamNode`/
`PageContext` (incl. `ctx.resolve`) + 019 `RenderedView`; the same entries project to an agent JSON view
via 048 `ui-json-api` (bi-modal, Principle 7).

---

## Relationship summary

```
RenderTrace (034) ──lift──▶ LogEntry (extends it: + level/source/deploymentId/env + message/replay/attributes)
LogEvent (subtype of open Event) ──isLogEvent──▶ normalise ──▶ LogEntry
ProvenanceKeys (§76.2, REUSED) ──▶ LogEntry.replay
                                   │
ObservabilityPoint sink ──persist──▶ QueryableSpanExporter (extends SpanExporter; export + query)
                                            │  selected by ever.yml `otel:log-store`
                                            ▼
LogsProviderRef('ever.logs') ──▶ LogsProvider { query · tail }
                                            │ query → cached table
                                            │ tail  → LogFrame('log') over token-gated relay
                                            ▼
LogsPage (/logs, 048 DashboardPage) ──▶ TableNode + (LogStreamNode when follow) ──▶ RenderedView (cached|live)
                                                                                   └─bi-modal─▶ agent JSON (048 ui-json-api)
```

## Cross-cutting invariants

- **Additive only.** Every seam widens an existing one; no field/method/frame kind/flag removed or
  narrowed (NFR-010).
- **RenderTrace-prefix.** `logEntryFromRenderTrace(t)` preserves the six `RenderTrace` fields verbatim
  (FR-001).
- **Open `Event` unchanged.** `LogEvent` is assignable to `Event`; `emit`'s signature is not narrowed
  (FR-006).
- **No hallucinated severity.** The level-inference seam never fabricates `error` from message text
  (Principle 5, FR-010).
- **No secret in a log.** Entries carry no secret value; the sink masks token-shaped values (Principle
  9, NFR-004).
- **Inert + no iframe.** Log content renders inert; the live mount is a DOM `LogStreamNode` over a
  token-gated loopback socket (Principles 5/6, FR-017/FR-022/FR-023).
- **Cache-first read.** A `query` reads the store and never touches a model (Principle 4, NFR-008).
- **Resolved once.** The provider resolves at boot under `LogsProviderRef`; never re-resolved per
  request (Principle 9, FR-020).
- **Not-configured is OK.** A missing provider/store yields a clear "not configured" state, never an
  opaque crash (FR-013, NFR-005).
- **Default-on local store.** With the logs plugin present and no `observability.exporter` token set,
  `selectSpanExporter` resolves the local `ever.output/logs.jsonl` store (not `none`), so `/logs` is
  non-empty with zero config; `none` is the explicit opt-out and an explicit token always wins (FR-026).
- **Contributed via 048, not built-in.** The `LogsPage` is registered through the 048 `UiSurfacePoint`
  AFTER the built-ins (with `nav` metadata) and resolves its `LogsProvider` via `ctx.resolve` /
  `PageDataResolver` — not `ctx.data` — degrading to `table.emptyText` when the ref is unbound (FR-027,
  048 FR-024/FR-032/FR-033).
