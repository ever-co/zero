/**
 * @ever-zero/e2e — the REAL OTLP/HTTP span exporter behind the {@link SpanExporter} seam (M7), DEP-FREE.
 *
 * Realizes the M7 milestone's OTLP/HTTP leg WITHOUT taking any OpenTelemetry dependency. OTLP/JSON
 * over HTTP is a documented, stable wire format (the `ExportTraceServiceRequest` message of the
 * collector's `/v1/traces` endpoint), so this exporter constructs that JSON DIRECTLY and POSTs it via
 * the platform `fetch` — no `@opentelemetry/exporter-trace-otlp-http`, no span processor, no extra
 * package. It maps each {@link GenerationTrace} to the same flattened attribute set the shipped
 * {@link InMemorySpanExporter} produces: the FR-019 `ever.*` provenance on EVERY span, plus the C3
 * `agent.generate` attributes (cost MANDATED; token metrics recorded-when-reported) on the correlated
 * agent span.
 *
 * Two invariants make it safe behind the narrow render-path seam:
 *
 * - DETERMINISTIC ids. The OTLP `traceId`/`spanId` hex strings are derived from a pure FNV-1a hash of
 *   the trace id (+ span index) — NEVER from `crypto.randomUUID`, `Math.random`, or any wall-clock
 *   source — so the emitted wire bytes are stable and a receiver assertion is reproducible. The span
 *   `startTimeUnixNano`/`endTimeUnixNano` are likewise derived from a FIXED epoch base plus a
 *   deterministic per-span offset and the span's own `durationMs` (no `Date.now()`).
 *
 * - ABSENCE_DOES_NOT_BREAK_RENDER. The seam method `export(trace)` returns `void` and MUST NOT throw:
 *   the POST is fired and tracked, and any failure (network error, or a non-2xx collector response) is
 *   captured into a typed {@link OtlpExportError} reachable via {@link OtlpHttpSpanExporter.lastError},
 *   never thrown past the seam. A host can `await exporter.flush()` to observe completion (tests do),
 *   but the render path never has to.
 */

import { provenanceAttributes } from "./provenance.js";
import type { ProvenanceAttributeOptions } from "./provenance.js";
import type { GenerationTrace, Span } from "./spans.js";
import type { SpanExporter } from "./contribution.js";

/** The C3 `agent.generate` attribute keys (kept byte-identical to the in-memory exporter). */
const AGENT_ATTR = {
  provider: "gateway.provider",
  model: "gateway.model",
  fallback: "gateway.fallback",
  costUsd: "cost.usd",
  promptTokens: "prompt.tokens",
  outputTokens: "output.tokens",
} as const;

/** The default OTLP/HTTP traces path appended to a base endpoint that has no explicit path. */
export const OTLP_TRACES_PATH = "/v1/traces" as const;

/** The instrumentation scope name carried on every exported batch (clusters Ever Zero spans in a backend). */
export const OTLP_SCOPE_NAME = "@ever-zero/e2e" as const;

/**
 * A fixed, deterministic epoch base (ns) for span start times. Chosen as `2024-01-01T00:00:00Z` in
 * nanoseconds; combined with a per-span offset it yields stable, monotonically increasing timestamps
 * with NO dependence on the wall clock (so the emitted OTLP bytes are reproducible across runs).
 */
const DETERMINISTIC_EPOCH_NANOS = 1_704_067_200_000_000_000n; // 2024-01-01T00:00:00.000Z * 1e9
/** A deterministic gap (ns) inserted between successive spans of one trace so start times differ. */
const SPAN_GAP_NANOS = 1_000_000n; // 1ms

// ── OTLP/JSON wire shapes (the slice of ExportTraceServiceRequest we emit) ─────────────────────────

/** An OTLP `AnyValue` — exactly one of the scalar variants this exporter emits. */
export type OtlpAnyValue =
  | { readonly stringValue: string }
  | { readonly intValue: string } // proto3 int64 → JSON string (OTLP/JSON encoding)
  | { readonly doubleValue: number }
  | { readonly boolValue: boolean };

