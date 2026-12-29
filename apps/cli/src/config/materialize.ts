/**
 * T038 — parse the ever.yml `runtime:`/`materialize:`/`secrets:` block into the kernel
 * `DeclarativeSelection` (host-side; the kernel never opens ever.yml — Principle 1).
 *
 * The CLI is the HOST: it reads ever.yml (already YAML-parsed by {@link readEverYml}) and projects the
 * declarative generation-layer keys (feature 037) into the kernel selection surface
 * (`{ providers, extensions, secrets }`) the kernel resolves the seam against at boot. The block is
 * validated against `docs/specs/037-generation-layer/contracts/generation-layer.schema.json` via the
 * SHARED engine validator (`@ever-zero/runtime`'s `parseMaterializeConfig`) so the CLI and the engine agree
 * field-for-field — no second, drifting validator (CON-001).
 *
 * Mapping (all keys OPTIONAL, sane defaults; secrets BY NAME — Principle 9):
 *   - native (no `runtime:`/`materialize:`)  ⇒ an EMPTY selection; the seam stays DORMANT (FR-023),
 *     so a project without generation-layer keys boots exactly as before (strictly additive).
 *   - `runtime: "a"` (sugar) / `{ target: "a", codegen }` ⇒ `providers.runtime = "a"` (the kernel's
 *     `runtime:` selection LAYER — `resolveRuntime` + `resolveMaterialize` both read it).
 *   - `materialize:` ⇒ validated config (commit/seed/eval/regenerate/maxRetries), CARRIED on the
 *     result's normalized `config` for the build path; it does NOT itself add a provider layer.
 *   - `secrets:` ⇒ mapped BY NAME into `selection.secrets` (env-var NAMES, never values).
 *
 * Returns a discriminated result so the caller surfaces a human-readable error rather than silently
 * dropping a misconfigured block. Vendor-free: reuses the `@ever-zero/core` config shape + the
 * `@ever-zero/runtime` validator; no model SDK / guest runtime / vendor.
 *
 * ever-zero-cli · apps/cli/src/config/materialize.ts
 */

import { normalizeServiceSelection } from "./eve-options.js";
import type { DeclarativeSelection } from "@ever-zero/kernel";
import type { GenerationEverConfig } from "@ever-zero/core";
import { parseMaterializeConfig } from "@ever-zero/runtime";

/** A successful projection — the kernel selection surface + the normalized generation-layer config. */
export interface EverYmlSelectionOk {
  readonly ok: true;
  /** The kernel selection surface (providers/extensions/secrets) — what `createKernel` consumes. */
  readonly selection: DeclarativeSelection;
  /** The normalized {@link GenerationEverConfig} (the build path reads `materialize`/`codegen`). */
  readonly config: GenerationEverConfig;
}

/** A failed projection — the first validation error (human-readable). */
export interface EverYmlSelectionError {
  readonly ok: false;
  readonly error: string;
}

export type EverYmlSelectionResult = EverYmlSelectionOk | EverYmlSelectionError;

/**
 * `secrets.provider:` is the backend SELECTION token (051 FR-005 — read by
 * `secretsProviderSelectionFromConfig`, e.g. `ever-one`), not a by-name secret reference, so it is
 * taken out before the by-NAME validator runs (which would reject a hyphenated backend id as an
 * "inline value"). Every other `secrets:` entry is validated exactly as before. Never mutates `raw`.
 */
function withoutSecretsProviderToken(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const secrets = (raw as Record<string, unknown>)["secrets"];
  if (secrets === null || typeof secrets !== "object" || Array.isArray(secrets) || !("provider" in secrets)) return raw;
  const { provider: _token, ...refs } = secrets as Record<string, unknown>;
  void _token;
  const { secrets: _secrets, ...rest } = raw as Record<string, unknown>;
  void _secrets;
  return Object.keys(refs).length > 0 ? { ...rest, secrets: refs } : rest;
}

/**
 * Project a parsed ever.yml object into the kernel {@link DeclarativeSelection} (plus the normalized
 * generation-layer {@link GenerationEverConfig}). Validates the `runtime:`/`materialize:`/`secrets:`
 * block against the shared schema; returns an error result (never throws) when the block is invalid so
 * the host can surface a precise message. A native config (no generation-layer keys) yields an empty
 * selection — the seam stays dormant (FR-023).
 */
export function selectionFromEverYml(raw: unknown): EverYmlSelectionResult {
  const normalized = normalizeServiceSelection(raw);
  if (!normalized.ok) return normalized;
  const parsed = parseMaterializeConfig(withoutSecretsProviderToken(normalized.value));
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const config = parsed.config;
  const providers: Record<string, string> = {};
  // `runtime:` (sugar or structured) is normalized by the validator into `config.runtime` (the target
  // NAME). Map it onto the kernel's `runtime:` selection layer so BOTH resolveRuntime (035) and
  // resolveMaterialize (037) recognize the code-shaped guest. Omitted ⇒ native (no layer).
  //
  // TODO(NEEDS-CLARIFICATION, spec.md Clarifications "Final ever.yml spelling — runtime: sugar vs
  //   granular providers:"): this HOST today canonically expands the top-level `runtime: <guest>` sugar
  //   into the single `providers.runtime` selection. The granular form
  //   `providers: { agent, materialize, channel }` is ALSO proposed; whether the host
  //   should expand `runtime:` into that granular per-seam selection (and exactly where that expansion
  //   lives — here, or a kernel select layer) is settled by the per-runtime plugin features, not 037.
  //   Until pinned, the sugar maps to one `providers.runtime` layer; the granular form is not yet read.
  if (config.runtime !== undefined) providers.runtime = config.runtime;

  const selection: DeclarativeSelection = { providers, extensions: [] };
  // Secrets are referenced BY NAME only (Principle 9). The validator already rejected anything that
  // is not an env-var-style NAME, so this is a verbatim by-name carry — never a value.
  if (config.secrets !== undefined) selection.secrets = { ...config.secrets };

  return { ok: true, selection, config };
}
