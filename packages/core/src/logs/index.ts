/**
 * @ever-zero/core — the canonical LOGS shapes (feature 050-logs; design §15.2, §76.2, §7, §62).
 *
 * The vendored, self-contained source of truth for the Logs seams (contracts are vendored, never
 * imported from docs/specs — the in-source copy of docs/specs/050-logs/contracts/log-entry.ts +
 * logs-provider.ts):
 *
 *   - `LogEntry` EXTENDS the existing `RenderTrace` (apps/cli/src/ops/contracts.ts, vendored from
 *     034) — `requestId`/`route`/`tier`/`cacheHit`/`provenance`/`timestamp` are kept VERBATIM and
 *     WIDENED with the three dimensions a Logs page filters on: `level`, `source`, `deploymentId`
 *     (+ optional `env`/`message`/`replay`/`attributes`). A bare `RenderTrace` is a structural
 *     prefix of a `LogEntry` (050 FR-001, NFR-010 — additive, never narrowed).
 *   - `LogEvent` TIGHTENS the open `ObservabilityContribution.Event` (`Record<string, unknown>`,
 *     ../lifecycle) for the logs path ONLY — the open `Event` and `emit`'s signature are UNCHANGED
 *     (050 FR-006). A logs sink narrows an incoming `Event` via {@link isLogEvent}.
 *   - `LogsProvider` (`query`/`tail`) — the read-first provider the Logs page + `0 logs` consume,
 *     resolved once at boot under `LogsProviderRef = 'ever.logs'` (@ever-zero/plugin tokens.ts; 050
 *     FR-011/FR-020). `LogQuery` is a strict SUPERSET of the legacy `logs(opts)` shape (FR-012).
 *   - The pure lift adapters {@link logEntryFromRenderTrace} / {@link logEntryFromEvent} (FR-008)
 *     so the existing render-trace path and the runtime step events feed a store with NO field loss.
 *
 * Constitution: Principle 5 (grounded, provenance-carrying; a level is never fabricated from
 * message text — see `LogLevelInference`), Principle 7 (one `LogEntry` projects to a human table
 * row AND an agent JSON row — bi-modal by construction, FR-007), Principle 9 (secrets BY NAME —
 * `message`/`attributes` must never carry a secret VALUE; a sink masks token-shaped values).
 * Vendor-free: pure structural types + pure functions; no store, no transport, no dependency.
 */

// ─────────────────────────────────────────────────────────────────────────────
// The RenderTrace companion shapes (mirror of the vendored 034 contract; §15.2, §7, §62).
// ─────────────────────────────────────────────────────────────────────────────

/** The three built-in environments (mirror of the 034 ops contract). Named envs widen elsewhere. */
export type LogEnvironment = "production" | "preview" | "development";

/**
 * The render tier a request was served at (the `RenderTrace.tier` string form — Principle 4's
 * cheap-first ladder: Tier 0 prebake → cached → template-fill → synthesis). Named `LogRenderTier`
 * because @ever-zero/core already exports the agentic `RenderTier` ('tier-1'…'tier-3'); the two ladders
 * describe the same tiers in different vocabularies and must not collide (additive, FR-001).
 */
export type LogRenderTier = "static" | "cached" | "template-fill" | "synthesis";

/**
 * The reused replay recipe (the OTel `ProvenanceKeys` shape — apps/e2e/src/otel/provenance.ts,
 * §76.2). Re-declared structurally so this module stays self-contained + vendorable; the field
 * names and key set match the Zod-backed original verbatim, so the concrete type substitutes with
 * zero churn (050 contract note; NFR-002 — a build/runtime entry can reproduce its response offline).
 */
