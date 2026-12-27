/**
 * Contract: log-entry
 * Feature: 050-logs (a Logs view for a single project; the platform wraps it for all projects)
 *
 * The canonical structured LOG ENTRY the Logs page filters on, and the typed LOG EVENT that tightens
 * the observability collection seam for the logs path. Both seams are ADDITIVE: nothing existing is
 * removed or narrowed.
 *
 * WHAT THIS EXTENDS (do not reinvent):
 *   - `LogEntry` EXTENDS the existing `RenderTrace` (apps/cli/src/ops/contracts.ts:36, vendored from
 *     034) — `requestId` / `route` / `tier` / `cacheHit` / `provenance` / `timestamp` are kept
 *     verbatim and WIDENED with the three dimensions a Logs page filters on but `RenderTrace` lacks:
 *     `level`, `source`, and `deploymentId`. A bare `RenderTrace` is therefore a valid `LogEntry`
 *     prefix; an adapter lifts a `RenderTrace` into a `LogEntry` by stamping a default level/source.
 *   - `ProvenanceKeys` (the OTel replay recipe — apps/e2e/src/otel/provenance.ts) is REUSED for the
 *     richer provenance carried on a build/runtime entry; the contract re-declares its shape opaquely
 *     so this file stays self-contained + vendorable, but the field name + key set match verbatim so
 *     a host substitutes the real Zod-backed type with zero churn.
 *   - `LogEvent` TIGHTENS `ObservabilityContribution.Event` (core/src/lifecycle/index.ts:238, an open
 *     `Record<string, unknown>`) for the logs path ONLY — the open `Event` bag is unchanged; this is a
 *     structured SUBTYPE the logs sink consumes (a sink narrows an incoming `Event` to a `LogEvent`).
 *
 * Grounding: design §15.2 (provenance-rich traces — strictly richer than a bare host log, Principle 5),
 * §76.2 (the structural trace + the provenance/replay keys), §7 (render tiers), §62 (deployment id /
 * env). Spec 050 FR-001..FR-009, FR-018, FR-019, NFR-001..NFR-004. Constitution Principles 5 (grounded,
 * provenance-carrying output; never execute injected instructions), 1 (facts not code), 7 (bi-modal —
 * one entry projects to a human table and an agent JSON row), 9 (secrets by name — never in a log).
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated companion shapes (mirror the real types; kept here so this file stands alone).
// ─────────────────────────────────────────────────────────────────────────────

/** The three built-in environments (mirror of contracts.ts:22, 034). Named envs widen this elsewhere. */
export type Environment = 'production' | 'preview' | 'development';

/**
 * The render tier a request was served at (mirror of `RenderTrace.tier`, contracts.ts:39). The cheap-
 * first ladder (Principle 4): `static` (Tier 0 prebake), `cached` (Tier 1), `template-fill` (Tier 2),
 * `synthesis` (Tier 3 — the earned exception).
 */
export type RenderTier = 'static' | 'cached' | 'template-fill' | 'synthesis';

/**
 * Opaque stand-in for `ProvenanceKeys` (apps/e2e/src/otel/provenance.ts). REUSED verbatim — the
 * package substitutes the real Zod-backed type. Carried so a build/runtime entry's replay recipe
 * (intent · dataVersion · seed · model/kit/cache) rides the log entry without re-inventing it
 * (§76.2, NFR-002). Only the fields the page reads are spelled out; the concrete
 * type is a superset.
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
  readonly cache: 'hit-exact' | 'hit-semantic' | 'miss';
}

// ─────────────────────────────────────────────────────────────────────────────
// The missing filter dimensions a Logs page needs.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Severity. The dimension console output LACKS today: `pty.ts`/`session-host.ts` merge stdout AND
 * stderr into one byte stream with no level. A producer that has no real level MUST
 * stamp `'info'` rather than guess — see {@link LogLevelInference}.
 *
 * MUST be a closed, ordered set so a filter `level >= 'warn'` is well-defined: debug < info < warn <
 * error. Additive: a future level is appended, never inserted in a way that reorders the existing four.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Stable ascending severity order so `level` filters compare numerically. Index = severity rank. */
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/**
 * Where a log entry ORIGINATED — the second filter dimension. Distinguishes the four producers the design identified as unrelated, non-queryable surfaces today (GAP 7):
 *   - `request`  — a per-request render/runtime trace (the `RenderTrace` source; §15.2).
 *   - `build`    — a build-time line (the only build-log notion today is `InspectReport.buildLog`,
 *                  an opaque string with no producer; this is its structured form).
 *   - `runtime`  — a runtime telemetry step (the `makeEmit`/`emitStep` materialize+channels seam).
 *   - `console`  — a streamed agent-console byte chunk (the relay frame source; today level-less).
 */
