# Tasks: Logs view (a queryable, provenance-rich log surface for a project)

**Plan**: ./plan.md

> Scope = the framework Logs seams + the `/logs` page: the canonical `LogEntry` (the `RenderTrace`
> WIDENED), the typed `LogEvent` subtype of the open `Event`, the `LogsProvider` under
> `LogsProviderRef = 'ever.logs'` (`query`/`tail`, generalising `DeployTargetOps.logs(opts)`), the
> `QueryableSpanExporter` store selected by the `ever.yml` `otel:log-store` token, the `log` relay
> frame, and the Logs `DashboardPage` (048 `table` + `log-stream` + filters). OUT of scope: the
> platform all-projects view + durable host store + Prisma model; the production store backend;
> the `Deployment` model (049); the 048 page registration + IR catalog + `ui-json-api` (consumed); the
> console relay server + existing frame kinds (only `log` appended).
>
> Five `[NEEDS CLARIFICATION]` items (FR-014 retention/ownership; FR-010 stderr level + PTY split;
> FR-018 correlation key; FR-016 secret handling; FR-009 attribute cap + inverted window) are routed
> to Governance. Tasks implement the contract/structure regardless; where a task encodes a decided
> default it is marked `(clarification: …)`, revisable behind the noted seam without changing callers.

(Conventions: tasks numbered T001, T002, …; append `[P]` when a task can run in parallel with its
siblings — different files, no shared state; every task names the concrete file path it touches.)

---

## Phase A — Setup  (package, config, scaffolding, contracts in-package)

- **T001** `[ ]` Create the logs plugin package manifest `packages/plugins/logs/package.json` — name `"@ever-zero/plugin-logs"`, `"type":"module"`, Node ≥ 24 engines, ESM exports; the `"ever"` manifest block: `provides: ["ever.logs"]`, `contributes: ["ever.observability", "ever.command"]`, `needs: { fs: ["ever.output"] }`. Runtime deps `@ever-zero/plugin` + `yaml`; peer `@ever-zero/core` / `@ever-zero/kernel`. Explicitly NO platform/hosted dep (Postgres/Prisma, Sentry/Logtail, `@trigger.dev/*`), NO time-series/object-store vendor — the production store stays behind the exporter seam (FR-014, NFR-005).
- **T002** `[ ]` [P] Add `packages/plugins/logs/tsconfig.json` extending the repo base; `outDir dist`, include `src` + `test` + `contracts`.
- **T003** `[ ]` [P] Add `packages/plugins/logs/vitest.config.ts` — node env, globals, fixtures alias.
- **T004** `[ ]` [P] Scaffold the source tree with typed stub exports (throw `"not implemented"`): `src/log-entry.ts`, `src/level-inference.ts`, `src/provider.ts`, `src/store/{queryable-exporter,local-store,select}.ts`, `src/sink.ts`, `src/relay/log-frame.ts`, `src/verb/logs-flags.ts`, `src/index.ts`.
- **T005** `[ ]` [P] Mirror the three spec contracts into the package as the source of truth `src/**` builds against: `packages/plugins/logs/contracts/{log-entry,logs-provider}.ts` and (for the page) reference `packages/plugins/ui` for `logs-page.ts` — re-export from `docs/specs/050-logs/contracts/` so source imports the contract types rather than redefining them.
- **T006** `[ ]` [P] Build the golden fixture `packages/plugins/logs/fixtures/logs.jsonl` — a handful of `LogEntry` lines spanning all four `source`s + all four `level`s + a deployment id + a `requestId`-correlated triple (one `console`, one `request`, one `runtime` sharing a `requestId`), plus one entry whose `message` carries a token-shaped value (for the masking test). No real secret.

## Phase B — Tests first  (TDD — written to FAIL before impl)

