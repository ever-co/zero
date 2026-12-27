# Quickstart — Logs view (a queryable, provenance-rich log surface for a project)

**Feature**: `050-logs` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the Logs view once built. Every step maps to an acceptance
scenario in the spec and a requirement that traces to the design doc (§15.2, §76.2, §7, §62, §67).

> Prereq: a local Ever Zero install (the `0` binary), a project with some served requests (so there are
> entries), and the dashboard plugin (`0 add ui`) for the `/logs` page. The store is the dependency-free
> local default unless a hosted one is selected.

---

## 1. (Optional) Select the logs store in `ever.yml` — it is DEFAULT-ON (FR-014/FR-026 · scenario 9, 13)

With `@ever-zero/plugin-logs` installed you DON'T have to configure anything: when no
`observability.exporter` token is set, the seam DEFAULTS-ON to the local `ever.output/logs.jsonl` store,
so `/logs` shows your own dev traces with zero config. You only set a token to choose a DIFFERENT store
(or to opt OUT with `none`):

```yaml
# ever.yml — optional; the local store is the default when omitted
observability:
  exporter: otel:log-store      # the queryable store (additive sibling of otel:in-memory / otel:otlp / none)
# observability:
#   exporter: none              # explicit OPT-OUT — disables the store; /logs shows "logs not configured"
```

**Verify:**
- With NO `observability.exporter` set, the local `ever.output/logs.jsonl` store is selected
  automatically (NOT `none`) — `selectSpanExporter` returns it by default when the plugin is present
  (FR-026); a fresh `/logs` is non-empty after a few requests, with zero config.
- The store is selected by TOKEN when set, exactly like `otel:in-memory`/`otel:otlp` — resolved through
  the existing `selectSpanExporter` seam, never hard-wired; an explicit token (incl. `none`) always wins
  over the default.
- It is a `QueryableSpanExporter`: it both RECEIVES traces (`export`) and ANSWERS queries (`query`).
- With `observability.exporter: none` (the explicit opt-out), the Logs view degrades to "logs not
  configured" — the render path still works (NFR-005).

---

## 2. Generate entries, then drain them from the CLI (FR-008/FR-015 · scenario 4, 7)

```bash
0 dev                                   # serve a few requests so render traces are recorded
0 logs --level=warn --source=console --since=2026-06-29T00:00:00Z --json
#  → newest-first LogEntry rows, machine-readable, no prompt on the one-shot path
```

**Verify:**
- An existing `RenderTrace` from the render path appears as a `LogEntry` with its six `RenderTrace`
  fields preserved verbatim and `level: info` / `source: request` stamped by the lift (FR-001/FR-008).
- The widened flags `--level` / `--source` / `--since` / `--until` / `--project` / `--limit` filter the
  drain; the legacy `--follow [<deployment>] --json` still works byte-for-byte (FR-015).
- With no entries matching, `0 logs` exits 0 with an empty list — not an error.

---

## 3. Open the Logs page and filter (FR-022/FR-024/FR-027 · scenario 1, 2, 14)

```bash
0 ui                                    # open the dashboard — "Logs" appears in the Observability nav group
#  → navigate to /logs: a table of entries (time · level · source · route · deployment · message), newest-first
curl -s localhost:<port>/_ever/api/v1/pages | jq '.data.pages[] | select(.route=="/logs")'
#  → the page is listed with plugin: "@ever-zero/plugin-logs" (contributed via the 048 UiSurfacePoint)
```

In the page, set the filter chips: `level = warn`, `source = console`, a `deployment`, and a
`since`/`until` window.

**Verify:**
- `/logs` actually ROUTES and the "Logs" nav entry is SHOWN under the `Observability` group — the page is
  CONTRIBUTED through the 048 `UiSurfacePoint` from `@ever-zero/plugin-logs` (registered after the built-ins,
  with `nav: { group: 'Observability', label: 'Logs' }`), not just an IR builder, and
  `GET /_ever/api/v1/pages` lists it (FR-027, 048 FR-024/FR-033).