/** An OTLP `KeyValue` attribute. */
export interface OtlpKeyValue {
  readonly key: string;
  readonly value: OtlpAnyValue;
}

/** An OTLP `Span` (the fields the render path populates). */
export interface OtlpSpan {
  readonly traceId: string; // 32 lowercase hex chars (16 bytes)
  readonly spanId: string; // 16 lowercase hex chars (8 bytes)
  readonly name: string;
  readonly kind: number; // SPAN_KIND_INTERNAL = 1
  readonly startTimeUnixNano: string; // proto3 fixed64 → JSON string
  readonly endTimeUnixNano: string;
  readonly attributes: readonly OtlpKeyValue[];
}

/** An OTLP `ScopeSpans` group. */
export interface OtlpScopeSpans {
  readonly scope: { readonly name: string };
  readonly spans: readonly OtlpSpan[];
}

/** An OTLP `ResourceSpans` group. */
export interface OtlpResourceSpans {
  readonly resource: { readonly attributes: readonly OtlpKeyValue[] };
  readonly scopeSpans: readonly OtlpScopeSpans[];
}

/** The OTLP/HTTP `ExportTraceServiceRequest` body POSTed to the collector's `/v1/traces`. */
export interface OtlpExportTraceServiceRequest {
  readonly resourceSpans: readonly OtlpResourceSpans[];
}

/** OTLP `SpanKind.SPAN_KIND_INTERNAL` (these are in-process render spans). */
const SPAN_KIND_INTERNAL = 1 as const;

// ── deterministic id derivation (pure, no randomness, no wall clock) ───────────────────────────────

/**
 * 32-bit FNV-1a over a UTF-8-ish view of `input`. Pure and deterministic; used only to derive STABLE
 * span/trace ids for the wire format (never for security). We fold the string's char codes so the same
 * trace id always yields the same hex id across runs and machines.
 */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i) & 0xff;
    // hash *= 16777619, kept in 32-bit space via Math.imul.
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Lowercase, zero-padded 8-hex-char (32-bit) chunk. */
function hex32(n: number): string {
  return (n >>> 0).toString(16).padStart(8, "0");
}

/**
 * A deterministic 32-hex-char (16-byte) OTLP trace id derived from the {@link GenerationTrace} id.
 * Four FNV-1a passes over distinct salts of the trace id give 16 bytes of stable, well-spread hex.
 */
export function deterministicTraceId(traceId: string): string {
  return (
    hex32(fnv1a32(`ever-trace|0|${traceId}`)) +
    hex32(fnv1a32(`ever-trace|1|${traceId}`)) +
    hex32(fnv1a32(`ever-trace|2|${traceId}`)) +
    hex32(fnv1a32(`ever-trace|3|${traceId}`))
  );
}

/**
 * A deterministic 16-hex-char (8-byte) OTLP span id derived from the trace id + span index, so two
 * spans in one trace never collide and the same span always serializes to the same id.
 */
export function deterministicSpanId(traceId: string, spanIndex: number): string {
  return (
    hex32(fnv1a32(`ever-span|0|${traceId}|${spanIndex}`)) +
    hex32(fnv1a32(`ever-span|1|${traceId}|${spanIndex}`))
  );
}

// ── attribute + span mapping (mirrors the in-memory exporter's flatten) ────────────────────────────

/** Encode one flattened attribute value into its OTLP `AnyValue` variant. */
function toAnyValue(value: string | number | boolean): OtlpAnyValue {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") {
    // Integers → int64 (string-encoded per OTLP/JSON); non-integers → double.
    return Number.isInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value };
  }
  return { stringValue: value };
}

/** Encode a flattened attribute bag into a stable-ordered OTLP `KeyValue[]`. */
function toKeyValues(
  attributes: Readonly<Record<string, string | number | boolean>>,
): OtlpKeyValue[] {
  return Object.entries(attributes).map(([key, value]) => ({ key, value: toAnyValue(value) }));
}

