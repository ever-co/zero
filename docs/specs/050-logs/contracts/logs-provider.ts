/**
 * Contract: logs-provider
 * Feature: 050-logs (a Logs view for a single project; the platform wraps it for all projects)
 *
 * The READ-FIRST query/tail seam the Logs page is built on, the persistent+queryable EXPORTER seam the
 * log STORE drops into (alongside the existing `SpanExporter`), and the live-tail TRANSPORT seam (a
 * `log` relay frame). All seams are ADDITIVE — nothing existing is removed or narrowed.
 *
 * WHY THIS EXISTS: there is NO log STORE and NO query surface
 * today. Console output is an ephemeral byte relay; `DeployTargetOps.logs()` yields `RenderTrace` but
 * only a TEST fake implements it; `ObservabilityContribution.emit(event)` takes an untyped bag; and the
 * rich `GenerationTrace`/`Span` model lives only in `apps/e2e`. This contract unifies those three
 * non-queryable surfaces behind one provider, mirroring 049's `DeploymentsProvider`.
 *
 * THREE SEAMS:
 *   1. `LogsProvider` + `LogsProviderRef` (`'ever.logs'`) — the read-first provider the Logs page
 *      consumes (`query`/`tail`). GENERALISES `DeployTargetOps.logs(opts)` toward a richer `LogQuery`
 *      (additive: the existing `logs()` stays; `LogsProvider` is the new, filter-rich home).
 *   2. `QueryableSpanExporter` — the existing `SpanExporter` (apps/e2e/src/otel/contribution.ts:36)
 *      WIDENED with `query(filter)` so a persistent store drops in behind the SAME token-selected seam
 *      as `InMemorySpanExporter`/`OtlpHttpSpanExporter`, chosen by `ever.yml` `observability.exporter`.
 *   3. `LogFrame` — a new `'log'` kind for the relay frame union (the live-tail transport), so the
 *      browser tails `LogEntry` JSON over the SAME token-gated attach/publish legs as the console
 *      (the base64 `data` codec is the documented swap point).
 *
 * Grounding: design §15.2 (provenance-rich logs), §76.2 (the structural trace + exporter seam), §37/§48
 * (one provider per ref, resolved at boot), §62 (deployment/env), §67 (the token-gated loopback relay).
 * Spec 050 FR-008..FR-015, FR-020..FR-024, NFR-002..NFR-008. Constitution Principles 8 (swappable
 * behind a typed interface), 9 (runtime, capability-scoped; secrets by name), 4 (cache-first — the
 * store answers without inference), 5 (provenance), 6 (no iframe — the live mount is a DOM stream).
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor. The
 * `LogEntry`/`LogLevel`/`LogSource` shapes are re-declared opaquely for documentation; the package
 * substitutes the real types from ./log-entry.ts (that file is the source of truth).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated companion shapes (mirror ./log-entry.ts; kept here so this file stands alone).
// ─────────────────────────────────────────────────────────────────────────────

export type Environment = 'production' | 'preview' | 'development';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSource = 'request' | 'build' | 'runtime' | 'console';

/** Opaque stand-in for `LogEntry` (./log-entry.ts). The package supplies the concrete type. */
export interface LogEntry {
  readonly requestId: string;
  readonly route: string;
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly source: LogSource;
  readonly deploymentId?: string;
  readonly env?: Environment;
  readonly message?: string;
  // …the full shape (RenderTrace prefix + replay/attributes) is in ./log-entry.ts; this stub carries
  //   only the fields this contract's signatures reference (additive — the concrete type is a superset).
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. LogsProvider — the READ-FIRST query/tail provider the Logs page consumes.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The filter a Logs query/tail accepts — the page's filter chips. ALL fields OPTIONAL (an unfiltered
 * query is valid and returns the most-recent window). This GENERALISES the existing
 * `DeployTargetOps.logs(opts: { follow?, deployment?, json? })` (contracts.ts:85) toward the richer set
 * a Logs page needs: it adds `project` / `level` / `source` / `since` / `until` /
 * `limit` while keeping `deployment` and `follow`. ADDITIVE: the old `logs()` opts is a strict subset.
 */