export interface ProvenanceKeys {
  readonly intent: { readonly name: string; readonly params?: Readonly<Record<string, string>> };
  readonly groundingSnapshot: string;
  readonly dataVersion: string;
  readonly modelVersion: string;
  readonly kitVersion: string;
  readonly seed: string;
  /** 0 prebake · 1 cached · 2 template-fill · 3 synthesis (the numeric tier from provenance.ts). */
  readonly tier: 0 | 1 | 2 | 3;
  readonly cache: "hit-exact" | "hit-semantic" | "miss";
}

// ─────────────────────────────────────────────────────────────────────────────
// The two new filter dimensions (050 FR-002/FR-003 — closed, ordered sets).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Severity — closed + ASCENDING so a `level`-minimum filter is well-defined: debug < info < warn <
 * error (050 FR-002). Additive: a future level is APPENDED, never inserted in a way that reorders
 * the existing four. A producer with no real level MUST stamp `'info'`, never guess (Principle 5).
 */
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Where an entry ORIGINATED (050 FR-003) — the four producers: a per-request render trace
 * (`request`), a build-time line (`build`), a runtime telemetry step (`runtime`, the
 * `makeEmit`/`emitStep` seam), a streamed agent-console byte chunk (`console`).
 */
export const LOG_SOURCES = ["request", "build", "runtime", "console"] as const;
export type LogSource = (typeof LOG_SOURCES)[number];

/** Ascending severity rank (index into {@link LOG_LEVELS}); -1 for an unknown value. */
export function logLevelRank(level: string): number {
  return LOG_LEVELS.indexOf(level as LogLevel);
}

/** True iff `level` meets the inclusive `minimum` on the closed ascending ladder (FR-002). */
export function logLevelAtLeast(level: LogLevel, minimum: LogLevel): boolean {
  return logLevelRank(level) >= logLevelRank(minimum);
}

// ─────────────────────────────────────────────────────────────────────────────
// Degradation — WHY a response was served below its normal path (050 FR-028, additive).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The degradation kinds the runtime itself signals today (050 FR-028). Each names a way a request
 * was answered BELOW its normal path while still being served safely (never a raw/ungrounded body):
 *
 *   - `safe-template`   — the generated plan failed schema validation; the safe template served (§13, FR-009).
 *   - `claims-stripped` — ungrounded claims were stripped from the plan before serving (Principle 5).
 *   - `heal-fallback`   — the Tier-3 codegen heal loop exhausted its budget; a safe fallback served (029 §9.3).
 *   - `skeleton`        — the route was still building; the 030 skeleton served instead of a render.
 *   - `offline-agent`   — no model was provisioned; the deterministic offline provider answered.
 *
 * OPEN for additive growth: a producer MAY stamp a kind not listed here (the type keeps `string`),
 * and a consumer MUST show an unknown kind verbatim rather than drop it. Kinds are appended, never
 * renamed.
 */
export const LOG_DEGRADATION_KINDS = [
  "safe-template",
  "claims-stripped",
  "heal-fallback",
  "skeleton",
  "offline-agent",
] as const;
export type LogDegradationKind = (typeof LOG_DEGRADATION_KINDS)[number];

/**
 * One degradation a request went through (050 FR-028). `kind` is the machine key a column or
 * filter reads; `detail` is an optional short, inert human note (no secret value — Principle 9).
 */
export interface LogDegradation {
  readonly kind: LogDegradationKind | (string & {});
  readonly detail?: string;
}

/** The response header the runtime lists degradation kinds in (comma-separated, additive). */
export const DEGRADED_HEADER = "x-ever-degraded" as const;

/** A degradation kind is a short lowercase token (`[a-z0-9-]`, ≤ 64 chars) — anything else is dropped. */
const DEGRADATION_KIND_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The longest `detail` a SINK keeps — it masks token-shaped values FIRST and truncates after, so a
 * secret is never cut below the length its mask pattern needs (050 FR-016). The pure normaliser
 * below does not truncate.
 */
export const MAX_DEGRADATION_DETAIL = 200;