/**
 * Flatten one source {@link Span} into the attribute bag the backend receives — identical to the
 * in-memory exporter: `ever.*` provenance (FR-019) first, then the span's own attributes, then — only
 * on the correlated `agent.generate` span — the C3 attributes (cost MANDATED; token metrics added only
 * when present, recorded-when-reported, C3).
 */
function flattenAttributes(
  span: Span,
  trace: GenerationTrace,
  provenance: ProvenanceAttributeOptions | undefined,
): Record<string, string | number> {
  const attributes: Record<string, string | number> = {
    ...provenanceAttributes(span.provenance, provenance),
    ...span.attributes,
  };
  if (span.name === "agent.generate") {
    const a = trace.agent;
    attributes[AGENT_ATTR.provider] = a.provider;
    attributes[AGENT_ATTR.model] = a.model;
    attributes[AGENT_ATTR.fallback] = a.fallbackHops;
    attributes[AGENT_ATTR.costUsd] = a.costUsd; // MANDATED (C3 / FR-012)
    if (a.promptTokens !== undefined) attributes[AGENT_ATTR.promptTokens] = a.promptTokens;
    if (a.outputTokens !== undefined) attributes[AGENT_ATTR.outputTokens] = a.outputTokens;
  }
  return attributes;
}

/** Options shaping how a trace is mapped to the OTLP/JSON request. */
export interface OtlpMappingOptions {
  /** Provenance-attribute encoding overrides (prefix / param separator) — same knob as in-memory. */
  readonly provenance?: ProvenanceAttributeOptions;
  /** Extra resource-level attributes merged onto the default `service.name`. */
  readonly resourceAttributes?: Readonly<Record<string, string | number | boolean>>;
  /** The instrumentation scope name (defaults to {@link OTLP_SCOPE_NAME}). */
  readonly scopeName?: string;
  /** The `service.name` resource attribute (defaults to {@link OTLP_SCOPE_NAME}). */
  readonly serviceName?: string;
}

/**
 * Map a correlated {@link GenerationTrace} to a complete OTLP/JSON {@link OtlpExportTraceServiceRequest}
 * — `resourceSpans[0].scopeSpans[0].spans[]` with deterministic ids/timestamps and the flattened
 * attributes. Pure: same trace + options ⇒ byte-identical output (so receiver assertions are stable).
 */
export function traceToOtlpJson(
  trace: GenerationTrace,
  options: OtlpMappingOptions = {},
): OtlpExportTraceServiceRequest {
  const traceIdHex = deterministicTraceId(trace.traceId);
  const spans: OtlpSpan[] = trace.spans.map((span, index) => {
    const startNanos = DETERMINISTIC_EPOCH_NANOS + SPAN_GAP_NANOS * BigInt(index);
    // durationMs → ns; guard against a fractional ms so the fixed64 stays an integer string.
    const durationNanos = BigInt(Math.round(span.durationMs * 1_000_000));
    const endNanos = startNanos + durationNanos;
    return {
      traceId: traceIdHex,
      spanId: deterministicSpanId(trace.traceId, index),
      name: span.name,
      kind: SPAN_KIND_INTERNAL,
      startTimeUnixNano: startNanos.toString(),
      endTimeUnixNano: endNanos.toString(),
      attributes: toKeyValues(flattenAttributes(span, trace, options.provenance)),
    };
  });

  const resourceAttributes: Record<string, string | number | boolean> = {
    "service.name": options.serviceName ?? OTLP_SCOPE_NAME,
    ...options.resourceAttributes,
  };

  return {
    resourceSpans: [
      {
        resource: { attributes: toKeyValues(resourceAttributes) },
        scopeSpans: [
          {
            scope: { name: options.scopeName ?? OTLP_SCOPE_NAME },
            spans,
          },
        ],
      },
    ],
  };
}