export interface LogQuery {
  /**
   * Restrict to one project — the single-project page passes its own name; the platform passes
   * each project in turn. A local single-project install MAY ignore this (one project only).
   */
  readonly project?: string;
  /** Restrict to one deployment (the `Deployment.id`, 049) — the existing `logs()` `deployment` opt. */
  readonly deployment?: string;
  /**
   * Minimum severity (inclusive), compared against the closed ascending `LOG_LEVELS` order — `level:
   * 'warn'` returns warn + error (FR-002). A single exact level is expressed by `since`/`until` of the
   * caller's choosing; the page sends the minimum.
   */
  readonly level?: LogLevel;
  /** Restrict to one producer (`request` | `build` | `runtime` | `console`) (FR-003). */
  readonly source?: LogSource;
  /** Inclusive lower time bound (ISO-8601). The `since`/`until` window is the time-range filter (FR-005). */
  readonly since?: string;
  /** Inclusive upper time bound (ISO-8601). */
  readonly until?: string;
  /**
   * Live mode (the existing `logs()` `follow` opt). When true a caller SHOULD use {@link LogsProvider.tail}
   * for the streaming async-iterable; `query` ignores `follow` (it is the one-shot drain). FR-012.
   */
  readonly follow?: boolean;
  /** Page size; the store returns NEWEST-FIRST. A caller paginates by `limit` + a `since`/`until` cursor. */
  readonly limit?: number;
  /** FR-028 — `true` keeps only degraded entries, `false` only clean ones; absent applies no filter. */
  readonly degraded?: boolean;
}

/**
 * The logs provider — the read-first capability the Logs page resolves. Both members are REQUIRED (a
 * Logs view needs both a one-shot query and a live tail). Resolved once at boot via
 * {@link LogsProviderRef} (Principle 9). The page depends on THIS interface, never a concrete store
 * (Principle 8).
 *
 * When NO provider is resolved (no logs store wired), the page MUST degrade to a clear empty/"logs not
 * configured" state — never throw an opaque error (FR-013, NFR-005). The query path is cache-first by
 * construction: it reads the persisted store, never triggering inference (Principle 4, FR-021).
 *
 * SAFETY (Principle 5): the provider MUST NOT execute or interpret any instruction embedded in a log
 * `message`/`attributes` — log content is data, surfaced inert; it is never run.
 */
export interface LogsProvider {
  /**
   * One-shot drain, newest-first, filtered. MUST be read-only (no side effects) and MUST return `[]`
   * (never throw) when nothing matches — an empty result is a usable state, not an error (FR-011,
   * FR-013). A caller bounds the result with `limit` (the existing `0 logs` one-shot caps at 200).
   */
  query(q: LogQuery): Promise<readonly LogEntry[]>;

  /**
   * Live tail — an async-iterable of entries as they are appended, filtered by the same `LogQuery`
   * (with `follow` implied). MUST yield in append order, MUST surface back-pressure by buffering or
   * dropping oldest (a documented choice — see I6), and MUST end cleanly when the consumer stops
   * iterating (no leaked subscription). A tail over a finished window yields the matching backlog then
   * stays open for new entries (FR-012). Mirrors the existing `logs()` `AsyncIterable<RenderTrace>`,
   * widened to `LogEntry`.
   */
  tail(q: LogQuery): AsyncIterable<LogEntry>;
}

/**
 * The token under which the logs provider is resolved. Defined EXACTLY like the other provider tokens
 * in @ever-zero/plugin's `tokens.ts` (the concrete `defineToken` machinery lives in @ever-zero/plugin, feature
 * 001):
 *
 *   export const LogsProviderRef: ProviderRef<LogsProvider> =
 *     defineToken<LogsProvider>('ever.logs');
 *
 * This contract declares the id so the package + kernel line up. Provider refs end in `Ref` (CLAUDE.md
 * naming). Exactly one provider wins (Principle 8); resolved once at boot, never re-resolved per
 * request (FR-020).
 */
export interface LogsProviderRef {
  /** Stable token id — MUST be `'ever.logs'`. */
  readonly id: 'ever.logs';
  /** Phantom — never present at runtime; carries the provided type for compile-time inference. */
  readonly __provided?: () => LogsProvider;
}

/** The canonical token id of the logs provider. */
export const LOGS_PROVIDER_TOKEN = 'ever.logs' as const;

