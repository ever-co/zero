/**
 * Telemetry: tier/cache analytics spans (§15, §15.2).
 *
 * The runtime is the host band; observability is one of its jobs (§15). This module defines a
 * minimal, vendor-neutral span interface the conductor wraps each stage in. The DEFAULT is a no-op
 * (zero overhead); a deployment swaps in an OpenTelemetry adapter.
 *
 * TODO(M3): an OpenTelemetry exporter adapter is a separate concern (feature 015/observability);
 *   the runtime owns only the SEAM (this interface) so it never hard-depends on an OTel SDK.
 *
 * Grounding: §15 (host band owns observability). Nothing invented (no vendor imported).
 */

/** A single timed span over a pipeline stage or tier operation. */
export interface Span {
  /** Attach a key/value attribute (e.g. tier, cacheHit, route). */
  setAttribute(key: string, value: string | number | boolean): void;
  /** Record an exception against the span. */
  recordException(error: unknown): void;
  /** End the span (idempotent). */
  end(): void;
}

/** The telemetry surface the conductor calls — vendor-neutral. */
export interface Telemetry {
  /** Start a span for a named operation, with optional initial attributes. */
  startSpan(name: string, attributes?: Record<string, string | number | boolean>): Span;
}

/** A zero-overhead no-op telemetry — the default when no exporter is configured. */
export class NoopTelemetry implements Telemetry {
  startSpan(): Span {
    return NOOP_SPAN;
  }
}

const NOOP_SPAN: Span = {
  setAttribute() {
    /* no-op */
  },
  recordException() {
    /* no-op */
  },
  end() {
    /* no-op */
  },
};

/**
 * Run `fn` inside a telemetry span, recording exceptions and always ending the span. Returns the
 * function's result. Telemetry failures NEVER affect the wrapped operation: a span method that
 * throws (a misbehaving exporter) is swallowed so observability can never break the render (§15).
 */
export async function withSpan<T>(
  telemetry: Telemetry,
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const span = telemetry.startSpan(name, attributes);
  try {
    return await fn(span);
  } catch (err) {
    safely(() => span.recordException(err));
    throw err;
  } finally {
    safely(() => span.end());
  }
}

/**
 * The synchronous counterpart of {@link withSpan} — wraps a synchronous stage in a span, recording
 * exceptions and always ending the span. Telemetry failures NEVER affect the wrapped operation.
 */
export function withSyncSpan<T>(
  telemetry: Telemetry,
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => T,
): T {
  const span = telemetry.startSpan(name, attributes);
  try {
    return fn(span);
  } catch (err) {
    safely(() => span.recordException(err));
    throw err;
  } finally {
    safely(() => span.end());
  }
}

/** Run a span side-effect, swallowing any exporter error — observability never breaks the render. */
function safely(op: () => void): void {
  try {
    op();
  } catch {
    /* a misbehaving telemetry exporter must never affect the wrapped operation (§15) */
  }
}