// ── the typed export error (captured, never thrown past the seam) ──────────────────────────────────

/**
 * Raised internally when an OTLP/HTTP export fails — a non-2xx collector response or a transport error.
 * It is CAPTURED into {@link OtlpHttpSpanExporter.lastError} (and surfaced from {@link
 * OtlpHttpSpanExporter.flush}), never thrown past the `export(trace)` seam, so a failing collector can
 * never break render (ABSENCE_DOES_NOT_BREAK_RENDER). Carries the endpoint + HTTP status for triage.
 */
export class OtlpExportError extends Error {
  /** The collector endpoint the POST targeted. */
  readonly endpoint: string;
  /** The HTTP status code when the failure was a non-2xx response; `undefined` for a transport error. */
  readonly status?: number;
  /** A short slice of the collector's response body (when available), for diagnosis. */
  readonly responseBody?: string;
  /** The underlying transport error, when the POST never produced a response. */
  override readonly cause?: unknown;

  constructor(
    endpoint: string,
    detail: string,
    extra: { status?: number; responseBody?: string; cause?: unknown } = {},
  ) {
    super(`OTLP/HTTP export to "${endpoint}" failed: ${detail}`);
    this.name = "OtlpExportError";
    this.endpoint = endpoint;
    if (extra.status !== undefined) this.status = extra.status;
    if (extra.responseBody !== undefined) this.responseBody = extra.responseBody;
    if (extra.cause !== undefined) this.cause = extra.cause;
  }
}

// ── the exporter ───────────────────────────────────────────────────────────────────────────────────

/** A `fetch`-compatible function (injectable for tests; defaults to the platform global). */
export type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}>;

/** Options for {@link OtlpHttpSpanExporter}. */
export interface OtlpHttpExporterOptions extends OtlpMappingOptions {
  /**
   * The collector endpoint. Either a full traces URL (path containing `/v1/traces` is used as-is) or a
   * base origin (then {@link OTLP_TRACES_PATH} is appended). REQUIRED — an unconfigured deployment must
   * not construct this exporter (that stays the no-op path / typed pending, decided in `selectSpanExporter`).
   */
  readonly endpoint: string;
  /** Extra HTTP headers merged onto `content-type: application/json` (e.g. an auth header by name). */
  readonly headers?: Readonly<Record<string, string>>;
  /** A `fetch` override (defaults to the platform global `fetch`). Lets tests inject a stub. */
  readonly fetch?: FetchLike;
  /** Per-request timeout in ms (aborts the POST). `0`/absent ⇒ no timeout. */
  readonly timeoutMs?: number;
}

/** Resolve a configured endpoint to the concrete `/v1/traces` URL POSTed to. */
export function resolveTracesUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  // If the operator already pointed at a traces path, respect it; else append the standard path.
  if (/\/v1\/traces$/.test(trimmed)) return trimmed;
  return `${trimmed}${OTLP_TRACES_PATH}`;
}

/**
 * A REAL OTLP/HTTP span exporter implementing the {@link SpanExporter} seam — DEP-FREE.
 *
 * `export(trace)` maps the trace to OTLP/JSON and fires a `POST` to the configured collector with
 * `content-type: application/json`. It returns `void` immediately and NEVER throws: the in-flight POST
 * is tracked so callers can `await flush()`, and any failure (non-2xx or transport) is recorded as a
 * typed {@link OtlpExportError} on {@link lastError}. This preserves ABSENCE_DOES_NOT_BREAK_RENDER even
 * when the collector is down or rejecting — exactly as the in-memory/no-op paths never break render.
 */
export class OtlpHttpSpanExporter implements SpanExporter {
  readonly #url: string;
  readonly #headers: Record<string, string>;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;
  readonly #mapping: OtlpMappingOptions;

