/**
 * @ever-zero/plugin-runtime-eve · trace.ts — runtime observability against the host SpanSink (043).
 *
 * Role: record which runtime is active + the run mode + service boot/teardown + the `eve/client`
 *   request subtree against the host 035 `SpanSink`, nested under the pipeline's structural spans
 *   (consistent with 007). NO secret value ever enters a span (NFR-002).
 *
 * FR/CON: FR-015 (observability), NFR-002 (no secret in a span). Constitution P9.
 *
 * THIS UNIT (U8 — integration): T036 lands `emitRuntimeSpan`. The helper forwards ONLY the structural
 *   attrs the caller supplies, after a defensive redaction pass that strips any attr whose VALUE looks
 *   like a resolved secret (a high-entropy literal) — secrets ride by NAME, never as a value (P9). The
 *   emit is OPTIONAL: a `undefined` sink is a no-op (observability is host-wired; never required).
 */

import type { SpanSink } from "@ever-zero/core";

/** The structural runtime span names this plugin emits (stable, secret-free). */
export const EVE_SPAN_NAMES = {
  boot: "runtime.eve.boot",
  teardown: "runtime.eve.teardown",
  request: "runtime.eve.request",
} as const;

/** The redaction marker substituted for an attr value that looks like a resolved secret (NFR-002). */
export const REDACTED = "[redacted]" as const;

/**
 * Span attr KEYS whose VALUE is treated as a resolved-secret carrier and ALWAYS redacted (a buggy
 * caller that passes a value under one of these keys must never leak it). Secret REFERENCES ride under
 * the explicit `*Secret`/`*Ref` naming convention (e.g. `baseUrlSecret`) and are NOT in this set, so a
 * by-name reference survives while a resolved value under `token`/`key`/`secret`/… is stripped (P9).
 */
const SECRET_VALUE_KEYS: ReadonlySet<string> = new Set([
  "token",
  "key",
  "apiKey",
  "secret",
  "secretValue",
  "bearer",
  "password",
  "credential",
  "auth",
]);

/**
 * Heuristic: a span attr VALUE that looks like a resolved high-entropy credential (a long, mixed
 * base64/hex/token-style blob with no spaces). Secret REFERENCES are short uppercase NAMEs (e.g.
 * `EVE_BASE_URL`), which this never matches; only a literal value trips it. Conservative on purpose —
 * a false positive merely redacts a benign string in a diagnostic span; a false negative would leak a
 * secret, so the guard biases toward redaction (P9 / NFR-002).
 */
function looksLikeSecretValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (value.includes(" ")) return false;
  // A long, dense token (sk-..., a base64/hex blob, a JWT-ish segment). Names are short + uppercase.
  if (value.length >= 24 && /[A-Za-z0-9+/_=.-]{24,}/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value)) {
    return true;
  }
  return false;
}

/**
 * Redact any attr whose value looks like a resolved secret (defensive, NFR-002). Returns a NEW attrs
 * record (the input is never mutated). Non-string + name-shaped values pass through verbatim.
 */
function redactAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    // Redact a value carried under a secret-value key (a buggy caller), OR any value that looks like a
    // resolved high-entropy credential — secrets ride by NAME (under a `*Secret`/`*Ref` key), never as
    // a value (P9 / NFR-002).
    out[key] = SECRET_VALUE_KEYS.has(key) || looksLikeSecretValue(value) ? REDACTED : value;
  }
  return out;
}

/**
 * Emit a structural runtime span (secret-free attrs only) against the host {@link SpanSink}. Records
 * which runtime is active + the run mode + the service lifecycle / `eve/client` request subtree (007).
 *
 *   - `sink === undefined` ⇒ a NO-OP (observability is host-wired; the runtime never requires a sink);
 *   - attrs ride by NAME — any value that looks like a RESOLVED secret is REDACTED before emit (P9).
 *
 * Deterministic + creds-free: identical input ⇒ identical recorded span. Never throws.
 */
export function emitRuntimeSpan(
  sink: SpanSink | undefined,
  name: string,
  attrs?: Record<string, unknown>,
): void {
  if (sink === undefined) return;
  if (attrs === undefined) {
    sink.emit(name);
    return;
  }
  sink.emit(name, redactAttrs(attrs));
}
