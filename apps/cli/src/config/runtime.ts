/**
 * T030 — recognize the ever.yml OPT-IN Flue runtime selection + `runtime.flue` options block, and
 * canonicalize it into the kernel `DeclarativeSelection` (host-side; the kernel never opens ever.yml,
 * Principle 1).
 *
 * The CLI is the HOST: it reads ever.yml (already YAML-parsed) and projects the OPT-IN Flue runtime
 * selection into the kernel's `runtime:` selection LAYER (`RUNTIME_SELECTION_LAYER`). The canonical
 * runtime-selection key is `runtime:` (the kernel layer); `providers.agent: flue` is an accepted alias
 * the host canonicalizes (CL-4). The optional `runtime.flue` (a.k.a. `runtime_flue` / nested
 * `runtime: { flue }`) options block is validated against the vendored Flue schema's enums and the
 * `deploy ⇒ deployTarget` rule, then carried so the build path can read it; secrets are mapped BY NAME
 * (Principle 9). All keys are OPTIONAL with OSS-safe defaults (mode in-process, sandbox ever,
 * commit_generated false).
 *
 * STRICTLY ADDITIVE: a config WITHOUT a Flue selection is NOT selected here (the native default and the
 * existing `materialize.ts` generation-layer projection are untouched). The host does NOT depend on the
 * `@ever-zero/plugin-runtime-flue` package — selecting Flue requires no edit to any @ever-zero/* package beyond
 * this additive recognizer (integration discipline; the @ever-zero/deploy-vercel precedent).
 *
 * SPEC COPY IS AUTHORITATIVE: the option enums + the `deploy ⇒ deployTarget` rule below vendor
 * `docs/specs/044-plugin-runtime-flue/contracts/plugin-runtime-flue.schema.json` (mirrored in the
 * plugin's `src/config.ts`). On any change update both. `src/` never reaches into `docs/specs/`.
 *
 * TODO(NEEDS-CLARIFICATION, CL-4): the final ever.yml spelling — top-level `runtime: <guest>` sugar vs
 *   the granular `providers: { agent }` form — is settled by the per-runtime plugin features, not here.
 *   This host canonically expands BOTH recognized spellings into the single `providers.runtime` layer.
 *
 * ever-zero-cli · apps/cli/src/config/runtime.ts
 */

import type { DeclarativeSelection } from "@ever-zero/kernel";

/** The kernel's runtime-selection LAYER key (mirror of `RUNTIME_SELECTION_LAYER`; CL-4). */
export const FLUE_RUNTIME_LAYER = "runtime" as const;

/** The canonical Flue token + its accepted aliases (mirror of the plugin's `FLUE_TOKENS`). */
const FLUE_TOKENS = [
  "@ever-zero/plugin-runtime-flue",
  "ever-plugin-runtime-flue",
  "runtime-flue",
  "flue",
] as const;

/** The canonical runtime token written into the `runtime:` layer when Flue is selected. */
const FLUE_CANONICAL = "flue" as const;

/** Vendored Flue option enums (authoritative copy in the spec schema; move together). */
const FLUE_RUN_MODES = ["in-process", "deploy", "sdk"] as const;
const FLUE_SANDBOX_HOSTS = ["ever", "runtime"] as const;
const FLUE_DEPLOY_TARGETS = [
  "node",
  "cloudflare",
  "github-actions",
  "gitlab-ci",
  "daytona",
  "render",
] as const;

type FlueRunMode = (typeof FLUE_RUN_MODES)[number];
type FlueSandboxHost = (typeof FLUE_SANDBOX_HOSTS)[number];
type FlueDeployTarget = (typeof FLUE_DEPLOY_TARGETS)[number];

/** The fully-resolved Flue options the host carries (every defaulted field present). */
export interface ResolvedFlueOptions {
  readonly mode: FlueRunMode;
  readonly sandbox: FlueSandboxHost;
  readonly commit_generated: boolean;
  readonly deployTarget?: FlueDeployTarget;
}

/** A successful recognition — whether Flue is selected, the kernel selection, + the resolved options. */
export interface FlueSelectionOk {
  readonly ok: true;
  /** True iff the config selects the OPT-IN Flue runtime (else native; additive no-op). */
  readonly selected: boolean;
  /** The kernel selection surface (the `runtime:` layer + by-name secrets) — empty when not selected. */
  readonly selection: DeclarativeSelection;
  /** The resolved `runtime.flue` options (present only when selected). */
  readonly options?: ResolvedFlueOptions;
}

/** A failed recognition — the first validation error (human-readable). */
export interface FlueSelectionError {
  readonly ok: false;
  readonly error: string;
}

export type FlueSelectionResult = FlueSelectionOk | FlueSelectionError;

/** Extract a selection token from a `string | { target } | { token } | { name }` value. */
function selectionToken(value: unknown): unknown {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object") {
    const v = value as { target?: unknown; token?: unknown; name?: unknown };
    return v.target ?? v.token ?? v.name;
  }
  return undefined;
}

/** True when a token canonicalizes (trim + lower-case) to a Flue token (opt-in only). */
function matchesFlueToken(token: unknown): boolean {
  if (typeof token !== "string") return false;
  const c = token.trim().toLowerCase();
  if (c.length === 0) return false;
  return (FLUE_TOKENS as readonly string[]).some((t) => t.toLowerCase() === c);
}