  /** In-flight POSTs, so {@link flush} can await all exports fired so far. */
  readonly #inFlight = new Set<Promise<void>>();
  /** The most recent export error (non-2xx or transport), or `undefined` if all exports succeeded. */
  #lastError: OtlpExportError | undefined;
  /** Count of successful (2xx) exports — handy for assertions/operators. */
  #successCount = 0;
  /** Count of failed exports (non-2xx or transport). */
  #failureCount = 0;

  constructor(options: OtlpHttpExporterOptions) {
    if (!options.endpoint || options.endpoint.trim() === "") {
      // Defensive: the selector guarantees a non-empty endpoint, but never silently target "".
      throw new OtlpExportError("(none)", "no collector endpoint configured");
    }
    this.#url = resolveTracesUrl(options.endpoint);
    this.#headers = { "content-type": "application/json", ...options.headers };
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.#timeoutMs = options.timeoutMs ?? 0;
    this.#mapping = {
      ...(options.provenance !== undefined ? { provenance: options.provenance } : {}),
      ...(options.resourceAttributes !== undefined
        ? { resourceAttributes: options.resourceAttributes }
        : {}),
      ...(options.scopeName !== undefined ? { scopeName: options.scopeName } : {}),
      ...(options.serviceName !== undefined ? { serviceName: options.serviceName } : {}),
    };
  }

  /** The resolved `/v1/traces` URL this exporter POSTs to. */
  get url(): string {
    return this.#url;
  }

  /** Export one correlated trace: map to OTLP/JSON and fire-and-track the POST (the seam method). */
  export(trace: GenerationTrace): void {
    const body = JSON.stringify(traceToOtlpJson(trace, this.#mapping));
    // Build the OTLP request and POST it. Track the promise so `flush()` can await; swallow all
    // failures into `#lastError` so nothing throws past this seam (ABSENCE_DOES_NOT_BREAK_RENDER).
    const pending = this.#post(body)
      .then(() => {
        this.#successCount += 1;
      })
      .catch((err: unknown) => {
        this.#failureCount += 1;
        this.#lastError =
          err instanceof OtlpExportError
            ? err
            : new OtlpExportError(this.#url, "transport error", { cause: err });
      });
    this.#inFlight.add(pending);
    // Self-remove once settled so the set does not grow unbounded across many exports.
    void pending.finally(() => this.#inFlight.delete(pending));
  }

  /** POST the JSON body; reject with a typed {@link OtlpExportError} on a non-2xx or transport error. */
  async #post(body: string): Promise<void> {
    const controller = this.#timeoutMs > 0 ? new AbortController() : undefined;
    const timer =
      controller !== undefined
        ? setTimeout(() => controller.abort(), this.#timeoutMs)
        : undefined;
    try {
      const res = await this.#fetch(this.#url, {
        method: "POST",
        headers: this.#headers,
        body,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) {
        let responseBody = "";
        try {
          responseBody = (await res.text()).slice(0, 512);
        } catch {
          // Body is best-effort diagnostic only; ignore a body read failure.
        }
        throw new OtlpExportError(this.#url, `collector returned HTTP ${res.status}`, {
          status: res.status,
          responseBody,
        });
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /**
   * Await every export fired so far. Resolves once all in-flight POSTs settle (success OR captured
   * failure) — it NEVER rejects, mirroring the non-throwing seam; inspect {@link lastError} after.
   */
  async flush(): Promise<void> {
    // Snapshot then await; new exports fired during the await are not part of this flush.
    while (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight]);
    }
  }

  /** The most recent export error (non-2xx or transport), or `undefined` if none failed. */
  lastError(): OtlpExportError | undefined {
    return this.#lastError;
  }

  /** Number of successful (2xx) exports observed. */
  get successCount(): number {
    return this.#successCount;
  }

  /** Number of failed exports (non-2xx or transport) observed. */
  get failureCount(): number {
    return this.#failureCount;
  }

  /** Clear the captured error + counters (mirrors the in-memory exporter's `reset()`). */
  reset(): void {
    this.#lastError = undefined;
    this.#successCount = 0;
    this.#failureCount = 0;
  }
}
