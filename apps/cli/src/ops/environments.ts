/**
 * ops/environments — the three-environment model + per-environment Agent/model scoping (T026).
 *
 * `Environment ∈ {production, preview, development}` (§62 — exactly three). Env vars scope per
 * environment with per-branch overrides; the resolved Agent/model also scopes per environment, read
 * from declarative `ever.yml` selection (cheap local model in preview, hosted in prod — FR-006,
 * FR-007, FR-012). Secrets are referenced BY NAME, never inlined (NFR-006, Principle 9).
 *
 * This is the `EnvOps` impl the `0 env` verb delegates to. `env pull` writes a local env file;
 * `env run` injects vars WITHOUT writing to disk.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { spawn } from "node:child_process";
import type { SecretsProvider } from "@ever-zero/kernel";
import { readEverYml, writeEverYml, withSecretRef, type EverYml } from "../ever-yml.js";
import type { Environment, EnvOps } from "./contracts.js";
import { loadLocalDevSecrets, resolveRefValues } from "./secrets-provider.js";

/** The three environments (§62). */
export const ENVIRONMENTS: readonly Environment[] = ["production", "preview", "development"];

/** Narrow an arbitrary string to a valid `Environment`, defaulting to `development`. */
export function asEnvironment(value: string | undefined): Environment {
  return (ENVIRONMENTS as readonly string[]).includes(value ?? "")
    ? (value as Environment)
    : "development";
}

/**
 * A deploy-time environment NAME (RESOLVED): either one of the three built-in
 * {@link Environment}s OR a custom named environment declared under ever.yml `environments:` and
 * selected via `0 deploy --target=<name>`. Additive — it WIDENS the deploy path's env without
 * touching the closed three-environment {@link Environment} union the rest of the contract uses.
 */
export type DeployEnvironment = Environment | (string & {});

/** Whether a name is one of the three built-in environments. */
export function isBuiltinEnvironment(name: string): name is Environment {
  return (ENVIRONMENTS as readonly string[]).includes(name);
}