/**
 * Normalise an unknown value into a `LogDegradation[]` (the ingest/sink gate — 050 FR-028). Accepts
 * an array of `{ kind, detail? }` objects or bare kind strings; a kind is lower-cased and kept when
 * it is a `[a-z0-9-]` token; malformed items are dropped; kinds are de-duplicated (first wins). A
 * `detail` is kept as-is (a sink masks then truncates it — {@link MAX_DEGRADATION_DETAIL}). Returns
 * `undefined` when nothing survives, so an entry with no degradation carries no field at all
 * (byte-identical to before). Pure; never throws.
 */
export function normalizeLogDegradation(value: unknown): readonly LogDegradation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: LogDegradation[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const rawKind = typeof item === "string" ? item : (item as { kind?: unknown } | null)?.kind;
    const kind = typeof rawKind === "string" ? rawKind.trim().toLowerCase() : undefined;
    if (kind === undefined || !DEGRADATION_KIND_RE.test(kind) || seen.has(kind)) continue;
    seen.add(kind);
    const detail = typeof item === "object" && item !== null ? (item as { detail?: unknown }).detail : undefined;
    out.push(typeof detail === "string" && detail.length > 0 ? { kind, detail } : { kind });
  }
  return out.length > 0 ? out : undefined;
}

/** A header bag the degradation reader accepts (a fetch `Headers` or a plain lower-cased record). */
export type DegradationHeaders =
  | { get(name: string): string | null }
  | Readonly<Record<string, string | readonly string[] | undefined>>;

function headerValue(headers: DegradationHeaders, name: string): string | undefined {
  if (typeof (headers as { get?: unknown }).get === "function") {
    const v = (headers as { get(name: string): string | null }).get(name);
    return v ?? undefined;
  }
  const raw = (headers as Readonly<Record<string, string | readonly string[] | undefined>>)[name];
  return Array.isArray(raw) ? raw.join(",") : (raw as string | undefined);
}

/**
 * Read a served response's degradation from its headers (050 FR-028): the runtime's
 * `x-ever-degraded` list, plus the two older single-purpose signals it predates —
 * `x-ever-heal: fallback` and `x-ever-build-state: building` — so a response from a runtime that
 * does not yet emit the list is still classified. Pure; returns `undefined` for a clean response.
 */
export function logDegradationFromHeaders(headers: DegradationHeaders): readonly LogDegradation[] | undefined {
  const kinds: string[] = [];
  const listed = headerValue(headers, DEGRADED_HEADER);
  if (listed !== undefined) {
    for (const k of listed.split(",")) kinds.push(k.trim().toLowerCase());
  }
  if (headerValue(headers, "x-ever-heal")?.trim().toLowerCase() === "fallback") kinds.push("heal-fallback");
  if (headerValue(headers, "x-ever-build-state")?.trim().toLowerCase() === "building") kinds.push("skeleton");
  return normalizeLogDegradation(kinds);
}

// ─────────────────────────────────────────────────────────────────────────────
// LogEntry — the canonical structured entry (RenderTrace WIDENED, additive; FR-001..FR-005).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical Logs entry: the six `RenderTrace` fields VERBATIM (a `RenderTrace` is a structural
 * prefix — FR-001) + the filter dimensions + an optional richer payload. BI-MODAL by construction
 * (Principle 7, FR-007): one `LogEntry` projects to a human table row AND an agent JSON row from
 * the SAME object. SECRETS NEVER IN A LOG (Principle 9, NFR-004): `message`/`attributes` must not
 * carry a secret VALUE; the shipped sink masks token-shaped values before persisting (FR-016
 * shipped default: best-effort mask; routed to Governance).
 */