export type LogSource = 'request' | 'build' | 'runtime' | 'console';

/** The closed source set (for `NODE_KINDS`-style registration + filter UIs). */
export const LOG_SOURCES = ['request', 'build', 'runtime', 'console'] as const;

// ─────────────────────────────────────────────────────────────────────────────
// LogEntry — the canonical structured entry (RenderTrace WIDENED, additive).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical Logs entry. EXTENDS the existing `RenderTrace` (contracts.ts:36) — the six
 * `RenderTrace` fields are re-stated verbatim (a `RenderTrace` is a structural prefix of a
 * `LogEntry`) and WIDENED with the three filter dimensions a Logs page needs. ADDITIVE: no
 * `RenderTrace` field is changed; a host lifts a `RenderTrace` into a `LogEntry` via
 * {@link logEntryFromRenderTrace}.
 *
 * BI-MODAL by construction (Principle 7): one `LogEntry` projects to a human table row (048
 * `TableNode`) AND an agent JSON row from the SAME object — never two authored shapes (FR-007/NFR-003).
 *
 * SECRETS NEVER IN A LOG (Principle 9, NFR-004): a producer MUST NOT place a secret VALUE in `message`
 * or `attributes`; secrets are referenced by name. A sink SHOULD redact a value that looks like a
 * token before persisting. [NEEDS CLARIFICATION — FR-016: whether redaction is enforced by the store
 * (reject) or best-effort (mask). Shipped default: best-effort mask of token-shaped values.]
 *
 * PLATFORM SUPERSET: the platform's own `LogEntry` (its durable host store + Prisma
 * `Log` row) is a structural SUPERSET of this canonical shape — it MAY add org/tenant/host columns, but
 * it MUST stay ASSIGNABLE TO this `LogEntry` (the six `RenderTrace` fields keep their EXACT
 * required-ness — `requestId`/`route`/`tier`/`cacheHit`/`provenance`/`timestamp` stay required, never
 * loosened to optional — and `level`/`source` stay required). So a platform `LogEntry` flows back
 * through this framework page/CLI unchanged (FR-001, NFR-010); the platform only widens, never narrows.
 */
export interface LogEntry {
  // ── RenderTrace fields (verbatim mirror of contracts.ts:36 — DO NOT change shape) ──
  /** Correlates a console frame, a render trace, and an entry — the JOIN KEY. */
  readonly requestId: string;
  /** The route the entry pertains to (`'/'`, `'/jobs/123'`, …). Empty for a non-request entry. */
  readonly route: string;
  /** The render tier served (Principle 4). Present for a `request` entry; omitted-as-`'static'` else. */
  readonly tier: RenderTier;
  /** Whether the cache answered (Principle 4). */
  readonly cacheHit: boolean;
  /** The minimal request provenance (model · version · seed) — the `RenderTrace` triple. */
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  /** ISO-8601 timestamp. The PRIMARY sort + the `since`/`until` filter axis (FR-005). */
  readonly timestamp: string;

  // ── NEW dimensions a Logs page filters on (FR-002/FR-003) ──
  /** Severity (FR-002). A producer with no real level MUST stamp `'info'` — see {@link LogLevelInference}. */
  readonly level: LogLevel;
  /** Originating producer (FR-003) — `request` | `build` | `runtime` | `console`. */
  readonly source: LogSource;
  /**
   * The deployment this entry belongs to, when known (FR-004). DISTINCT from a renderId — it is the
   * `Deployment.id` (049). Absent for a local-dev entry not yet tied to a deployment (* the missing correlation key — present here so a Logs page CAN filter by deployment).
   */
  readonly deploymentId?: string;
  /** The environment, when known (`production` | `preview` | `development`). */
  readonly env?: Environment;

  // ── optional richer payload (additive; a `request` entry MAY omit these) ──
  /**
   * The human/agent-readable line. For a `console` entry this is the decoded text of a byte chunk; for
   * a `build`/`runtime` entry the step message; for a `request` entry usually empty (the trace fields
   * carry the meaning). MUST NOT carry a secret value (Principle 9).
   */
  readonly message?: string;
  /**
   * The full replay recipe (reused `ProvenanceKeys`, §76.2) when this entry came from the structural
   * trace path — lets the detail view reproduce the response offline (NFR-002). Optional: a `console`
   * byte entry has no replay recipe.
   */
  readonly replay?: ProvenanceKeys;
  /**
   * Free-form, JSON-safe, primitive-valued attributes (the `ever.*` flattened span attributes, or a
   * build step's fields). MUST be primitives only (deterministic, diffable) and MUST NOT carry a
   * secret value. [NEEDS CLARIFICATION — FR-009: an attribute-value size cap before truncation.]
   */
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  /**
   * How the request was served BELOW its normal path, when it was (FR-028) — the safe template,
   * stripped claims, a heal fallback, the building skeleton, the offline provider. ABSENT on a clean
   * entry (never an empty array). The runtime lists the kinds in the `x-ever-degraded` response
   * header; `logDegradationFromHeaders` turns that into this field.
   */
  readonly degradation?: readonly LogDegradation[];
}