/** Raised when `--target=<name>` names an environment that is not declared in ever.yml. */
export class UnknownTargetEnvironmentError extends Error {
  readonly code = "unknown-target-environment" as const;
  constructor(
    readonly target: string,
    readonly known: readonly string[],
  ) {
    super(
      `Unknown --target environment "${target}". Declare it under ever.yml \`environments:\` ` +
        `(or use one of the built-in environments). Known: ${known.join(", ")}.`,
    );
    this.name = "UnknownTargetEnvironmentError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * The names of every environment a `--target` may select: the three built-ins PLUS every key declared
 * under ever.yml `environments:` (excluding the reserved `branches:` overrides block). Deterministic +
 * sorted-stable in declaration order after the built-ins. Used to validate `--target` and to report
 * the known set in the error.
 */
export function knownTargetEnvironments(doc: EverYml): readonly string[] {
  const declared = Object.keys(environmentsBlock(doc)).filter((k) => k !== "branches");
  const out: string[] = [...ENVIRONMENTS];
  for (const name of declared) if (!out.includes(name)) out.push(name);
  return out;
}

/**
 * Resolve a `0 deploy --target=<name>` selection to a concrete {@link DeployEnvironment} (RESOLVED). A built-in name (`production`/`preview`/`development`) is accepted directly; a
 * custom name is accepted ONLY when it is declared under ever.yml `environments:` — otherwise a clear
 * {@link UnknownTargetEnvironmentError} is thrown (the deploy never silently falls back to a default).
 * This keeps the default-preview / `--prod`-production behavior untouched: `--target` is the ADDITIVE
 * named-environment path.
 */
export function resolveTargetEnvironment(doc: EverYml, target: string): DeployEnvironment {
  if (isBuiltinEnvironment(target)) return target;
  const declared = knownTargetEnvironments(doc);
  if (declared.includes(target)) return target;
  throw new UnknownTargetEnvironmentError(target, declared);
}

/**
 * The declarative env+model scoping block in `ever.yml`:
 *
 *   environments:
 *     production:  { model: ever-provider-ai-sdk, env: { DATABASE_URL: "@db-url" } }
 *     preview:     { model: ever-provider-local,  env: { DATABASE_URL: "@db-url-preview" } }
 *     development: { model: ever-provider-local }
 *     branches:
 *       feat/*: { env: { FLAG_X: "@flag-x" } }   # per-branch overrides
 *
 * Values under `env:` are secret REFERENCES by name (Principle 9), never literal values.
 */
interface EnvScope {
  model?: string;
  env?: Record<string, string>;
}

interface EnvironmentsBlock {
  production?: EnvScope;
  preview?: EnvScope;
  development?: EnvScope;
  branches?: Record<string, EnvScope>;
}

/**
 * Read a NAMED environment scope (the three built-ins OR a custom `--target` env) from the raw
 * `environments:` block, safely — the `EnvironmentsBlock` interface only names the built-ins, so a
 * custom key (e.g. `staging`) is read through the underlying record. The reserved `branches:` block is
 * NOT an env scope and is never returned here.
 */
function envScopeFor(doc: EverYml, env: DeployEnvironment): EnvScope | undefined {
  if (env === "branches") return undefined;
  const raw = doc["environments"];
  if (!raw || typeof raw !== "object") return undefined;
  const scope = (raw as Record<string, unknown>)[env];
  return scope && typeof scope === "object" ? (scope as EnvScope) : undefined;
}

function environmentsBlock(doc: EverYml): EnvironmentsBlock {
  const block = doc["environments"];
  return block && typeof block === "object" ? (block as EnvironmentsBlock) : {};
}

/** Match a branch name against a per-branch glob key (trivial trailing-`*` prefix glob). */
function branchMatches(pattern: string, branch: string): boolean {
  if (pattern === branch || pattern === "*") return true;
  if (pattern.endsWith("*")) return branch.startsWith(pattern.slice(0, -1));
  return false;
}

/**
 * Resolve the env-var references for an environment, layering per-branch overrides on top (FR-006).
 * Accepts the three built-in {@link Environment}s AND a custom `--target` {@link DeployEnvironment}
 * declared under ever.yml `environments:` — a named scope's `env:` layers
 * over the top-level `env:` exactly like a built-in scope's does.
 */
export function resolveEnvVars(
  doc: EverYml,
  env: DeployEnvironment,
  branch?: string,
): Readonly<Record<string, string>> {
  const block = environmentsBlock(doc);
  const base = { ...(doc.env ?? {}), ...(envScopeFor(doc, env)?.env ?? {}) };
  if (branch !== undefined && block.branches) {
    for (const [pattern, scope] of Object.entries(block.branches)) {
      if (branchMatches(pattern, branch)) Object.assign(base, scope.env ?? {});
    }
  }
  return base;
}

/**
 * Resolve the Agent/model token for an environment from declarative `ever.yml` selection — a cheap
 * local model in preview/development, a hosted model in production (FR-007, FR-012). Falls back to
 * the top-level `agent:` selection, then to `null` (no model resolved).
 */
export function resolveModelFor(doc: EverYml, env: DeployEnvironment): string | null {
  const scoped = envScopeFor(doc, env)?.model;
  if (typeof scoped === "string") return scoped;
  const top = doc["agent"];
  return typeof top === "string" ? top : null;
}

/** Write `ever.yml` with an env-var reference set under a specific environment scope. */
function withEnvScopeRef(doc: EverYml, env: Environment, name: string, ref: string): EverYml {
  // Reuse the secret-value guard so a literal value can never be inlined (Principle 9).
  const guarded = withSecretRef({ env: {} }, name, ref);
  const refValue = (guarded.env ?? {})[name]!;
  const block = environmentsBlock(doc);
  const scope: EnvScope = { ...(block[env] ?? {}) };
  scope.env = { ...(scope.env ?? {}), [name]: refValue };
  return { ...doc, environments: { ...block, [env]: scope } };
}

/** Remove an env-var reference from an environment scope. */
function withoutEnvScopeRef(doc: EverYml, env: Environment, name: string): EverYml {
  const block = environmentsBlock(doc);
  const scope: EnvScope = { ...(block[env] ?? {}) };
  const next = { ...(scope.env ?? {}) };
  delete next[name];
  scope.env = next;
  return { ...doc, environments: { ...block, [env]: scope } };
}

/**
 * The `EnvOps` implementation over `ever.yml`. The optional `ref` lets `add`/`update` carry the
 * by-name secret reference; the trailing `command` on `run` is injected without writing to disk.
 */
export class EverYmlEnvOps implements EnvOps {
  constructor(
    private readonly cwd: string,
    /** `add`/`update` carry the by-name secret reference here (set by the command before the call). */
    private pendingRef: string | undefined = undefined,
    /**
     * The `SecretsProvider` `run` resolves by-name references through (§33, Principle 9). Optional:
     * defaults to the creds-free LOCAL/dev provider (seeded from `.ever/secrets.local.json` +
     * `process.env`); a host injects a live vault/KMS-backed provider here behind an env gate.
     */
    private readonly secrets?: SecretsProvider,
  ) {}

  /** Set the by-name reference the next `add`/`update` writes. */
  withRef(ref: string): this {
    this.pendingRef = ref;
    return this;
  }

  async ls(env: Environment, branch?: string): Promise<Readonly<Record<string, string>>> {
    const doc = await readEverYml(this.cwd);
    return resolveEnvVars(doc, env, branch);
  }

  async add(env: Environment, name: string, _opts?: { branch?: string }): Promise<void> {
    const ref = this.pendingRef ?? `@${name.toLowerCase()}`;
    const doc = await readEverYml(this.cwd);
    await writeEverYml(this.cwd, withEnvScopeRef(doc, env, name, ref));
  }

  async update(env: Environment, name: string, opts?: { branch?: string }): Promise<void> {
    // update is add over an existing name (idempotent re-point of the reference).
    await this.add(env, name, opts);
  }

  async rm(env: Environment, name: string): Promise<void> {
    const doc = await readEverYml(this.cwd);
    await writeEverYml(this.cwd, withoutEnvScopeRef(doc, env, name));
  }

  /**
   * `0 env pull` — write a local env file (FR-006; Principle 9). Two modes:
   *
   *   - DEFAULT (`resolve` unset/false): write the by-NAME references verbatim (`DATABASE_URL=@db-url`)
   *     to `.env.ever`. This is the reference-only artifact — values come from the secrets provider at
   *     run time; the file records the references, never literal secrets. KEEP this as the default.
   *
   *   - OPT-IN (`resolve: true`): ALSO resolve the by-name references THROUGH the `SecretsProvider`
   *     into their VALUES, writing a runtime-only env file (default a gitignored `.env`) for local dev.
   *     Reuses the EXACT seam `run()` uses (`this.secrets ?? loadLocalDevSecrets`, then `resolveRefValues`),
   *     so the LOCAL/dev path is creds-free and a host can swap a live vault/KMS provider in (Principle 8).
   *     A reference the provider can NOT resolve keeps its raw `@ref` string (a visible configuration
   *     gap, not a crash). The resolved file holds LOCAL DEV values only and is NEVER committed — keep
   *     it gitignored; ever.yml stays reference-only.
   *
   * The default `file` follows the mode: `.env.ever` for references, `.env` for resolved values.
   */
  async pull(
    env: Environment,
    file?: string,
    opts?: { resolve?: boolean },
  ): Promise<{ file: string }> {
    const doc = await readEverYml(this.cwd);
    const refs = resolveEnvVars(doc, env);
    // resolve=true → decrypt references to VALUES through the SAME secrets seam `run()` uses; an
    // unresolved ref is preserved verbatim (visible gap). Default keeps the by-name references as-is.
    const entries = opts?.resolve
      ? await resolveRefValues(refs, this.secrets ?? (await loadLocalDevSecrets(this.cwd)), { environment: env })
      : refs;
    const lines = Object.entries(entries).map(([k, v]) => `${k}=${v}`);
    const resolvedFile = file ?? (opts?.resolve ? ".env" : ".env.ever");
    const target = path.join(this.cwd, resolvedFile);
    await fs.writeFile(target, lines.join("\n") + (lines.length ? "\n" : ""), "utf8");
    return { file: resolvedFile };
  }

  /**
   * `0 env run -- <cmd>` — inject the env vars for `env` WITHOUT writing to disk (FR-006), then
   * spawn the command with them in the child environment. Nothing is written to disk on this path.
   *
   * REAL: resolve the by-name references for the environment THROUGH the `SecretsProvider` into their
   * VALUES (Principle 9 / §33), then spawn the child with the DECRYPTED values injected into its env,
   * returning the child's exit code (deterministic, scriptable). The default provider is the creds-free
   * LOCAL/dev one (`.ever/secrets.local.json` + `process.env`); a host injects a live vault/KMS-backed
   * provider via the constructor behind an env gate. A reference the provider can NOT resolve keeps its
   * raw `@ref` string (a visible configuration gap, not a crash). An empty command is a no-op success.
   */
  async run(env: Environment, command: string[]): Promise<{ exitCode: number }> {
    const doc = await readEverYml(this.cwd);
    const refs = resolveEnvVars(doc, env);
    // Resolve each by-name reference to its VALUE through the secrets provider (decryption boundary).
    const provider = this.secrets ?? (await loadLocalDevSecrets(this.cwd));
    const resolved = await resolveRefValues(refs, provider, { environment: env });
    if (command.length === 0) return { exitCode: 0 }; // nothing to run; injection plan is the result.
    const [cmd, ...args] = command;
    return new Promise<{ exitCode: number }>((resolve) => {
      const child = spawn(cmd!, args, {
        cwd: this.cwd,
        // The child receives provider-decrypted VALUES (not the raw `@ref` strings) — Principle 9.
        env: { ...process.env, ...resolved },
        stdio: "inherit",
        shell: false,
      });
      child.on("error", () => resolve({ exitCode: 127 })); // command not found / spawn error.
      child.on("close", (code) => resolve({ exitCode: code ?? 0 }));
    });
  }
}