- **T007** `[ ]` [P] Contract test `packages/plugins/logs/test/log-entry.contract.test.ts` — assert `LogEntry` carries every `RenderTrace` field with the same type (RenderTrace-prefix, FR-001); `logEntryFromRenderTrace(t)` preserves the six fields verbatim + stamps `info`/`request` (FR-008); `LogEvent` is assignable to a `Record<string, unknown>` and `isLogEvent` accepts a `kind:'log'` event + rejects a bare materialize step (FR-006); `LOG_LEVELS` is the closed ascending set (FR-002).
- **T008** `[ ]` [P] Unit test `packages/plugins/logs/test/level-inference.test.ts` — the default `LogLevelInference`: `stderr → warn`, `stdout → info`, `undefined → info`; a stdout chunk containing "error" is NOT stamped `error` (never fabricate a severity, FR-010/NFR-002). (clarification FR-010: encode stderr→warn; revisit on ruling.)
- **T009** `[ ]` [P] Unit test `packages/plugins/logs/test/queryable-exporter.test.ts` — the local store: `export(trace)` flattens a `GenerationTrace` to `LogEntry[]`; `query(filter)` returns newest-first filtered (level-min, source, deployment, since/until) over the fixture + `[]` for none; an `InMemorySpanExporter`-shaped object stays assignable to `SpanExporter` (additive, FR-024/I3); `selectSpanExporter('otel:log-store')` resolves the store (FR-014); and the DEFAULT-ON path: with the logs plugin present and NO token set, `selectSpanExporter(undefined)` resolves the local `ever.output/logs.jsonl` store (NOT `none`), while an explicit `'none'` (and any explicit token) wins over the default (FR-026).
- **T010** `[ ]` [P] Unit test `packages/plugins/logs/test/provider.test.ts` — `LogsProvider.query` over the fixture: filters compose; `[]` for none (never throws); `tail` yields appended entries in order then ends cleanly when the consumer stops (no leak, NFR-007); a missing provider/store surfaces a "not configured" path, not a crash (FR-013).
- **T011** `[ ]` [P] Unit test `packages/plugins/logs/test/sink.test.ts` — the `ObservabilityPoint` sink narrows `Event → LogEvent` (recognises `kind:'log'`), normalises to `LogEntry`, persists via the store; a non-log `Event` is ignored; a token-shaped value in `message` is masked before persist (FR-006/FR-008/FR-016). (clarification FR-016: encode best-effort mask.)
- **T012** `[ ]` [P] Unit test `packages/plugins/logs/test/log-frame.test.ts` — the `log` frame is appended to the union; `LogFrameCodec` round-trips a `LogEntry`; `decode` returns `null` on malformed (dropped, not thrown); an unknown frame kind is dropped by a consumer (FR-019).
- **T013** `[ ]` [P] Render test `packages/plugins/ui/test/logs-page.test.ts` — `LogsPage.render` over a `ctx.resolve(LogsProviderRef)`-injected fixture provider: builds an 048 `TableNode` of entries (columns time/level/source/route/deployment/message) + filter affordances; default view `tier: 'cached'`; with `?follow=1` adds a `LogStreamNode` + `tier: 'live'`; `assertNoIframe(view.nodes)` passes; the page reads its data via `ctx.resolve(LogsProviderRef)` (NOT `ctx.data`); an UNBOUND ref (`ctx.resolve` → `undefined`) ⇒ a "not configured" view with `table.emptyText` (no throw); `parseLogsFilter` drops an unknown `level`/`source` (FR-022/FR-023/FR-024/FR-025/FR-027/NFR-001, 048 FR-032).
- **T014** `[ ]` [P] CLI test `apps/cli/test/logs-flags.test.ts` — the widened `0 logs` flags parse `--level`/`--source`/`--since`/`--until`/`--project`/`--limit` into a `LogQuery`; the legacy `--follow [<deployment>] --json` is unchanged; empty result ⇒ exit 0 + empty list (FR-015).

## Phase C — Core implementation  (the real modules per data-model/contracts)