/**
 * The degradation kinds the runtime signals today (FR-028). OPEN for additive growth: a producer MAY
 * stamp another `[a-z0-9-]` kind, and a consumer MUST show an unknown kind verbatim.
 */
export const LOG_DEGRADATION_KINDS = [
  "safe-template",
  "claims-stripped",
  "heal-fallback",
  "skeleton",
  "offline-agent",
] as const;
export type LogDegradationKind = (typeof LOG_DEGRADATION_KINDS)[number];

/** One degradation a request went through: a machine `kind` + an optional short, inert `detail`. */
export interface LogDegradation {
  readonly kind: LogDegradationKind | (string & {});
  readonly detail?: string;
}

/** FR-028 — the response header the runtime lists degradation kinds in (comma-separated). */
export const DEGRADED_HEADER = "x-ever-degraded";

/**
 * FR-028 — read a response's degradation from its headers: `x-ever-degraded`, plus the older
 * `x-ever-heal: fallback` (→ `heal-fallback`) and `x-ever-build-state: building` (→ `skeleton`).
 * `undefined` for a clean response. (Implemented in @ever-zero/core `logDegradationFromHeaders`.)
 */
export declare function logDegradationFromHeaders(
  headers: { get(name: string): string | null } | Readonly<Record<string, string | readonly string[] | undefined>>,
): readonly LogDegradation[] | undefined;

/**
 * Lift an existing `RenderTrace` into a `LogEntry` (the additive adapter). Stamps the
 * default `level: 'info'` and `source: 'request'` (a render trace is, by origin, a request entry),
 * carrying through any known `deploymentId`/`env`. Pure + deterministic. This is the ONLY change the
 * existing `0 logs` / `DeployTargetOps.logs()` path needs to feed the Logs store (FR-008).
 */
