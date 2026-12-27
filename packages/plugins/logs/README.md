# @ever-zero/plugin-logs

The **Logs** plugin (spec `050-logs`): a queryable, provenance-rich log surface for a single
project — a persistent local store, a typed collection sink, a read-first `query`/`tail` provider,
a live-tail relay frame, and the `/logs` dashboard page. Everything is **additive**: no existing
seam is removed or narrowed (050 NFR-010).

## What it ships

| Seam | Symbol | Spec |
|---|---|---|
| Canonical entry | `LogEntry` (the 034 `RenderTrace` **widened** with `level`/`source`/`deploymentId`/`env` — a `RenderTrace` is a structural prefix), re-exported from `@ever-zero/core` with the pure lifts `logEntryFromRenderTrace` / `logEntryFromEvent` | FR-001..FR-009 |
| Degradation | optional `LogEntry.degradation` — `{ kind, detail? }[]` naming how a request was served below its normal path (`safe-template`, `claims-stripped`, `heal-fallback`, `skeleton`, `offline-agent`); the runtime lists the kinds in `x-ever-degraded`, `logDegradationFromHeaders` converts it, `LogQuery.degraded` filters it, the page shows a **Degraded** column | FR-028 |
| Collection | `createLogsSink(store)` — an `ObservabilityPoint` contribution that **narrows** the open `Event` to a typed `LogEvent` (`isLogEvent`, `kind: 'log'`), normalises, **masks token-shaped values** (`maskLogEntry`), persists; a non-log event is ignored; `emit` never throws | FR-006/FR-008/FR-016 |
| Store | `LocalJsonlLogStore` — the dependency-free **`ever.output/logs.jsonl`** rolling index (row-bounded, drop-oldest); one object is the write (`export(trace)`, `append(entry)`) **and** read (`query`, `querySync`, `subscribe`) side — a `QueryableSpanExporter` (`SpanExporter` + `query`) | FR-014/FR-024 |
| Selection | `selectLogsStore(token, { dir })` — `observability.exporter: otel:log-store` selects the store; **no token ⇒ DEFAULT-ON** to the local store (the plugin is present, so `/logs` is non-empty with zero config); **`none` ⇒ explicit opt-out**; any other explicit token wins (the host's exporter resolves it) | FR-014/**FR-026** |
| Provider | `createLogsProvider(store)` — the `LogsProvider` (`query` newest-first / `tail` append-order with a **bounded drop-oldest** back-pressure buffer + clean unsubscribe) resolved once at boot under **`LogsProviderRef = 'ever.logs'`** (`@ever-zero/plugin`) | FR-011/FR-012/FR-020, NFR-007 |
| Live tail | `encodeLogFrame` / `decodeLogFrame` / `readLogFrame` — the **`log`** relay frame kind (appended; the console kinds are untouched), base64-over-JSON codec; malformed ⇒ `null`, unknown kind ⇒ dropped | FR-019 |
| CLI vocabulary | `buildLogQuery(flags)` — the widened `0 logs` flags (`--level --source --since --until --project --limit --degraded`, total parse; vendored into `apps/cli/src/ops/log-query.ts`) | FR-015/FR-025 |
| UI page | the `/logs` `DashboardPage` (implemented in `@ever-zero/plugin-ui`'s `surfaces/logs`, using the 048 `table` + `log-stream` kinds) contributed via the 048 `UiSurfacePoint` with `nav: { group: 'Observability', label: 'Logs' }`; data via `ctx.resolve(LogsProviderRef)` — never `ctx.data` | FR-022/FR-023/**FR-027** |
| Ever One sink | `EverOneLogSink` / `everOneLogSinkFromEnv` — ships the runtime's `request`/`runtime` records to Ever One's log ingest when the hosting sets **`EVER_LOGS_URL`** and **`EVER_LOGS_TOKEN`** (see below); `toEverOneIngestRecord` is the wire projection | **FR-029** |

## Usage

```ts
import logsPlugin, { createLogsPlugin } from '@ever-zero/plugin-logs';

// Zero config (FR-026): the local ever.output/logs.jsonl store is DEFAULT-ON.
const plugin = logsPlugin();

// Explicit selection / opt-out via the ever.yml observability.exporter token:
const { plugin: p2, store, provider } = createLogsPlugin({
  exporterToken: 'otel:log-store',   // or 'none' to opt out (the /logs page then degrades honestly)
  dir: 'ever.output',
});
```

```yaml
# ever.yml
observability:
  exporter: otel:log-store   # explicit; absent = default-on (plugin present); none = off
```

> **Status of the `observability.exporter` ever.yml leg (050 FR-014).** The HOST already projects this
> token onto `pluginOptions['@ever-zero/plugin-logs'].exporterToken` at boot (see
> `apps/cli/src/kernel-bridge.ts#logsPluginOptionsFromConfig`). The final leg — the on-disk plugin
> factory CONSUMING that token — carries a `TODO(infra)` in `src/plugin.ts`: the kernel's on-disk loader
> unwraps a static plugin object and does not yet invoke a factory default export with
> `pluginOptions[name]`, so on a real `0` boot the shipped instance is the FR-026 **default-on** store.
> The `none` opt-out and explicit `otel:log-store` selection are honoured today via the programmatic
> `createLogsPlugin({ exporterToken })` path (shown above, tested), and the `otel:log-store` token no
> longer throws in the e2e OTel span hook (it delegates to this store). Do NOT rely on the ever.yml
> `none` opt-out reaching a discovery-loaded plugin until that TODO lands.

Then: `0 ui` → `/logs` (filters in the query string — `?level=warn&source=console&follow=1`), or
`0 logs --level=warn --source=console --since=2026-01-01T00:00:00Z --json`.

## Hosted on Ever One — the runtime log sink (FR-029)

Ever One's hosting gives every deployed site two environment variables. When **both** are set at
server start (when the plugin is constructed), the plugin also ships the runtime's log records to
Ever One; with either one unset there is no sink and no network call.

| Variable | Meaning |
|---|---|
| `EVER_LOGS_URL` | Ever One's ingest endpoint (`POST /v1/logs/ingest`). Must be `https://`; only loopback or a Kubernetes service name (`<svc>.<ns>.svc[.cluster.local]`, for Ever One's in-cluster `logs_ingest_url`) may use `http://`. |
| `EVER_LOGS_TOKEN` | The project/environment ingest token, sent as `Authorization: Bearer <token>`. A secret: never logged. |

Each call is `POST <EVER_LOGS_URL>` with `Content-Type: application/json` and a body of
`{"entries": [LogEntry, …]}`, at most 500 records (Ever One's limit). Ever One answers `202`, stamps
the environment from the token and applies its own retention and residency rules on store.

- **What ships**: `request` and `runtime` records (and `system`, should a producer stamp it), with
  `degradation`. Today that is the runtime's step events: nothing in the server path emits
  `request` records yet. Console output never ships, and `build` lines come from Ever One's own
  runner. Ever One keeps message bodies only with `ONE_LOGS_RETAIN_BODIES=1`.
- **Where it reads from**: with a local store selected (the default) the sink tails it, so what
  `/logs` shows locally is what ships; with the store opted out (`createLogsPlugin({ exporterToken:
  'none' })` — an `ever.yml` token does not reach the plugin yet, see the TODO in `plugin.ts`) it
  registers on `ObservabilityPoint` itself. It is also a `SpanExporter` (`export(trace)`) a host
  can feed.
- **Masking**: every record goes through the same mask as the local store (`maskLogEntry`, then the
  degradation-detail cap) before it leaves the process.
- **Batching**: a full batch (500 records, under a 1 MiB body) goes at once; a partial one after a
  short interval (2 s by default).
- **Back-pressure**: a bounded queue (5 000 records by default) that drops the **oldest** record
  when full and counts each drop (`stats().dropped`). `push` is O(1) and never awaits: masking,
  serialising and sending run later, and the timers never keep the process alive.
- **Failures**: `5xx`, `408`, `429` and network errors retry with exponential backoff (8 attempts by
  default, then the batch is counted as `failed`), honouring a `Retry-After` up to 60 s. A **`401`
  means the token was revoked**: the sink stops for good and logs one warning.
- **Exit**: on a graceful stop (`beforeExit`, once) each queued batch gets one attempt, all within
  5 s (`exitBudgetMs`), after any call already in flight ends (at most its 10 s timeout); what is
  left is counted `failed`. Built for long-lived servers: a frozen
  serverless function, or a signal the process does not handle, may lose the last records.
- **One bad record never drops the batch**: Ever One reads the body as one list, so a single
  unreadable record (a non-RFC 3339 `timestamp`, a `level`/`source` outside its enums, a wrong-typed
  field, a string with a lone UTF-16 surrogate) would refuse every record in it. Each record is
  re-projected onto exactly Ever One's shape (`toEverOneIngestRecord`) and one that cannot be made
  valid is dropped alone (`stats().rejected`); if Ever One still refuses a batch (`400`/`413`/`422`)
  the sink splits it in half until the bad record is isolated. Refusals that go on (16 in a row)
  mean Ever One refuses everything: each refused batch is then dropped whole, with a backoff
  between sends, until one is accepted.

`createLogsPlugin({ env, everOne })` takes the environment to read (default `process.env`) and sink
tuning (`fetch`, `flushIntervalMs`, `maxQueue`, …), or `everOne: false` to keep it off.

## Rules it enforces

- **Secrets by name only** (Principle 9, NFR-004): the sink masks token-shaped values
  (`ghp_…`, `glpat-…`, `xox…`, `sk_live_…`, `Bearer …`, `…_TOKEN=…`) **before** persisting — the raw
  value never reaches the JSONL file. A store may upgrade to reject behind the same seam.
- **No hallucinated severity** (Principle 5, FR-010): the default `LogLevelInference` maps a known
  stderr → `warn`, stdout → `info`, unknown/merged → `info`; it never manufactures `error` from
  message text.
- **Inert content** (FR-017): log `message`/`attributes` are data — surfaced as inert text, never
  executed, never an iframe (the live mount is the 048 `log-stream` DOM node over a token-gated
  loopback socket).
- **Cache-first** (Principle 4, FR-021): `query` reads the persisted index; no model, no render.
- **Absence never breaks** (NFR-005): no provider ⇒ the page/CLI show a clear "logs not
  configured" state; a failing sink/persist is contained.

## Open-core boundary

No platform, Postgres/Prisma, time-series vendor, or hosted dependency. The production store swaps
in behind the `QueryableSpanExporter` seam (the `otel:log-store` token) without touching the page
or CLI. The Ever One sink is a plain `fetch` to the URL the hosting provides — no client library,
and off unless `EVER_LOGS_URL` and `EVER_LOGS_TOKEN` are both set. Retention/ownership, stderr mapping, the correlation key, secret handling, and attribute
caps carry shipped defaults routed to Governance (see `docs/specs/050-logs/spec.md` Clarifications).

See `docs/specs/050-logs/quickstart.md` for the end-to-end walkthrough.
