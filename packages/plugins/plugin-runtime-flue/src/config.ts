/**
 * @ever-zero/plugin-runtime-flue · config.ts — the VENDORED `ever.yml` Flue-selection + options shape.
 *
 * Package role (044-plugin-runtime-flue): the declarative surface this opt-in integration plugin
 *   adds to `ever.yml` — selecting the Flue runtime under `providers.agent` and its `runtime.flue`
 *   options block (run-mode, sandbox host, deploy target, commit policy), plus the by-NAME `secrets`
 *   map. Selection + tuning is DATA, never code (P1); secrets are referenced BY NAME, never as
 *   values (P9). The kernel never opens `ever.yml` — the host/CLI parses this fragment into the
 *   kernel's `DeclarativeSelection` (the `runtime:` selection LAYER key; CL-4).
 *
 * SPEC COPY IS AUTHORITATIVE: this vendors
 *   `docs/specs/044-plugin-runtime-flue/contracts/plugin-runtime-flue.schema.json`. This file and
 *   the spec JSON-Schema MOVE TOGETHER; on any change, update both. `src/` never reaches into
 *   `docs/specs/`. The validator below is dependency-free (no zod) and creds-free/deterministic so
 *   the offline test substrate exercises it without secrets.
 *
 * FR/CON: FR-001..FR-007 (the runtime options), FR-008 (token-by-name selection), FR-005/P9
 *   (secrets by NAME), FR-002 (all keys optional with OSS-safe defaults). The default (mode
 *   in-process, sandbox ever, commit_generated false) runs the materialized agent creds-free with no
 *   commercial dependency engaged.
 */

import type {
  FlueRunMode,
  FlueDeployTarget,
  FlueRuntimeConfig,
} from "./contracts.js";
import type { FlueMcpBackend } from "./bridge/mcp.js";

/** The valid `runtime.flue.mode` values (schema `enum`). */
export const FLUE_RUN_MODES = ["in-process", "deploy", "sdk"] as const;

/** The valid `runtime.flue.sandbox` values (schema `enum`). */
export const FLUE_SANDBOX_HOSTS = ["ever", "runtime"] as const;
export type FlueSandboxHost = (typeof FLUE_SANDBOX_HOSTS)[number];

/** The valid `runtime.flue.mcp` values (schema `enum`; mirrors the sandbox host choice). */
export const FLUE_MCP_BACKENDS = ["ever", "runtime"] as const;

/** The valid `runtime.flue.deployTarget` values (schema `enum`; Flue's own set). */
export const FLUE_DEPLOY_TARGETS = [
  "node",
  "cloudflare",
  "github-actions",
  "gitlab-ci",
  "daytona",
  "render",
] as const;

/** The schema `default` for `mode` (FR-001). */
export const DEFAULT_FLUE_RUN_MODE: FlueRunMode = "in-process";
/** The schema `default` for `sandbox` (FR-006). */
export const DEFAULT_FLUE_SANDBOX: FlueSandboxHost = "ever";
/** The schema `default` for `commit_generated` (FR-007). */
export const DEFAULT_FLUE_COMMIT_GENERATED = false;
/** The schema `default` for `mcp` (FR-020) — Ever Zero's `@ever-zero/plugin-proto-mcp`. */
export const DEFAULT_FLUE_MCP: FlueMcpBackend = "ever";

/**
 * The default gitignored build-cache folder for generated Flue `.ts` (037 `runtime.codegen.outDir`).
 * `ever.output/**` is gitignored at the repo root; generated artifacts NEVER land under `.ever/`.
 */
export const DEFAULT_FLUE_OUTPUT_DIR = "ever.output/flue";

/** The fully-resolved Flue options after defaults are applied (every field present). */
export interface ResolvedFlueConfig {
  readonly mode: FlueRunMode;
  readonly sandbox: FlueSandboxHost;
  readonly mcp: FlueMcpBackend;
  readonly deployTarget?: FlueDeployTarget;
  readonly commit_generated: boolean;
}