- **T015** `[ ]` Implement `packages/plugins/logs/src/log-entry.ts` — the canonical `LogEntry` (RenderTrace WIDENED), `LogLevel`/`LogSource` + `LOG_LEVELS`/`LOG_SOURCES`, the reused `ProvenanceKeys` shape, `LogEvent` + `isLogEvent`, and the pure adapters `logEntryFromRenderTrace` + `logEntryFromEvent`. (makes T007 pass)
- **T016** `[ ]` Implement `packages/plugins/logs/src/level-inference.ts` — the default `LogLevelInference` (stderr→warn / stdout→info / merged→info; never fabricate `error`). (makes T008 pass) (clarification FR-010.)
- **T017** `[ ]` Implement `packages/plugins/logs/src/store/queryable-exporter.ts` + `src/store/local-store.ts` — `QueryableSpanExporter extends SpanExporter` (`export` flattens a trace to `LogEntry[]`; `query` filters newest-first); the dependency-free local default writing a byte/row-bounded `ever.output/logs.jsonl`. (makes T009 pass) (clarification FR-014: local default behind the seam.) Depends on T015.
- **T018** `[ ]` Implement `packages/plugins/logs/src/store/select.ts` — register `'otel:log-store'` in the token table so `selectSpanExporter` returns the store (additive — the existing tokens unchanged), AND wire the DEFAULT-ON behaviour: when the logs plugin is present and NO `observability.exporter` token is set, `selectSpanExporter` returns the local `ever.output/logs.jsonl` store instead of `none`; an explicitly-set token (incl. `none`) always wins, and with the plugin absent today's `none`-equivalent behaviour is unchanged (FR-026, FR-014, NFR-005/NFR-010). (makes T009 pass) (clarification FR-014: local default behind the seam.) Depends on T017.
- **T019** `[ ]` Implement `packages/plugins/logs/src/provider.ts` — `LogsProvider` (`query`/`tail`) over the store; `tail` append-order + clean unsubscribe + a documented buffer/drop-oldest back-pressure policy; resolve under `LogsProviderRef = defineToken<LogsProvider>('ever.logs')`. (makes T010 pass) Depends on T017.
- **T020** `[ ]` Implement `packages/plugins/logs/src/sink.ts` — the `ObservabilityPoint` contribution: `isLogEvent` narrow → `logEntryFromEvent` normalise → mask token-shaped values → persist via the store; ignore a non-log `Event`; never throw on the parallel `observe` path (NFR-005). (makes T011 pass) Depends on T015, T017.
- **T021** `[ ]` Implement `packages/plugins/logs/src/relay/log-frame.ts` — the `LogFrame { kind:'log' }` + `LogFrameCodec` (base64-over-JSON default; `decode` → `null` on malformed); append to the relay union without touching the five existing kinds. (makes T012 pass) Depends on T015.
- **T022** `[ ]` Implement `packages/plugins/ui/src/surfaces/logs/logs-page.ts` — the `LogsPage` (048 `DashboardPage` at `/logs`, with `nav: { group: 'Observability', label: 'Logs' }`): `parseLogsFilter` (total), `projectLogTable` (the entries `TableNode`), the optional `LogStreamNode` on follow, the cached/live tier, resolving its data via `ctx.resolve(LogsProviderRef)` (NOT `ctx.data`), and the "not configured"/empty degrade to `table.emptyText` when the ref is unbound. (makes T013 pass) (FR-027, 048 FR-032) Depends on T015, T019.

## Phase D — Integration  (wire into kernel/runtime/CLI/the 048 surface)

- **T023** `[ ]` Wire the logs sink + provider + page into the plugin entry `packages/plugins/logs/ever.plugin.ts` (`definePlugin`): in `register(reg)` contribute the sink on `ObservabilityPoint`, the `LogsPage` on the 048 `UiSurfacePoint` as `{ plugin: '@ever-zero/plugin-logs', pages: [logsPage] }` (folded AFTER the built-ins, with `nav` metadata) so `0 ui` routes `/logs`; provide the `LogsProvider` on `LogsProviderRef` (so `ctx.resolve(LogsProviderRef)` binds for the page); declare the least-privilege `needs` (`fs: ["ever.output"]`) + the `contributes: ["ever.observability", "ever.command", "ever.ui-surface"]` manifest; re-export from `src/index.ts`. (FR-027, 048 FR-003/FR-004) Depends on T019, T020, T022.
- **T024** `[ ]` Widen the existing `0 logs` verb `apps/cli/src/commands/logs.ts` additively with the new filter flags (`--level`/`--source`/`--since`/`--until`/`--project`/`--limit`), building a `LogQuery` and resolving the `LogsProvider` (falling back to the legacy `DeployTargetOps.logs()` when only a deploy target is wired); keep the current flags byte-for-byte. (makes T014 pass) Depends on T015, T019.
- **T025** `[ ]` Register the `LogsPage` through the 048 `UiSurfacePoint` in `packages/plugins/ui/src/surfaces/logs/index.ts` — export the `UiSurfaceContribution` (`{ plugin: '@ever-zero/plugin-logs', pages: [logsPage] }`) the plugin's `register(reg)` adds, at route `/logs`, AFTER the built-ins, with `nav: { group: 'Observability', label: 'Logs' }` and no route collision (048 I3/FR-006). Assert (in `test/logs-page.test.ts`) that a kernel boot with the contribution present makes `/logs` ROUTE, the 048-composed nav SHOW it, and `GET /_ever/api/v1/pages` LIST it with `plugin: '@ever-zero/plugin-logs'` (048 FR-024/FR-033). (FR-027) Depends on T022.
- **T026** `[ ]` Wire the live-tail leg: the Logs page's `LogStreamNode.socketUrl` is built via the 048 `PageContext.socketUrl` (token-gated loopback); the `tail` publishes `log` frames over the relay's publish leg; the browser client decodes `log` frames into the DOM mount (no iframe). Depends on T021, T022, T025.