- The page reads its entries via the 048 `ctx.resolve(LogsProviderRef)` / `PageDataResolver` seam — its
  OWN provider, NOT the whole-workspace `ctx.data` (FR-027, 048 FR-032).
- The table narrows to entries matching ALL chips (FR-002/FR-003/FR-004/FR-005).
- The page is rendered as an Ever Zero app — the table is an 048 `TableNode` projected from store data, not
  hand-written UI code; inspect the data repo: no page/component/style code (Principle 1, NFR-001).
- The default (non-follow) view is cache `tier: cached` — a deterministic `query` derivation, no model
  touched (FR-024, NFR-008).
- Filter state lives in the query string (`/logs?level=warn&source=console&…`) so the filtered view is
  shareable/bookmarkable (NFR-009).

---

## 4. Turn on Follow — live tail, no iframe (FR-012/FR-023 · scenario 3)

In the Logs page, toggle **Follow**.

**Verify:**
- The page becomes `tier: live` and adds a `log-stream` mount pointed at a token-gated loopback
  socket (built via the 048 `PageContext.socketUrl`) (FR-012, NFR-006).
- Inspect the DOM: the live mount is a DOM stream (a `LogStreamNode`), **not** an `<iframe>`
  (Principle 6, FR-023).
- **Status of the LIVE tail transport.** The `log` relay-frame codec (`encodeLogFrame`/`readLogFrame`,
  the appended frame kind carrying `LogEntry` JSON, orthogonal to the five console frame kinds — FR-019)
  is shipped and unit-tested. The server-side PRODUCER that subscribes the bound `ever.logs` provider's
  `tail(query)` and pumps those frames onto a `/logs-tail` socket (and the browser decode of them) is a
  HOST wiring that lands with the hosted platform's wrap — until then the Logs page mounts the stream node
  and renders the query-time snapshot, but a continuous browser live-tail is not yet driven end-to-end
  in the OSS CLI. Drain the current entries with `0 logs --json` (§2) for the reliable read today.

---

## 5. Confirm conservative level inference (FR-010 · scenario 5)

```bash
# A console session emits on both stdout and stderr (merged into one byte stream today).
```

**Verify:**
- A `stderr` chunk (when the stream is known) is stamped `warn`; a `stdout` chunk `info`; a merged/
  unknown chunk `info` (NFR-002).
- A stdout line containing the word "error" is NOT stamped `error` — the inference seam never
  fabricates a severity from message text (Principle 5).

> [NEEDS CLARIFICATION — FR-010: stderr → warn vs error; whether the PTY stream can be split.]
> Shipped default: stderr → warn, stdout → info, merged → info. Routed to Governance.

---

## 6. Confirm the runtime-step sink (FR-006 · scenario 6)

```bash
# The runtime fires structured step events (makeEmit/emitStep, makeChannelEmit/emitChannelStep).
```

**Verify:**
- The logs sink (an `ObservabilityPoint` contribution) narrows an incoming `Event` to a `LogEvent`
  (recognising `kind: 'log'`), normalises it to a `LogEntry`, and persists it (FR-006/FR-008).
- A non-log `Event` is ignored, not mis-persisted.
- The open `ObservabilityContribution.Event` and `emit`'s signature are unchanged — confirm the seam is
  additive (NFR-010).

---

## 7. Confirm safety — inert content, no secret, degrades clean (FR-013/FR-016/FR-017 · scenario 8, 11)

**Verify:**
- A log `message` renders as inert text — it is never executed, and the page uses no iframe
  (Principles 5/6, FR-017).
- A token-shaped value in a `message`/`attributes` is masked by the store before persisting — no secret
  value is shown (Principle 9, NFR-004).