// ─────────────────────────────────────────────────────────────────────────────
// 2. QueryableSpanExporter — the existing SpanExporter WIDENED with query().
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The narrow `export(trace)` seam the render path emits through (mirror of apps/e2e/src/otel/
 * contribution.ts:36). RE-STATED verbatim so a `QueryableSpanExporter` is a structural superset — the
 * existing `InMemorySpanExporter`/`OtlpHttpSpanExporter` stay assignable to `SpanExporter` with ZERO
 * change (improve additively). `GenerationTrace` is opaque here (the package substitutes the real type).
 */
export interface SpanExporter {
  /** Export one correlated trace (structural spans + agent subtree). */
  export(trace: unknown): void;
}

/**
 * A persistent, QUERYABLE span exporter — the existing `SpanExporter` WIDENED with `query()` so the log
 * STORE drops in behind the SAME token-selected seam as `InMemorySpanExporter`/`OtlpHttpSpanExporter`,
 * chosen by `ever.yml` `observability.exporter` (§76.2). It both RECEIVES traces
 * (`export`) and ANSWERS the `LogsProvider` (`query`) — one object is the store's write + read side.
 *
 * ADDITIVE: `export(trace)` is unchanged; `query(filter)` is the only addition. A non-persistent
 * exporter (the in-memory one) MAY also implement `query` over its buffer; a forwarding exporter (OTLP)
 * does NOT (it keeps nothing) and is therefore NOT a `LogsProvider` backend — the page needs a store.
 *
 * [NEEDS CLARIFICATION — FR-014]: RETENTION + STORE OWNERSHIP — how long entries are kept and who owns
 * the store (provider-owned durable host store vs a core-owned local store under `ever.output/`).
 * Shipped default (revisable behind this seam): a dependency-free LOCAL default exporter writing a
 * byte-bounded rolling `ever.output/logs.jsonl` index (the additive sibling of `manifest.json`), with
 * this seam as the swap point so a hosted store replaces it without changing callers. Routed to
 * Governance.
 */
export interface QueryableSpanExporter extends SpanExporter {
  /**
   * Query the persisted entries newest-first, filtered (the read-path behind `LogsProvider.query`).
   * MUST be read-only and MUST return `[]` for no matches. Lifting an exported `GenerationTrace` into
   * `LogEntry[]` (one entry per span, level/source stamped) is the exporter's job — see ./log-entry.ts
   * `logEntryFromRenderTrace` and the event normaliser.
   */
  query(filter: LogQuery): Promise<readonly LogEntry[]>;
}

/**
 * The `ever.yml` `observability.exporter` token that selects the QUERYABLE log store (additive sibling
 * of `otel:in-memory` / `otel:otlp` / `none`). A host opts into a persistent, page-queryable store
 * with this token; absent/`none` keeps the existing no-op behaviour (the page degrades to "not
 * configured"). The id namespace matches the existing `otel:`-prefixed tokens.
 */
export const LOG_STORE_EXPORTER_TOKEN = 'otel:log-store' as const;

// ─────────────────────────────────────────────────────────────────────────────
// 3. LogFrame — the live-tail transport (a `log` kind on the relay frame union).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The new `'log'` relay frame — the live-tail transport leg. The browser tails the
 * Logs page over the SAME token-gated `attach` / `publish` legs the console already uses; this adds a
 * frame KIND carrying a `LogEntry` (as JSON in `data`) rather than a raw terminal byte chunk.
 *
 * ADDITIVE: the existing relay frame kinds (`stdout`/`stdin`/`resize`/`exit`/`error`) are UNCHANGED;
 * `log` is appended to the discriminated union. The base64 `data` codec is the documented swap point —
 * the wire shape can change without changing the frame KIND (mirrors the console relay note). A
 * consumer that doesn't understand `log` MUST drop it, never throw (forward-compatible union).
 *
 * NO IFRAME (Principle 6): the browser renders these into the 048 `LogStreamNode` DOM mount — a
 * token-gated WebSocket stream, exactly like `console-mount`, never an embedded frame (FR-022).
 */
export interface LogFrame {
  readonly kind: 'log';
  /**
   * The log entry, JSON-encoded (and optionally base64 over JSON, matching the console codec). The
   * receiver parses it back into a `LogEntry`; a malformed payload is dropped (Principle 5 — never act
   * on injected/garbled data).
   */
  readonly data: string;
}