## Phase E — Polish  (docs, edge cases, eval/acceptance hooks)

- **T027** `[ ]` [P] Edge-case hardening across `provider.ts` / `queryable-exporter.ts` / `logs-page.ts`: empty store first-run, inverted/unparseable `since`/`until` (drop, don't throw — FR-009/FR-025), missing provider, back-pressure drop-oldest, malformed `log` frame, masked secret. Extend the matching `test/*.test.ts`.
- **T028** `[ ]` [P] Author `packages/plugins/logs/README.md` — what `@ever-zero/plugin-logs` is, the `otel:log-store` selection, the `LogsProvider`/`LogEntry` seams (RenderTrace extension), the local `ever.output/logs.jsonl` default + the swap to a hosted store, the no-secret-in-log + inert-content rules, and the open-core boundary (no platform dep). Link `../../docs/specs/050-logs/quickstart.md`.
- **T029** `[ ]` [P] Cache-first / tier check on `logs-page.ts`: assert the default table view is `tier: 'cached'` (a `query` derivation, no model) and only the follow view is `'live'` (Principle 4, FR-024); add the assertion to `test/logs-page.test.ts`.
- **T030** `[x]` Add the consolidated acceptance-trace test `packages/plugins/logs/test/acceptance-trace.test.ts` — mechanically map each quickstart step → scenario → FR/NFR (the quickstart Acceptance-trace table, 12 scenarios), flagging any clarification-gated assertion (FR-009/FR-010/FR-014/FR-016/FR-018) as pending until Governance rules. Depends on the full Phase C+D stack. · **As-built:** 8 `describe`s (one per quickstart Step, naming its Scenario(s)+FR/NFR) drive the shipped modules end-to-end — `selectLogsStore` (DEFAULT-ON / `none` opt-out / `otel:log-store`), `logEntryFromRenderTrace` + `buildLogQuery` (lift + widened flags), `createLogsProvider.query`/`.tail` (composed filters, newest-first, threshold-level semantics, live backlog), the `log`-frame codec (`server->browser`, no iframe, forward-compat drop), `defaultLevelInference` (never fabricate `error`; the Governance-gated policy is exercised via `createDefaultLevelInference`), the sink's `isLogEvent` narrowing, `maskLogEntry`/`maskTokenShapedValues` (secret masking), and requestId correlation. 16 assertions, green.
- **T031** `[ ]` Update `docs/specs/050-logs/plan.md` Progress checkboxes + record the `[NEEDS CLARIFICATION]` resolutions (or that they remain routed to Governance) next to the tasks that encoded a provisional default (T008/FR-010, T011/FR-016, T017/FR-014, T015+sink/FR-018, T027/FR-009), and confirm the two DECIDED-additive FRs landed: the default-on local store (FR-026, T009/T018) and the 048-`UiSurfacePoint` contribution + `ctx.resolve` data path (FR-027, T013/T022/T023/T025).

---

## Dependencies

- **Setup before everything:** T001 → T002, T003 (config); T004, T005, T006 scaffold the tree/contracts/fixture every later task imports. T005 (contracts) blocks T007, T015. T006 (fixture) blocks all Phase B tests.
- **TDD gate:** all Phase B tests (T007–T014) are written and failing BEFORE the Phase C impl that makes them pass.
- **Core impl chains:**
  - T015 (log-entry) → {T016, T017, T019, T020, T021, T022, T024}
  - T017 (store) → T018 (select), T019 (provider), T020 (sink)
  - T019 (provider) → T022 (page), T024 (verb), T023 (wiring)
  - T021 (frame) → T026 (live leg)
  - T022 (page) → T023 (wiring), T025 (register) → T026 (live leg)
- **Integration chain:** {T019, T020, T022} → T023 (wires the page onto `UiSurfacePoint` + provides the provider); {T015, T019} → T024; T022 → T025 → T026.
- **Polish (T027–T031)** runs after the modules they harden exist; T031 last.

## Parallel Execution Examples

- **Batch 1 — Setup scaffolding (after T001):** run T002, T003, T004, T005, T006 in parallel — distinct files, no shared state.
- **Batch 2 — Tests first (after T005/T006):** run T007, T008, T009, T010, T011, T012, T013, T014 in parallel — each its own `test/*.test.ts`.
- **Batch 3 — Independent core modules (after T015):** run T016 (`level-inference`), T021 (`relay/log-frame`) in parallel; T017→T018/T019/T020 chain; converge at T022/T023/T024.
- **Batch 4 — Polish:** run T027, T028, T029 in parallel (edge/docs/perf, separate files); then T030, then T031 alone.