export interface LogEntry {
  // ── RenderTrace prefix (verbatim mirror — DO NOT change shape; FR-001) ──
  /** Correlates a console frame, a render trace, and a deployment — the JOIN KEY (FR-018). */
  readonly requestId: string;
  /** The route the entry pertains to (`'/'`, `'/jobs/123'`, …). Empty for a non-request entry. */
  readonly route: string;
  /** The render tier served (Principle 4). `'static'` for a non-request entry. */
  readonly tier: LogRenderTier;
  /** Whether the cache answered (Principle 4). */
  readonly cacheHit: boolean;
  /** The minimal request provenance (model · version · seed) — the `RenderTrace` triple. */
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  /** ISO-8601 timestamp — the PRIMARY sort + the `since`/`until` filter axis (FR-005). */
  readonly timestamp: string;

  // ── NEW filter dimensions (additive; FR-002/FR-003/FR-004) ──
  /** Severity (FR-002). A producer with no real level stamps `'info'` (Principle 5). */
  readonly level: LogLevel;
  /** Originating producer (FR-003). */
  readonly source: LogSource;
  /** The `Deployment.id` (049) this entry belongs to, when known (FR-004). */
  readonly deploymentId?: string;
  /** The environment, when known. */
  readonly env?: LogEnvironment;

  // ── optional richer payload (additive) ──
  /** The human/agent-readable line — inert DATA, never executed (FR-017); no secret value. */
  readonly message?: string;
  /** The full replay recipe when the entry came from the structural trace path (NFR-002). */
  readonly replay?: ProvenanceKeys;
  /** JSON-safe PRIMITIVE attributes only — deterministic + diffable (FR-009); no secret value. */
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  /**
   * How the request was served BELOW its normal path, when it was (050 FR-028) — e.g. the safe
   * template, a heal fallback, the building skeleton. ABSENT on a clean entry (never an empty array).
   */
  readonly degradation?: readonly LogDegradation[];
}