/** Carries the offending path + message for an `ever.yml` shape error (host-surfaceable). */
export class FlueConfigError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`@ever-zero/plugin-runtime-flue: invalid ever.yml (${path}): ${message}`);
    this.name = "FlueConfigError";
    this.path = path;
  }
}

/** True when `value` is one of `allowed` (a typed `enum` membership test). */
function isOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/**
 * Parse + validate the `runtime.flue` options block against the vendored schema, returning a
 * fully-defaulted {@link ResolvedFlueConfig}. Enforces the schema's `enum`s and the
 * `deploy ⇒ deployTarget` / `non-deploy ⇒ no deployTarget` `allOf` rules, failing closed via
 * {@link FlueConfigError}. Creds-free + deterministic (no zod; the offline substrate exercises it
 * without secrets). An absent/empty block resolves the OSS-safe defaults (in-process / ever / no commit).
 */
export function parseFlueConfig(raw: unknown): ResolvedFlueConfig {
  const block: Record<string, unknown> =
    raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const mode = block.mode ?? DEFAULT_FLUE_RUN_MODE;
  if (!flueConfigGuards.isRunMode(mode)) {
    throw new FlueConfigError("runtime.flue.mode", `must be one of ${FLUE_RUN_MODES.join(", ")}`);
  }

  const sandbox = block.sandbox ?? DEFAULT_FLUE_SANDBOX;
  if (!flueConfigGuards.isSandboxHost(sandbox)) {
    throw new FlueConfigError(
      "runtime.flue.sandbox",
      `must be one of ${FLUE_SANDBOX_HOSTS.join(", ")}`,
    );
  }

  const mcp = block.mcp ?? DEFAULT_FLUE_MCP;
  if (!flueConfigGuards.isMcpBackend(mcp)) {
    throw new FlueConfigError("runtime.flue.mcp", `must be one of ${FLUE_MCP_BACKENDS.join(", ")}`);
  }

  const deployTarget = block.deployTarget;
  if (deployTarget !== undefined && !flueConfigGuards.isDeployTarget(deployTarget)) {
    throw new FlueConfigError(
      "runtime.flue.deployTarget",
      `must be one of ${FLUE_DEPLOY_TARGETS.join(", ")}`,
    );
  }

  // The allOf rule: `deploy` requires a deployTarget; a non-deploy mode must NOT set one.
  if (mode === "deploy" && deployTarget === undefined) {
    throw new FlueConfigError(
      "runtime.flue.deployTarget",
      "is required when mode is 'deploy'",
    );
  }
  if (mode !== "deploy" && deployTarget !== undefined) {
    throw new FlueConfigError(
      "runtime.flue.deployTarget",
      "is only valid when mode is 'deploy'",
    );
  }

  const commitRaw = block.commit_generated ?? DEFAULT_FLUE_COMMIT_GENERATED;
  if (typeof commitRaw !== "boolean") {
    throw new FlueConfigError("runtime.flue.commit_generated", "must be a boolean");
  }

  const resolved: ResolvedFlueConfig = {
    mode,
    sandbox,
    mcp,
    commit_generated: commitRaw,
    ...(deployTarget !== undefined ? { deployTarget } : {}),
  };
  return resolved;
}

/** Re-export the option type so callers import the shape from one place. */
export type { FlueRuntimeConfig };

/** The exported helpers used by the offline test substrate to assert enum membership. */
export const flueConfigGuards = {
  isRunMode: (v: unknown): v is FlueRunMode => isOneOf(v, FLUE_RUN_MODES),
  isSandboxHost: (v: unknown): v is FlueSandboxHost => isOneOf(v, FLUE_SANDBOX_HOSTS),
  isMcpBackend: (v: unknown): v is FlueMcpBackend => isOneOf(v, FLUE_MCP_BACKENDS),
  isDeployTarget: (v: unknown): v is FlueDeployTarget => isOneOf(v, FLUE_DEPLOY_TARGETS),
} as const;
