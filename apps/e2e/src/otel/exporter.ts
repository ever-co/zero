/**
 * @ever-zero/e2e — the REAL span exporter behind the {@link SpanExporter} seam, selected by token (M7).
 *
 * Realizes the M7 milestone: a concrete exporter is wired behind the narrow `export(trace)` seam,
 * CHOSEN by the `ever.yml` `observability.exporter` token (P8/P9) — never hard-wired. The shipped,
 * deterministic, creds-free exporter is {@link InMemorySpanExporter}: it flattens each
 * {@link GenerationTrace} into per-span {@link ExportedSpan} records (span name + the `ever.*`
 * provenance attributes from FR-019 + the C3 `agent.generate` attributes — cost mandated, token
 * metrics recorded-when-reported) and captures them in memory. This mirrors
 * `@opentelemetry/sdk-trace-base`'s own `InMemorySpanExporter` (same `getFinishedSpans()`/`reset()`
 * shape) so swapping in the SDK exporter later is a drop-in, while keeping the suite CREDS-FREE GREEN
 * with NO network and NO extra dependency.
 *
 * OTLP-HTTP (`otel:otlp`) is realized two ways, both DEP-FREE: (1) a CONFIGURED endpoint
 * ({@link SelectExporterOptions.otlp} `.endpoint`, or an `ever.yml` `observability.exporterEndpoint`, or
 * an `OTEL_EXPORTER_OTLP_*` env var) wires the real {@link OtlpHttpSpanExporter}, which maps each trace
 * to the documented OTLP/JSON `ExportTraceServiceRequest` wire format and POSTs it via `fetch` — no
 * OpenTelemetry dependency; or (2) an INJECTED factory ({@link SelectExporterOptions.otlp} as a
 * function) so a host that has installed `@opentelemetry/exporter-trace-otlp-http` (+ a span processor)
 * can supply its own exporter instead (the injected factory always wins). ONLY the genuine "otel:otlp
 * selected but NO endpoint AND no factory configured" case reports a typed PENDING state
 * ({@link OtelExporterPendingError}) — a real misconfig, never a silent fake of a live exporter
 * (Constitution: never silently fake a credential/infra-gated seam).
 *
 * The whole module sits OFF the no-op render path: an unconfigured deployment never constructs an
 * exporter, so its absence can never break render (P9, FR-020, ABSENCE_DOES_NOT_BREAK_RENDER).
 */

import { provenanceAttributes } from "./provenance.js";
import type { ProvenanceAttributeOptions } from "./provenance.js";
import { OtlpHttpSpanExporter } from "./otlp-http.js";
import type { FetchLike } from "./otlp-http.js";
import type { GenerationTrace, Span } from "./spans.js";
import type { SpanExporter } from "./contribution.js";

/**
 * The `ever.yml` `observability.exporter` tokens this app can resolve to a concrete exporter (P8/P9).
 * Tokens are vendor-neutral, `otel:`-namespaced strings — the same shape a host writes in `ever.yml`:
 *
 * ```yaml
 * observability:
 *   exporter: otel:in-memory   # deterministic, creds-free (shipped + tested here)
 *   # exporter: otel:otlp      # OTLP/HTTP — requires an injected factory (dep not bundled)
 * ```
 *
 * `"none"` (and the absent token) select NO exporter ⇒ the contribution stays a no-op (FR-020).
 */
export const ExporterToken = {
  /** The deterministic in-memory exporter (shipped + tested). */
  InMemory: "otel:in-memory",
  /** OTLP over HTTP — wired via an injected factory only (dep not bundled here). */
  Otlp: "otel:otlp",
  /** Explicit "no exporter" — the contribution is a no-op (same as an absent token, FR-020). */
  None: "none",
  /**
   * The 050 `@ever-zero/plugin-logs` local `ever.output/logs.jsonl` store (FR-014/FR-026). This is NOT an
   * OTel SPAN exporter — it is the logs plugin's queryable store, selected in the SAME
   * `observability.exporter` key. From THIS OTel-span app's point of view it delegates entirely to the
   * logs plugin, so `selectSpanExporter` treats it as a no-op (returns `undefined`) rather than
   * throwing on an "unknown token": the logs plugin owns this token's behaviour, not the span hook.
   */
  LogStore: "otel:log-store",
} as const;

