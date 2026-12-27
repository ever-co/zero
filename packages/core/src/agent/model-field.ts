/**
 * `ModelRef` — the swappable model FIELD (not a contract).
 * @ever-zero/core · packages/core/src/agent/model-field.ts
 *
 * The core primitive is the Agent, NOT a bare model: the model is one config field of the
 * Agent (`GenOpts.model`), never the request handler. Changing it MUST NOT change the
 * `AgentProvider` contract (§34 / §72.2; Constitution Principle 2; FR-001, FR-005, D1).
 *
 * No vendor is named here — a `ModelRef` is a gateway-style `provider/model` string or a
 * structured `{ provider, model }`. The runtime holds the ref; the adapter resolves it.
 */

/**
 * The model as one swappable field. Either a gateway-style `"provider/model"` string
 * (e.g. the AI-Gateway form) or a structured pair. Both are opaque to the core.
 */
export type ModelRef =
  | string
  | { readonly provider: string; readonly model: string };

/** The structured form of a {@link ModelRef} — a `{ provider, model }` pair. */
export type StructuredModelRef = { readonly provider: string; readonly model: string };

/** Narrow a {@link ModelRef} to its structured form. */
export function isStructuredModelRef(ref: ModelRef): ref is StructuredModelRef {
  return (
    typeof ref === "object" &&
    ref !== null &&
    typeof (ref as { provider?: unknown }).provider === "string" &&
    typeof (ref as { model?: unknown }).model === "string"
  );
}

/**
 * Structural guard that an arbitrary value is a {@link ModelRef} (a non-empty gateway string OR a
 * `{ provider, model }` pair). Useful for validating `GenOpts.model` arriving from untyped config.
 */
export function isModelRef(value: unknown): value is ModelRef {
  if (typeof value === "string") return value.length > 0;
  return isStructuredModelRef(value as ModelRef);
}

/**
 * Normalise any {@link ModelRef} to its `"provider/model"` string form (purely for logging /
 * cache-key composition). Does NOT validate the provider or model — that is the adapter's job.
 * A bare string with no `/` is returned unchanged (the gateway interprets it).
 */
export function modelRefToString(ref: ModelRef): string {
  return isStructuredModelRef(ref) ? `${ref.provider}/${ref.model}` : ref;
}

/**
 * Parse a {@link ModelRef} into its structured `{ provider, model }` form, or `undefined` when the
 * ref is a bare gateway string with no `provider/model` separator (those stay opaque — the gateway
 * interprets them). Pure string parsing — no validation of the provider/model identities, no I/O.
 * A structured ref is returned as-is; a `"a/b/c"` string keeps everything after the FIRST `/` as
 * the model so a provider namespace is preserved.
 */
export function parseModelRef(ref: ModelRef): StructuredModelRef | undefined {
  if (isStructuredModelRef(ref)) return ref;
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1) return undefined;
  return { provider: ref.slice(0, slash), model: ref.slice(slash + 1) };
}