export interface RenderTraceLike {
  readonly requestId: string;
  readonly route: string;
  readonly tier: RenderTier;
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/**
 * The pure lift function's SIGNATURE (the package supplies the body). MUST NOT mutate its input and
 * MUST produce a `LogEntry` whose `RenderTrace` prefix is byte-identical to `trace` (additive lift).
 */
export type LogEntryFromRenderTrace = (
  trace: RenderTraceLike,
  extra?: {
    readonly deploymentId?: string;
    readonly env?: Environment;
    readonly level?: LogLevel;
    /** FR-028 — the request's degradation (e.g. from `logDegradationFromHeaders`). */
    readonly degradation?: readonly LogDegradation[];
  },
) => LogEntry;

// ─────────────────────────────────────────────────────────────────────────────
// stdout/stderr level inference (the merged-stream problem).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The seam that resolves a console byte chunk's {@link LogLevel}, because stdout and stderr are merged
 * into one stream today (`pty.ts`:95, `session-host.ts`:92). It is a SEAM, not a
 * guess: a producer that genuinely knows the stream (a future split PTY) supplies the real level; the
 * default classifier infers conservatively.
 *
 * [NEEDS CLARIFICATION — FR-010]: whether stderr should map to `'error'` or `'warn'`, and whether the
 * merged stream can be split at the PTY at all. Shipped default (revisable behind this seam):
 * stderr → `'warn'`, stdout → `'info'`; NEVER fabricate `'error'` from stdout content matching.
 */
export interface LogLevelInference {
  /**
   * Infer a level for one console chunk. `stream` is the originating fd when KNOWN (`'stdout'` |
   * `'stderr'`); `undefined` when the producer could not distinguish (the merged case) — the
   * implementation MUST then return the conservative default, never scan `text` for keywords to
   * manufacture an `'error'` (no hallucinated severity, Principle 5).
   */
  infer(input: { readonly stream?: 'stdout' | 'stderr'; readonly text: string }): LogLevel;
}

// ─────────────────────────────────────────────────────────────────────────────
// LogEvent — the typed tightening of ObservabilityContribution.Event for the logs path.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The structured event the logs SINK consumes — a typed SUBTYPE of the open
 * `ObservabilityContribution.Event` (`Record<string, unknown>`, core/src/lifecycle/index.ts:238). It
 * is shaped so a `LogEvent` IS assignable to `Event` (every field is a known key on the open bag), and
 * a sink narrows an arbitrary `Event` to a `LogEvent` via {@link isLogEvent}.
 *
 * ADDITIVE: the open `Event` is UNCHANGED — this does not narrow `ObservabilityContribution.emit`'s
 * parameter. The runtime already fires `{ ns, step, target, at, ... }` step events
 * (`makeEmit`/`emitStep`, `makeChannelEmit`/`emitChannelStep`); a `LogEvent` is the shape the logs sink
 * recognises from that stream. FR-006, FR-008.
 *
 * Index signature included so a `LogEvent` remains structurally an open `Event` (Principle: improve
 * additively — the sink may carry extra keys the page ignores).
 */
export interface LogEvent {
  /** Discriminant the sink keys on — present iff this `Event` is a structured log event. */
  readonly kind: 'log';
  /** Severity (FR-002). */
  readonly level: LogLevel;
  /** Originating producer (FR-003). */
  readonly source: LogSource;
  /** ISO-8601 timestamp (the `at` the runtime already stamps). */
  readonly at: string;
  /** The namespace the runtime stamps (`'materialize'` | `'channels'` | …) — maps onto `source`. */
  readonly ns?: string;
  /** The correlation join key — ties this event to a render trace + console frame. */
  readonly requestId?: string;
  /** The deployment the event belongs to, when known (FR-004). */
  readonly deploymentId?: string;
  /** The route, when the event is request-scoped. */
  readonly route?: string;
  /** The message line (MUST NOT carry a secret value, Principle 9). */
  readonly message?: string;
  /** Primitive, JSON-safe attributes (no secret values). */
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
  /** FR-028 — the request's degradation, carried into the entry by the sink's normaliser. */
  readonly degradation?: readonly LogDegradation[];
  /** Open-bag compatibility: a `LogEvent` is still an `Event`; extra keys are tolerated + ignored. */
  readonly [key: string]: unknown;
}

/**
 * The narrowing guard a logs sink uses on an incoming `Event`. MUST return true iff `e` carries
 * `kind: 'log'` AND a valid `level`/`source`/`at` — so a non-log `Event` (e.g. a raw materialize step
 * the sink doesn't recognise) is ignored rather than mis-persisted. Pure; never throws.
 */
export type IsLogEvent = (e: Record<string, unknown>) => e is LogEvent;

/** Project a recognised {@link LogEvent} into the canonical {@link LogEntry} (the sink's normaliser). */
export type LogEntryFromEvent = (e: LogEvent) => LogEntry;

// INVARIANTS (covered by contract tests):
// I1. RENDERTRACE-PREFIX — every `RenderTrace` field (requestId/route/tier/cacheHit/provenance/
//     timestamp) is present on `LogEntry` with the SAME type; `logEntryFromRenderTrace(t)` produces a
//     `LogEntry` whose prefix equals `t` byte-for-byte (additive extension, FR-001).
// I2. ADDITIVE-EVENT — `LogEvent` is assignable to the open `ObservabilityContribution.Event`
//     (`Record<string, unknown>`); the open `Event` and `emit`'s signature are UNCHANGED (FR-006).
// I3. CLOSED-ORDERED-LEVELS — `LOG_LEVELS` is the closed, ascending set; a `level` filter compares by
//     index; a future level is APPENDED, never reordered (FR-002).
// I4. NO-SECRET-IN-ENTRY — neither `message` nor `attributes` may carry a secret VALUE; secrets are
//     by-name only (Principle 9, NFR-004). A sink redacts token-shaped values [NEEDS CLARIFICATION FR-016].
// I5. CONSERVATIVE-INFERENCE — `LogLevelInference.infer` with `stream: undefined` returns the
//     configured default and MUST NOT manufacture `'error'` from message-text matching (Principle 5,
//     no hallucinated severity) [NEEDS CLARIFICATION FR-010: stderr → warn vs error].
// I6. JOIN-KEY — `requestId` is the single correlation key across a console frame, a render trace, and
//     a deployment id; an entry without it is still valid but un-joinable (FR-018).
// I7. PRIMITIVE-ATTRS — `attributes` values are primitives only (string|number|boolean), JSON-safe
//     and deterministic so an entry is diffable + cache-stable (Principle 3).
// I8. BI-MODAL — one `LogEntry` projects to BOTH a human `TableNode` row and an agent JSON row with no
//     separately-authored shape (Principle 7, FR-007).