/** An `ever.yml` exporter token (one of {@link ExporterToken}'s values, or any host string). */
export type ExporterToken = string;

/** Accepted aliases for the in-memory exporter token (forgiving of `ever.yml` spelling). */
const IN_MEMORY_ALIASES: ReadonlySet<string> = new Set([
  "otel:in-memory",
  "otel:inmemory",
  "otel:memory",
  "in-memory",
  "inmemory",
  "memory",
]);

/** Accepted aliases for the OTLP/HTTP exporter token. */
const OTLP_ALIASES: ReadonlySet<string> = new Set([
  "otel:otlp",
  "otel:otlp-http",
  "otlp",
  "otlp-http",
]);

/** Accepted aliases for "no exporter" (the no-op path). */
const NONE_ALIASES: ReadonlySet<string> = new Set(["none", "noop", "off", "disabled", ""]);

/**
 * Accepted aliases for the 050 logs-store token (`otel:log-store`). It is owned by
 * `@ever-zero/plugin-logs`, NOT this OTel-span hook — so this app resolves it as a no-op (`undefined`)
 * instead of throwing on an unknown token, letting the logs plugin's own store selection win.
 */
const LOG_STORE_ALIASES: ReadonlySet<string> = new Set([
  "otel:log-store",
  "otel:logstore",
  "log-store",
  "logstore",
]);

/**
 * One exported span: the span name plus the FLATTENED attribute bag the backend would receive — the
 * `ever.*` provenance attributes (FR-019) merged over the span's own attributes, and, for the
 * `agent.generate` span, the C3 `agent.generate` attributes (cost mandated; token metrics
 * recorded-when-reported). The shape is intentionally close to an OTel `ReadableSpan` slice so a real
 * SDK exporter is a drop-in.
 */
export interface ExportedSpan {
  /** The span name (one of the structural names, or a host-defined string). */
  readonly name: string;
  /** Span duration in ms (carried straight through from the source span). */
  readonly durationMs: number;
  /** The trace this span belongs to (so multiple traces stay distinguishable in one exporter). */
  readonly traceId: string;
  /**
   * The flattened attributes: `ever.*` provenance (FR-019) ⊕ the span's own attributes ⊕ (on
   * `agent.generate`) the C3 attributes. A fresh object per span — never aliased to the source.
   */
  readonly attributes: Readonly<Record<string, string | number>>;
}

/** Options shaping how a trace's spans are flattened into {@link ExportedSpan}s. */
export interface InMemoryExporterOptions {
  /**
   * Provenance-attribute encoding overrides (prefix / param separator). Defaults reproduce the
   * historical `ever.*` attribute set, so omitting this is byte-identical to before.
   */
  readonly provenance?: ProvenanceAttributeOptions;
}

/** The C3 `agent.generate` attribute prefix (matches `@ever-zero/provider-ai-sdk` trace.ts). */
const AGENT_ATTR = {
  provider: "gateway.provider",
  model: "gateway.model",
  fallback: "gateway.fallback",
  costUsd: "cost.usd",
  promptTokens: "prompt.tokens",
  outputTokens: "output.tokens",
} as const;

/**
 * Flatten one source {@link Span} into the attribute bag a backend receives: `ever.*` provenance
 * (FR-019) first, then the span's own attributes (so a span can override / add), then — only on the
 * correlated `agent.generate` span — the C3 attributes derived from the trace's agent subtree (cost
 * is MANDATED; token metrics are added only when present/non-undefined: recorded-when-reported, C3).
 */