/** True when `value` is a member of `allowed`. */
function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/** An env-var-style NAME (never an inline credential value; Principle 9). */
function looksLikeSecretName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]*$/.test(value);
}

/**
 * Locate the `runtime.flue` options block across the recognized spellings:
 *   - top-level `runtime_flue: { ... }` (a flat YAML key);
 *   - nested `runtime: { flue: { ... } }` (the structured form).
 * Returns `{}` when absent (defaults apply).
 */
function findFlueOptionsBlock(raw: Record<string, unknown>): Record<string, unknown> {
  const flat = raw.runtime_flue;
  if (flat !== null && typeof flat === "object") return flat as Record<string, unknown>;
  const runtime = raw.runtime;
  if (runtime !== null && typeof runtime === "object") {
    const nested = (runtime as { flue?: unknown }).flue;
    if (nested !== null && typeof nested === "object") return nested as Record<string, unknown>;
  }
  return {};
}

/**
 * Validate + default the `runtime.flue` options block (enums + the `deploy ⇒ deployTarget` rule).
 * Returns the resolved options or a readable error string (never throws). Mirrors the plugin's
 * `parseFlueConfig`; the spec schema is authoritative.
 */
function resolveFlueOptions(
  block: Record<string, unknown>,
): { ok: true; options: ResolvedFlueOptions } | { ok: false; error: string } {
  const mode = block.mode ?? "in-process";
  if (!isOneOf(mode, FLUE_RUN_MODES)) {
    return { ok: false, error: `runtime.flue.mode must be one of ${FLUE_RUN_MODES.join(", ")}` };
  }
  const sandbox = block.sandbox ?? "ever";
  if (!isOneOf(sandbox, FLUE_SANDBOX_HOSTS)) {
    return {
      ok: false,
      error: `runtime.flue.sandbox must be one of ${FLUE_SANDBOX_HOSTS.join(", ")}`,
    };
  }
  const deployTarget = block.deployTarget;
  if (deployTarget !== undefined && !isOneOf(deployTarget, FLUE_DEPLOY_TARGETS)) {
    return {
      ok: false,
      error: `runtime.flue.deployTarget must be one of ${FLUE_DEPLOY_TARGETS.join(", ")}`,
    };
  }
  if (mode === "deploy" && deployTarget === undefined) {
    return { ok: false, error: "runtime.flue.deployTarget is required when mode is 'deploy'" };
  }
  if (mode !== "deploy" && deployTarget !== undefined) {
    return { ok: false, error: "runtime.flue.deployTarget is only valid when mode is 'deploy'" };
  }
  const commit = block.commit_generated ?? false;
  if (typeof commit !== "boolean") {
    return { ok: false, error: "runtime.flue.commit_generated must be a boolean" };
  }
  return {
    ok: true,
    options: {
      mode,
      sandbox,
      commit_generated: commit,
      ...(deployTarget !== undefined ? { deployTarget } : {}),
    },
  };
}

/**
 * Recognize the OPT-IN Flue runtime selection in a parsed ever.yml object and canonicalize it into the
 * kernel {@link DeclarativeSelection}. When NOT selected, returns `{ ok: true, selected: false }` with
 * an empty selection (native default; additive — the existing projection is untouched). When selected,
 * the `runtime:` layer carries the canonical `flue` token, the `runtime.flue` options are validated +
 * resolved, and `secrets:` are mapped BY NAME. An invalid options block returns an error result
 * (never throws) so the host surfaces a precise message.
 */
export function flueSelectionFromEverYml(raw: unknown): FlueSelectionResult {
  if (raw === null || typeof raw !== "object") {
    return { ok: true, selected: false, selection: { providers: {}, extensions: [] } };
  }
  const cfg = raw as Record<string, unknown>;

  const fromRuntime = matchesFlueToken(selectionToken(cfg.runtime));
  const providers = cfg.providers as { agent?: unknown } | undefined;
  const fromAgent = matchesFlueToken(selectionToken(providers?.agent));
  const selected = fromRuntime || fromAgent;

  if (!selected) {
    return { ok: true, selected: false, selection: { providers: {}, extensions: [] } };
  }

  const resolved = resolveFlueOptions(findFlueOptionsBlock(cfg));
  if (!resolved.ok) {
    return { ok: false, error: `@ever-zero/plugin-runtime-flue: invalid ever.yml: ${resolved.error}` };
  }

  // Canonicalize BOTH recognized spellings into the single `runtime:` selection layer.
  const selection: DeclarativeSelection = {
    providers: { [FLUE_RUNTIME_LAYER]: FLUE_CANONICAL },
    extensions: [],
  };

  // Secrets BY NAME (Principle 9). Reject anything that is not an env-var-style NAME.
  const secrets = cfg.secrets;
  if (secrets !== null && typeof secrets === "object") {
    const byName: Record<string, string> = {};
    for (const [k, v] of Object.entries(secrets as Record<string, unknown>)) {
      if (!looksLikeSecretName(v)) {
        return {
          ok: false,
          error: `@ever-zero/plugin-runtime-flue: secrets.${k} must be an env-var NAME, not a value (Principle 9)`,
        };
      }
      byName[k] = v;
    }
    if (Object.keys(byName).length > 0) selection.secrets = byName;
  }

  return { ok: true, selected: true, selection, options: resolved.options };
}