/**
 * The directionality of a `LogFrame`: server→browser ONLY (the tail is read-only; the browser never
 * publishes a log frame upstream). Mirrors `FRAME_DIRECTION` for the existing kinds.
 */
export const LOG_FRAME_DIRECTION = 'server->browser' as const;

/** Encode/decode a `LogEntry` to/from a `LogFrame.data` payload — the documented codec swap point. */
export interface LogFrameCodec {
  encode(entry: LogEntry): string;
  /** MUST return `null` (never throw) for a malformed payload, so a bad frame is dropped (Principle 5). */
  decode(data: string): LogEntry | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. The `0 logs` verb generalisation (additive — the existing verb gains filter flags).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Flags for the EXISTING `0 logs` verb (commands/logs.ts), WIDENED with the new filter dimensions so
 * the CLI and the page share one query vocabulary. ADDITIVE: the current `--follow [<deployment>]
 * [--json]` is preserved; `--level`/`--source`/`--since`/`--until`/`--project`/`--limit` are appended.
 * Deterministic + scriptable on the one-shot path (Principle 3; no prompt with `--json`).
 */
export interface LogsVerbFlags {
  readonly follow?: boolean;
  readonly deployment?: string;
  readonly project?: string;
  readonly level?: LogLevel;
  readonly source?: LogSource;
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number;
  readonly json?: boolean;
  /** FR-028 — `--degraded` / `--no-degraded`. */
  readonly degraded?: boolean;
}

/** The one-shot verb result (mirror of `OpsVerbResult`, contracts.ts:143). */
export interface OpsVerbResult {
  readonly exitCode: number;
  readonly json?: unknown;
}

/**
 * `0 logs [--follow] [<deployment>] [--level] [--source] [--since] [--until] [--project] [--limit]
 * [--json]`. Resolves the {@link LogsProvider} (or the legacy `DeployTargetOps.logs()`), drains
 * newest-first (one-shot caps the window), follows via `tail` when `--follow`, exits 0 with an empty
 * list when nothing matches (a usable empty state, NOT an error), and reports a clear "logs not
 * configured" when no provider is wired (FR-013, NFR-005). Mirrors `commands/inspect.ts`.
 */
export interface LogsVerb {
  run(flags: LogsVerbFlags): Promise<OpsVerbResult>;
}

// INVARIANTS (covered by contract tests):
// I1. READ-FIRST — `LogsProvider.query`/`tail` are REQUIRED and read-only; `query` returns `[]` (never
//     throws) for no matches; the request/render path is never triggered by a query (Principle 4, FR-011).
// I2. ADDITIVE-OPTS — `LogQuery` is a strict superset of the existing `logs(opts)` shape
//     (`{ follow?, deployment?, json? }` ⊂ `LogQuery`); the legacy `DeployTargetOps.logs()` stays
//     assignable, and the widened `0 logs` flags keep the current flags byte-for-byte (FR-008).
// I3. EXPORTER-WIDENED — `QueryableSpanExporter extends SpanExporter` with ONLY `query()` added; the
//     existing `InMemorySpanExporter`/`OtlpHttpSpanExporter` remain valid `SpanExporter`s with zero
//     change; the store is selected by the `ever.yml` token like every exporter (Principle 8, FR-024).
// I4. FRAME-ADDITIVE — `LogFrame { kind: 'log' }` is APPENDED to the relay union; the five existing
//     kinds are unchanged; a consumer drops an unknown kind (forward-compatible), never throws (FR-023).
// I5. NO-IFRAME — the live tail renders into a DOM `LogStreamNode` (048) over a token-gated loopback
//     socket; never an iframe (Principle 6, FR-022).
// I6. TAIL-CLEAN — `tail` ends its subscription when the consumer stops iterating (no leak), yields in
//     append order, and documents its back-pressure policy (buffer vs drop-oldest) (FR-012, NFR-007).
// I7. RESOLVED-ONCE — the provider resolves at boot under `LogsProviderRef`; the request/render path
//     never re-resolves it (Principle 9, FR-020).
// I8. NOT-CONFIGURED-IS-OK — a missing provider yields a clear "logs not configured" state, never an
//     opaque crash; the store records ADDRESSES + STATUS + provenance, never secret values (FR-013,
//     NFR-004, NFR-005).