function flattenSpan(
  span: Span,
  trace: GenerationTrace,
  options: InMemoryExporterOptions,
): ExportedSpan {
  const attributes: Record<string, string | number> = {
    ...provenanceAttributes(span.provenance, options.provenance),
    ...span.attributes,
  };

  if (span.name === "agent.generate") {
    const a = trace.agent;
    attributes[AGENT_ATTR.provider] = a.provider;
    attributes[AGENT_ATTR.model] = a.model;
    attributes[AGENT_ATTR.fallback] = a.fallbackHops;
    attributes[AGENT_ATTR.costUsd] = a.costUsd; // MANDATED (C3 / FR-012)
    // Token metrics: recorded-when-reported (C3). The subtree always carries them, but guard so a
    // host that omits a field never injects an attribute (mirrors provider-ai-sdk trace.ts).
    if (a.promptTokens !== undefined) attributes[AGENT_ATTR.promptTokens] = a.promptTokens;
    if (a.outputTokens !== undefined) attributes[AGENT_ATTR.outputTokens] = a.outputTokens;
  }

  return {
    name: span.name,
    durationMs: span.durationMs,
    traceId: trace.traceId,
    attributes,
  };
}

/**
 * A REAL, deterministic, creds-free span exporter that captures exported spans IN MEMORY (M7).
 *
 * Implements the {@link SpanExporter} seam (`export(trace)`): on each export it flattens every span of
 * the trace into an {@link ExportedSpan} and appends it to an internal buffer. It deliberately mirrors
 * `@opentelemetry/sdk-trace-base`'s `InMemorySpanExporter` — {@link getFinishedSpans} returns the
 * captured spans (a fresh array) and {@link reset} clears them — so a deployment can later swap in the
 * SDK exporter behind the SAME seam with no caller change. No network, no credentials, no extra dep.
 */
export class InMemorySpanExporter implements SpanExporter {
  readonly #spans: ExportedSpan[] = [];
  readonly #options: InMemoryExporterOptions;

  constructor(options: InMemoryExporterOptions = {}) {
    this.#options = options;
  }

  /** Export one correlated trace: flatten + capture each of its spans (the seam method). */
  export(trace: GenerationTrace): void {
    for (const span of trace.spans) {
      this.#spans.push(flattenSpan(span, trace, this.#options));
    }
  }