- Set `observability.exporter: none` and reopen `/logs` (or run `0 logs`): the logs provider is unbound,
  so `ctx.resolve(LogsProviderRef)` returns `undefined` and the page shows the 048 `table.emptyText`
  "logs not configured" state — never an opaque crash (FR-013, NFR-005, 048 FR-032).

> [NEEDS CLARIFICATION — FR-016: store-enforced rejection vs. best-effort masking.] Shipped default:
> best-effort mask. Routed to Governance.

---

## 8. Confirm correlation by `requestId` (FR-018 · scenario 12)

**Verify:**
- A console entry, a render trace, and a deployment that share a `requestId` are joinable by a Logs
  query (filter to one, find the others).
- An entry without a `requestId` is still valid but un-joinable.

> [NEEDS CLARIFICATION — FR-018: the canonical correlation key; today the relay frame carries no
> `requestId`.] Shipped default: `requestId` on `LogEntry`, stamped by the console sink. Routed to
> Governance.

---

## 9. Ship the runtime's logs to Ever One (FR-029 · scenario 15)

Ever One's hosting sets two variables for every deployed site; nothing in `ever.yml` changes.

```bash
# Set by Ever One's hosting (shown here to try it against a local Ever One):
export EVER_LOGS_URL=https://<ever-one-host>/v1/logs/ingest   # http:// only for loopback or a cluster service (<svc>.<ns>.svc)
export EVER_LOGS_TOKEN=<ingest token>                       # a secret — never logged
0 dev
```

**Verify:**
- The server's `runtime` records (its step events) show on Ever One's logs page within a few
  seconds, masked, with `degradation`; console output does not. `request` records ship the same way
  once something emits them (nothing in today's server path does). Message bodies show only where
  Ever One keeps them (`ONE_LOGS_RETAIN_BODIES=1`).
- Each call is `POST $EVER_LOGS_URL` with `Authorization: Bearer $EVER_LOGS_TOKEN` and
  `{"entries": [...]}`, at most 500 records; Ever One answers `202`.
- Revoking the token in Ever One makes the next call `401`: the server logs one warning and stops
  shipping; serving is unaffected.
- With either variable unset, no request is made.
- On a graceful stop (`beforeExit`) what is queued goes out, one attempt per batch, within 5 s (plus,
  at most, the 10 s request timeout of a call already in flight); an unreachable Ever One never holds
  the exit longer. A process ended by a signal it does not handle, or a
  frozen serverless function, may lose its last records.

---

## Acceptance trace

| Step | Scenario | Requirement(s) | Verifies |
|---|---|---|---|
| 1 | 9, 13 | FR-014, FR-026, FR-024, NFR-005 | the store is a token-selected `QueryableSpanExporter`, DEFAULT-ON locally with no token; `none` opts out |
| 2 | 4, 7 | FR-001, FR-008, FR-015 | `RenderTrace` lifts with no loss; widened `0 logs` flags; empty-is-ok |
| 3 | 1, 2, 14 | FR-002, FR-003, FR-004, FR-005, FR-022, FR-024, FR-027, NFR-001, NFR-008, NFR-009 | contributed via 048 `UiSurfacePoint` (routes + nav + `…/pages`); resolves via `ctx.resolve`; filtered cached table |
| 4 | 3 | FR-012, FR-019, FR-023, NFR-006 | live tail via the `log` frame; no iframe |
| 5 | 5 | FR-010, NFR-002 | conservative level inference; never fabricate `error` |
| 6 | 6 | FR-006, FR-008, NFR-010 | `Event`→`LogEvent` narrowing; additive seam |
| 7 | 8, 11 | FR-013, FR-016, FR-017, NFR-004, NFR-005 | inert content; no secret; not-configured degrades |
| 8 | 12 | FR-018 | correlation by `requestId` |
| 9 | 15 | FR-029, FR-016, NFR-005 | runtime records ship to Ever One (masked, ≤ 500 per call); `401` stops for good; off without both env vars |