/** The `RenderTrace` prefix shape the lift adapter accepts (mirror of the vendored 034 contract). */
export interface RenderTraceLike {
  readonly requestId: string;
  readonly route: string;
  readonly tier: LogRenderTier;
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/**
 * Lift an existing `RenderTrace` into a `LogEntry` (the additive adapter — FR-008). Stamps the
 * default `level: 'info'` / `source: 'request'` (a render trace is, by origin, a request entry),
 * carrying through any known `deploymentId`/`env`. PURE: never mutates its input; the produced
 * entry's `RenderTrace` prefix equals `trace` field-for-field (invariant I1).
 */
export function logEntryFromRenderTrace(
  trace: RenderTraceLike,
  extra: {
    readonly deploymentId?: string;
    readonly env?: LogEnvironment;
    readonly level?: LogLevel;
    /** The request's degradation (e.g. from {@link logDegradationFromHeaders}) — 050 FR-028. */
    readonly degradation?: readonly LogDegradation[];
  } = {},
): LogEntry {
  const degradation = normalizeLogDegradation(extra.degradation);
  return {
    requestId: trace.requestId,
    route: trace.route,
    tier: trace.tier,
    cacheHit: trace.cacheHit,
    provenance: trace.provenance,
    timestamp: trace.timestamp,
    level: extra.level ?? "info",
    source: "request",
    ...(extra.deploymentId !== undefined ? { deploymentId: extra.deploymentId } : {}),
    ...(extra.env !== undefined ? { env: extra.env } : {}),
    ...(degradation !== undefined ? { degradation } : {}),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// LogEvent — the typed tightening of the open observability Event (FR-006/FR-008).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The structured event a logs SINK consumes — a typed SUBTYPE of the open
 * `ObservabilityContribution.Event` (`Record<string, unknown>`, ../lifecycle). Every field is a
 * known key on the open bag, so a `LogEvent` IS an `Event`; the sink narrows an arbitrary `Event`
 * via {@link isLogEvent}. ADDITIVE: the open `Event` and `emit`'s parameter are UNCHANGED (FR-006).
 */
export interface LogEvent {
  /** Discriminant the sink keys on — present iff this `Event` is a structured log event. */
  readonly kind: "log";
  readonly level: LogLevel;
  readonly source: LogSource;
  /** ISO-8601 timestamp (the `at` the runtime's `emitStep` already stamps). */
  readonly at: string;
  /** The namespace the runtime stamps (`'materialize'` | `'channels'` | …). */
  readonly ns?: string;
  /** The correlation join key (FR-018). */
  readonly requestId?: string;
  readonly deploymentId?: string;
  readonly route?: string;
  /** The message line (never a secret value — Principle 9). */
  readonly message?: string;
  /** Primitive, JSON-safe attributes (no secret values). */
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  /** The request's degradation, when it was served below its normal path (050 FR-028). */
  readonly degradation?: readonly LogDegradation[];
  /** Open-bag compatibility: a `LogEvent` is still an `Event`; extra keys are tolerated + ignored. */
  readonly [key: string]: unknown;
}

/**
 * The narrowing guard a logs sink runs on an incoming open `Event`: true iff it carries
 * `kind: 'log'` AND a valid `level`/`source`/`at` — so a non-log `Event` (e.g. a raw materialize
 * step) is IGNORED, never mis-persisted (FR-006). Pure; never throws.
 */
export function isLogEvent(e: Record<string, unknown>): e is LogEvent {
  if (e === null || typeof e !== "object") return false;
  if (e["kind"] !== "log") return false;
  if (logLevelRank(String(e["level"])) < 0) return false;
  if (!LOG_SOURCES.includes(e["source"] as LogSource)) return false;
  return typeof e["at"] === "string" && e["at"].length > 0;
}

/**
 * Normalise a recognised {@link LogEvent} into the canonical {@link LogEntry} (the sink's
 * normaliser — FR-008). Non-request defaults: `tier: 'static'`, `cacheHit: false`, an empty
 * provenance triple when the event carries none. Only PRIMITIVE attribute values survive (FR-009).
 */
export function logEntryFromEvent(e: LogEvent): LogEntry {
  const attributes = primitiveAttributes(e.attributes);
  const degradation = normalizeLogDegradation(e.degradation);
  return {
    requestId: typeof e.requestId === "string" ? e.requestId : "",
    route: typeof e.route === "string" ? e.route : "",
    tier: "static",
    cacheHit: false,
    provenance: { model: "", version: "", seed: 0 },
    timestamp: e.at,
    level: e.level,
    source: e.source,
    ...(typeof e.deploymentId === "string" ? { deploymentId: e.deploymentId } : {}),
    ...(typeof e.message === "string" ? { message: e.message } : {}),
    ...(attributes !== undefined ? { attributes } : {}),
    ...(degradation !== undefined ? { degradation } : {}),
  };
}

/** Keep only JSON-safe primitive attribute values (string|number|boolean) — FR-009 invariant I7. */
export function primitiveAttributes(
  bag: unknown,
): Readonly<Record<string, string | number | boolean>> | undefined {
  if (bag === null || typeof bag !== "object") return undefined;
  const out: Record<string, string | number | boolean> = {};
  let any = false;
  for (const [k, v] of Object.entries(bag as Record<string, unknown>)) {
    if (typeof v === "string" || typeof v === "boolean") {
      out[k] = v;
      any = true;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
      any = true;
    }
  }
  return any ? out : undefined;
}

/**
 * Validate an unknown value as a {@link LogEntry} (the codec/store's honest gate — a malformed
 * line/frame is DROPPED, never thrown on; Principle 5). Checks the required RenderTrace prefix +
 * the closed level/source sets; optional fields are checked only when present.
 */
export function isLogEntry(value: unknown): value is LogEntry {
  if (value === null || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  if (typeof e["requestId"] !== "string") return false;
  if (typeof e["route"] !== "string") return false;
  if (!["static", "cached", "template-fill", "synthesis"].includes(e["tier"] as string)) return false;
  if (typeof e["cacheHit"] !== "boolean") return false;
  const p = e["provenance"] as Record<string, unknown> | null | undefined;
  if (p === null || typeof p !== "object") return false;
  if (typeof p["model"] !== "string" || typeof p["version"] !== "string" || typeof p["seed"] !== "number") {
    return false;
  }
  if (typeof e["timestamp"] !== "string" || e["timestamp"].length === 0) return false;
  if (logLevelRank(String(e["level"])) < 0) return false;
  if (!LOG_SOURCES.includes(e["source"] as LogSource)) return false;
  if (e["deploymentId"] !== undefined && typeof e["deploymentId"] !== "string") return false;
  if (e["message"] !== undefined && typeof e["message"] !== "string") return false;
  // `degradation` is NOT a reason to drop a record (050 FR-028): a missing, `null`, empty or
  // malformed value is normalised away by {@link withNormalizedDegradation}, never rejected — a
  // producer's bad optional field must not lose the whole log line.
  return true;
}

/**
 * Return `entry` with its `degradation` normalised (050 FR-028): a well-formed list is kept (kinds
 * lower-cased, de-duplicated), anything else — `null`, `[]`, a string, malformed items — is removed.
 * The SAME object comes back when nothing changes. Stores and frame decoders run this after
 * {@link isLogEntry}. Pure.
 */
export function withNormalizedDegradation(entry: LogEntry): LogEntry {
  const raw = (entry as { degradation?: unknown }).degradation;
  if (raw === undefined) return entry;
  const normalized = normalizeLogDegradation(raw);
  if (normalized !== undefined && JSON.stringify(normalized) === JSON.stringify(raw)) return entry;
  const { degradation: _dropped, ...rest } = entry as LogEntry & { degradation?: unknown };
  void _dropped;
  return normalized !== undefined ? { ...rest, degradation: normalized } : rest;
}

// ─────────────────────────────────────────────────────────────────────────────
// Level inference seam (FR-010 — the merged stdout/stderr problem).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The seam that resolves a console byte chunk's level (stdout and stderr are merged into one
 * stream today). A producer that genuinely knows the stream supplies the real level; the default
 * classifier is CONSERVATIVE and MUST NOT manufacture `'error'` by scanning message text
 * (Principle 5 — no hallucinated severity). Shipped default (FR-010, routed to Governance):
 * stderr → `'warn'`, stdout → `'info'`, unknown/merged → `'info'`.
 */
export interface LogLevelInference {
  infer(input: { readonly stream?: "stdout" | "stderr"; readonly text: string }): LogLevel;
}

// ─────────────────────────────────────────────────────────────────────────────
// LogsProvider — the READ-FIRST query/tail seam (FR-011/FR-012/FR-020/FR-021).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The filter a Logs query/tail accepts — ALL optional (an unfiltered query is valid and returns
 * the most-recent window). A strict SUPERSET of the legacy `DeployTargetOps.logs(opts:
 * { follow?, deployment?, json? })` (FR-012 — additive; the legacy opts stay assignable).
 */
export interface LogQuery {
  /** Restrict to one project (the platform passes each project; a single-project install may ignore). */
  readonly project?: string;
  /** Restrict to one deployment (the `Deployment.id`, 049) — the legacy `deployment` opt. */
  readonly deployment?: string;
  /** MINIMUM severity (inclusive) on the closed ascending ladder — `warn` returns warn + error. */
  readonly level?: LogLevel;
  /** Restrict to one producer. */
  readonly source?: LogSource;
  /** Inclusive lower ISO-8601 time bound. An unparseable/inverted bound is DROPPED (FR-025). */
  readonly since?: string;
  /** Inclusive upper ISO-8601 time bound. */
  readonly until?: string;
  /** Live mode (the legacy `follow` opt) — callers use {@link LogsProvider.tail}; `query` ignores it. */
  readonly follow?: boolean;
  /** Page size; `query` returns NEWEST-FIRST. */
  readonly limit?: number;
  /**
   * Degradation filter (050 FR-028, additive): `true` keeps only degraded entries, `false` only
   * clean ones; absent applies no filter (the legacy shape stays assignable).
   */
  readonly degraded?: boolean;
}

/**
 * The logs provider the Logs page + `0 logs` resolve ONCE at boot under `LogsProviderRef`
 * (`'ever.logs'`, @ever-zero/plugin — FR-011/FR-020, Principles 8/9). The query path is CACHE-FIRST by
 * construction: it reads a persisted store, never triggering inference (Principle 4, FR-021), and
 * NEVER executes/interprets log content (FR-017). When no provider resolves the page/CLI degrade
 * to a clear "logs not configured" state (FR-013, NFR-005).
 */
export interface LogsProvider {
  /** One-shot drain, NEWEST-FIRST, filtered. Read-only; `[]` (never a throw) for no matches. */
  query(q: LogQuery): Promise<readonly LogEntry[]>;
  /**
   * Live tail — matching entries as they are appended, in APPEND order; ends cleanly when the
   * consumer stops iterating (no leaked subscription — NFR-007); back-pressure is bounded by a
   * documented buffer/drop-oldest policy (the shipped local store drops OLDEST at its cap).
   */
  tail(q: LogQuery): AsyncIterable<LogEntry>;
}

/** The canonical token id of the logs provider (`LogsProviderRef` in @ever-zero/plugin mints it). */
export const LOGS_PROVIDER_TOKEN = "ever.logs" as const;

// ─────────────────────────────────────────────────────────────────────────────
// Pure query matching (shared by the store, provider, page, and CLI — one vocabulary, FR-012).
// ─────────────────────────────────────────────────────────────────────────────

/** Parse an ISO bound to epoch ms; `undefined` (bound DROPPED — FR-025) when unparseable. */
function parseBound(iso: string | undefined): number | undefined {
  if (iso === undefined) return undefined;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : t;
}

/**
 * TOTAL query predicate: does `entry` match every set dimension of `q`? Unparseable time bounds
 * are dropped (the window widens — FR-025's shipped default for an inverted/bad bound; routed to
 * Governance under FR-009). `follow`/`limit`/`project` do not narrow a single entry here
 * (`project` scoping is the store/host's concern; a single-project store ignores it).
 */
export function matchesLogQuery(entry: LogEntry, q: LogQuery): boolean {
  if (q.level !== undefined && !logLevelAtLeast(entry.level, q.level)) return false;
  if (q.source !== undefined && entry.source !== q.source) return false;
  if (q.deployment !== undefined && entry.deploymentId !== q.deployment) return false;
  if (q.degraded !== undefined && (Array.isArray(entry.degradation) && entry.degradation.length > 0) !== q.degraded) {
    return false;
  }
  const t = Date.parse(entry.timestamp);
  const since = parseBound(q.since);
  const until = parseBound(q.until);
  // An inverted window (since > until) drops BOTH bounds — widen, never throw (FR-025).
  if (since !== undefined && until !== undefined && since > until) return true;
  if (since !== undefined && !Number.isNaN(t) && t < since) return false;
  if (until !== undefined && !Number.isNaN(t) && t > until) return false;
  return true;
}

/** Filter + sort NEWEST-FIRST + apply `limit` (the `query` contract's one-shot shape, FR-011). */
export function filterLogEntries(entries: readonly LogEntry[], q: LogQuery): LogEntry[] {
  const matched = entries.filter((e) => matchesLogQuery(e, q));
  matched.sort((a, b) => {
    const ta = Date.parse(a.timestamp);
    const tb = Date.parse(b.timestamp);
    if (Number.isNaN(ta) || Number.isNaN(tb) || ta === tb) return 0;
    return tb - ta; // newest first
  });
  const limit = q.limit !== undefined && Number.isFinite(q.limit) && q.limit > 0 ? Math.floor(q.limit) : undefined;
  return limit !== undefined ? matched.slice(0, limit) : matched;
}