  /** All captured spans, in export order — a fresh array (mutating it never affects the buffer). */
  getFinishedSpans(): readonly ExportedSpan[] {
    return [...this.#spans];
  }

  /** The captured span NAMES, in export order (a common assertion shorthand). */
  spanNames(): readonly string[] {
    return this.#spans.map((s) => s.name);
  }

  /** The captured spans for one span name (e.g. all `agent.generate` spans). */
  spansNamed(name: string): readonly ExportedSpan[] {
    return this.#spans.filter((s) => s.name === name);
  }

  /** Clear all captured spans (mirrors the SDK exporter's `reset()`). */
  reset(): void {
    this.#spans.length = 0;
  }

  /** Number of captured spans. */
  get size(): number {
    return this.#spans.length;
  }
}

/**
 * Raised when a token selects an exporter whose backing dependency/infra is NOT wired in this app —
 * e.g. `otel:otlp` with no injected OTLP factory (the OTLP/HTTP exporter dep is not bundled here).
 * Carries the offending `token` so a host can surface a precise, typed PENDING status rather than a
 * silent no-op or a faked live exporter (Constitution: never silently fake a credential/infra seam).
 */
export class OtelExporterPendingError extends Error {
  /** The `ever.yml` token that could not be realized in this environment. */
  readonly token: string;
  constructor(token: string, detail: string) {
    super(`observability.exporter "${token}" is not wired in @ever-zero/e2e: ${detail}`);
    this.name = "OtelExporterPendingError";
    this.token = token;
  }
}

/**
 * Configuration for the DEP-FREE OTLP/HTTP exporter (the {@link OtlpHttpSpanExporter}). An `endpoint`
 * is what flips `otel:otlp` from PENDING to a real, POST-ing exporter — it can come from here, a
 * `ever.yml` `observability.exporterEndpoint`, or an `OTEL_EXPORTER_OTLP_*` env var.
 */
export interface OtlpEndpointConfig {
  /**
   * The collector endpoint — a full traces URL (a path ending `/v1/traces` is used verbatim) or a base
   * origin (then `/v1/traces` is appended). When present, `otel:otlp` resolves to a real
   * {@link OtlpHttpSpanExporter}; when ABSENT (and no env/ever.yml endpoint, and no factory) the token
   * stays a typed {@link OtelExporterPendingError} — a genuine misconfig, not a silent fake.
   */
  readonly endpoint?: string;
  /** Extra HTTP headers merged onto `content-type: application/json` (e.g. an auth header by name). */
  readonly headers?: Readonly<Record<string, string>>;
  /** Provenance-attribute encoding overrides (prefix / param separator), mirroring the in-memory knob. */
  readonly provenance?: ProvenanceAttributeOptions;
  /** Per-request timeout in ms (aborts the POST). `0`/absent ⇒ no timeout. */
  readonly timeoutMs?: number;
  /** A `fetch` override (defaults to the platform global `fetch`). Lets tests inject a stub. */
  readonly fetch?: FetchLike;
}

/**
 * The `otel:otlp` wiring for {@link selectSpanExporter} — EITHER:
 * - a function factory `() => SpanExporter` (a host that has installed
 *   `@opentelemetry/exporter-trace-otlp-http` injects its own exporter; the factory always WINS), OR
 * - an {@link OtlpEndpointConfig} object pointing the shipped DEP-FREE {@link OtlpHttpSpanExporter} at a
 *   collector endpoint.
 */
export type OtlpExporterWiring = (() => SpanExporter) | OtlpEndpointConfig;

/** Options for {@link selectSpanExporter}. */
export interface SelectExporterOptions {
  /** Flattening overrides for the in-memory exporter (prefix / separator). */
  readonly inMemory?: InMemoryExporterOptions;
  /**
   * OTLP/HTTP wiring (M7). Either a function factory `() => SpanExporter` (an injected exporter from a
   * host that bundled the OpenTelemetry OTLP dep — it always wins), or an {@link OtlpEndpointConfig}
   * `{ endpoint, headers, ... }` that points the shipped DEP-FREE {@link OtlpHttpSpanExporter} at a
   * collector. When neither this (with an endpoint) nor an `ever.yml`/env endpoint is present, the
   * `otel:otlp` token throws {@link OtelExporterPendingError} (genuinely unconfigured — not a fake).
   */
  readonly otlp?: OtlpExporterWiring;
  /**
   * The `ever.yml` `observability.exporterEndpoint` (P8/P9) — the declarative OTLP collector endpoint.
   * Used to build the DEP-FREE {@link OtlpHttpSpanExporter} when {@link SelectExporterOptions.otlp} did
   * not already supply a factory or an endpoint. Lower precedence than an explicit `otlp` endpoint,
   * higher than the environment.
   */
  readonly otlpEndpoint?: string;
  /**
   * Environment overrides for endpoint resolution (defaults to `process.env`). Reads
   * `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` then `OTEL_EXPORTER_OTLP_ENDPOINT` (the OTel-standard names)
   * as the lowest-precedence endpoint source. Injectable so tests need not mutate the real env.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** The OTel-standard env var names for an OTLP/HTTP traces endpoint, highest precedence first. */
const OTLP_ENDPOINT_ENV_VARS = [
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_ENDPOINT",
] as const;

/**
 * Resolve the OTLP collector endpoint from the precedence chain (highest first): an explicit
 * `options.otlp` endpoint config → the `ever.yml` `observability.exporterEndpoint`
 * ({@link SelectExporterOptions.otlpEndpoint}) → the `OTEL_EXPORTER_OTLP_*` env vars. Returns
 * `undefined` when no endpoint is configured anywhere (the genuine PENDING case).
 */
function resolveOtlpEndpoint(options: SelectExporterOptions): string | undefined {
  const fromConfig =
    typeof options.otlp === "object" ? options.otlp.endpoint?.trim() : undefined;
  if (fromConfig) return fromConfig;
  const fromYaml = options.otlpEndpoint?.trim();
  if (fromYaml) return fromYaml;
  const env = options.env ?? (process.env as Record<string, string | undefined>);
  for (const name of OTLP_ENDPOINT_ENV_VARS) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * Normalize an `ever.yml` exporter token to its canonical kind (case/space/spelling tolerant).
 * Returns `undefined` for an unknown token so the caller can decide (throw vs. fall back to no-op).
 */
export function normalizeExporterToken(
  token: string | undefined,
): "in-memory" | "otlp" | "none" | undefined {
  if (token === undefined) return "none";
  const t = token.trim().toLowerCase();
  if (NONE_ALIASES.has(t)) return "none";
  // The 050 `otel:log-store` token is owned by @ever-zero/plugin-logs, not this OTel-span hook — it means
  // "the logs store is the observability sink", so for the SPAN exporter it is a no-op (delegate),
  // NOT an unknown token. Normalizing it to "none" makes `selectSpanExporter` return undefined.
  if (LOG_STORE_ALIASES.has(t)) return "none";
  if (IN_MEMORY_ALIASES.has(t)) return "in-memory";
  if (OTLP_ALIASES.has(t)) return "otlp";
  return undefined;
}

/**
 * Select the span exporter named by the `ever.yml` `observability.exporter` token (P8/P9) — the M7
 * realization of "the exporter is chosen by TOKEN, never hard-wired".
 *
 * - `otel:in-memory` (and aliases) ⇒ a real, deterministic {@link InMemorySpanExporter} (shipped).
 * - `otel:otlp` (and aliases), resolved in precedence order:
 *     1. an injected function factory (`options.otlp` is a function) ⇒ that exporter (a host that
 *        bundled the OpenTelemetry OTLP dep always wins);
 *     2. else a CONFIGURED endpoint (`options.otlp.endpoint`, the `ever.yml`
 *        `observability.exporterEndpoint`, or an `OTEL_EXPORTER_OTLP_*` env var) ⇒ the shipped DEP-FREE
 *        {@link OtlpHttpSpanExporter} POSTing OTLP/JSON to that collector;
 *     3. else (genuinely NO endpoint anywhere and no factory) ⇒ throws {@link OtelExporterPendingError}
 *        (a real misconfig — never a silent no-op or a faked exporter).
 * - `"none"` / absent ⇒ `undefined`, so the contribution stays a no-op (FR-020).
 * - any other (unknown) token ⇒ throws (a typo in `ever.yml` fails loudly, not silently no-op).
 */
export function selectSpanExporter(
  token: string | undefined,
  options: SelectExporterOptions = {},
): SpanExporter | undefined {
  const kind = normalizeExporterToken(token);
  switch (kind) {
    case "none":
      return undefined; // no-op path (FR-020)
    case "in-memory":
      return new InMemorySpanExporter(options.inMemory);
    case "otlp": {
      // (1) An injected factory always wins (a host that bundled the OpenTelemetry OTLP dep).
      if (typeof options.otlp === "function") return options.otlp();
      // (2) Otherwise build the DEP-FREE OtlpHttpSpanExporter IFF an endpoint is configured anywhere.
      const endpoint = resolveOtlpEndpoint(options);
      if (endpoint) {
        const cfg = typeof options.otlp === "object" ? options.otlp : undefined;
        return new OtlpHttpSpanExporter({
          endpoint,
          ...(cfg?.headers !== undefined ? { headers: cfg.headers } : {}),
          ...(cfg?.provenance !== undefined ? { provenance: cfg.provenance } : {}),
          ...(cfg?.timeoutMs !== undefined ? { timeoutMs: cfg.timeoutMs } : {}),
          ...(cfg?.fetch !== undefined ? { fetch: cfg.fetch } : {}),
        });
      }
      // (3) Genuinely unconfigured ⇒ typed PENDING (a real misconfig, not a fake).
      throw new OtelExporterPendingError(
        token!,
        "OTLP/HTTP needs a collector endpoint — set `observability.exporterEndpoint` in ever.yml, pass " +
          "`exporterOptions.otlp.endpoint`, set OTEL_EXPORTER_OTLP_ENDPOINT, inject an `otlp` factory, " +
          "or use `otel:in-memory`.",
      );
    }
    default:
      throw new OtelExporterPendingError(
        token ?? "(undefined)",
        `unknown exporter token; expected one of ${Object.values(ExporterToken)
          .map((v) => JSON.stringify(v))
          .join(", ")}.`,
      );
  }
}
