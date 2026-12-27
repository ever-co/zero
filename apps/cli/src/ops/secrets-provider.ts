/**
 * ops/secrets-provider — the creds-free LOCAL/dev secrets seam for `0 env run` (§33, Principle 9)
 * + the documented `<source>:<NAME>` secret-handle parsing (051-secrets-providers, FR-006).
 *
 * ever.yml stores env vars as REFERENCES by name (e.g. `DATABASE_URL: "@db-url"`), never literal
 * values (Principle 9). `0 env run -- <cmd>` must inject the DECRYPTED values into the child, not the
 * raw `@ref` strings. The decryption is the secrets backend's job; this module owns the BOUNDARY +
 * the creds-free LOCAL/dev provider so the local-dev path works offline with no credential.
 *
 * The shape mirrors `@ever-zero/kernel`'s `SecretsProvider` (a by-NAME `get`), so a host can swap a live
 * vault/KMS-backed provider in declaratively with no code change here (Principle 8). The LIVE remote
 * resolution is env-gated by the caller — only the local provider lives here.
 *
 * 051 (ADDITIVE — `secretNameOf` and the `@` shorthand are UNCHANGED): the documented handle forms
 * (configuration.md L162-174) are now IMPLEMENTED — `secret:NAME` routes to the resolved
 * `SecretsProviderRef` winner, `env:NAME` routes to `EnvSecretsProvider` (bypassing the selected
 * backend), the legacy `@name` keeps resolving through the default/selected provider, and a bare
 * literal stays a literal (never resolved). See {@link parseSecretHandle} /
 * {@link createSecretHandleResolver}.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  EnvSecretsProvider,
  isWriteOnlyBackendError,
  type SecretResolution,
  type SecretScope,
  type SecretsProvider,
} from "@ever-zero/kernel";

/** A by-name secret reference as it appears in ever.yml (`@db-url`) and after normalization (`db-url`). */
export const SECRET_REF_PREFIX = "@";

/**
 * Normalize an ever.yml env value into a resolvable secret NAME, or `null` when it is not a reference.
 * A reference is the leading-`@` form (`@db-url` → `db-url`); a non-`@` value is a plain literal that
 * is NOT resolved through the provider (it is already a value, e.g. a public, non-secret default).
 */
export function secretNameOf(ref: string): string | null {
  return ref.startsWith(SECRET_REF_PREFIX) ? ref.slice(SECRET_REF_PREFIX.length) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 051 FR-006 — the documented `<source>:<NAME>` handle, implemented (additively over secretNameOf).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The parsed shape of a secret HANDLE as it appears in `ever.yml` (051 FR-006):
 *   - `secret:NAME` → the resolved `SecretsProviderRef` winner (the selected backend);
 *   - `env:NAME`    → `EnvSecretsProvider` (process env), bypassing the selected backend;
 *   - `@name`       → the existing leading-`@` shorthand (UNCHANGED), resolved via the
 *                     default/selected provider exactly as today.
 */
export interface ParsedSecretHandle {
  /** Which resolver the NAME routes to. */
  readonly source: "secret" | "env" | "at-shorthand";
  /** The bare secret NAME after stripping the source prefix. */
  readonly name: string;
}

/** A `<source>:` prefix is a handle ONLY when a non-empty NAME follows (a bare `secret:` is a literal). */
const SECRET_HANDLE_RE = /^(secret|env):(.+)$/;

/**
 * Parse an `ever.yml` value into a {@link ParsedSecretHandle}, or `null` when it is a plain literal
 * (not a reference) (051 FR-006). Pure + deterministic; the legacy `@`-shorthand keeps working
 * unchanged (`@db-url` → `{ source: 'at-shorthand', name: 'db-url' }`), and a bare literal — e.g.
 * `postgres://localhost/dev` — returns `null` so it passes through unresolved.
 */
export function parseSecretHandle(value: string): ParsedSecretHandle | null {
  const at = secretNameOf(value);
  if (at !== null) return at.length > 0 ? { source: "at-shorthand", name: at } : null;
  const m = SECRET_HANDLE_RE.exec(value);
  if (m) return { source: m[1] as "secret" | "env", name: m[2]! };
  return null; // a plain literal — already a value, never resolved (FR-006 edge case).
}

/** The providers a {@link SecretHandleResolver} routes between (051 FR-006). */
export interface SecretHandleResolverInit {
  /**
   * The resolved `SecretsProviderRef` winner (or the creds-free local fallback when no backend is
   * selected) — the target of `secret:NAME` AND the legacy `@name` shorthand.
   */
  readonly selected: SecretsProvider;
  /** The env provider `env:NAME` routes to (defaults to a fresh `EnvSecretsProvider`). */
  readonly env?: SecretsProvider;
}

/**
 * A resolver façade routing each parsed handle to the correct provider (051 FR-006): `secret:` →
 * the winner, `env:` → env, `@` → the default/selected provider; a literal resolves to itself
 * lazily at the call site (never inlined into config — Principle 9). `resolveStatus` surfaces the
 * typed write-only / not-provisioned states so callers stay honest (FR-003).
 */
export interface SecretHandleResolver {
  /** Resolve an `ever.yml` value (handle or literal) to its value, or `undefined` when unresolved. */
  resolve(value: string, scope?: SecretScope): Promise<string | undefined>;
  /** Resolve to a typed {@link SecretResolution} so write-only / absent states are legible. */
  resolveStatus(value: string, scope?: SecretScope): Promise<SecretResolution>;
}

/** Build the ONE boot-time {@link SecretHandleResolver} the CLI threads into `0 env` / `0 secret`. */
export function createSecretHandleResolver(init: SecretHandleResolverInit): SecretHandleResolver {
  const env = init.env ?? new EnvSecretsProvider();
  const providerFor = (source: ParsedSecretHandle["source"]): SecretsProvider =>
    source === "env" ? env : init.selected;

  return {
    async resolveStatus(value, scope): Promise<SecretResolution> {
      const handle = parseSecretHandle(value);
      // A literal is already a value — report it provisioned verbatim (never routed to a backend).
      if (handle === null) return { status: "provisioned", name: value, value };
      const provider = providerFor(handle.source);
      const name = handle.name;
      if (typeof provider.get !== "function") {
        // 051 FR-003: no `get` ⇒ a write-only backend — the distinct state, never "not provisioned".
        if (typeof provider.has === "function" && !(await provider.has(name, scope))) {
          return { status: "not-provisioned", name };
        }
        return { status: "write-only", name };
      }
      try {
        const resolved = await provider.get(name, scope);
        return resolved === undefined
          ? { status: "not-provisioned", name }
          : { status: "provisioned", name, value: resolved };
      } catch (err) {
        if (isWriteOnlyBackendError(err)) return { status: "write-only", name };
        throw err;
      }
    },
    async resolve(value, scope): Promise<string | undefined> {
      const r = await this.resolveStatus(value, scope);
      return r.status === "provisioned" ? r.value : undefined;
    },
  };
}

/**
 * The creds-free LOCAL/dev secrets provider. Resolves a secret NAME from, in precedence order:
 *   1. an explicit in-memory map (tests / a host that pre-resolved values), then
 *   2. `process.env` — both the EXACT name and an UPPER_SNAKE_CASE of it (so `@db-url` finds
 *      `DB_URL`), via the kernel's `EnvSecretsProvider` baseline.
 *
 * This is the offline floor: no network, no vault, no credential. A live remote provider (vault/KMS)
 * is a different `SecretsProvider` the caller wires behind an env gate; this one never reaches out.
 */
export class LocalDevSecretsProvider implements SecretsProvider {
  private readonly env: EnvSecretsProvider;

  constructor(
    /** explicit name→value overrides (highest precedence; e.g. a test or a pre-resolved cache). */
    private readonly values: Readonly<Record<string, string>> = {},
    /** the environment map the env baseline reads (defaults to `process.env`). */
    envSource: Record<string, string | undefined> = process.env,
  ) {
    this.env = new EnvSecretsProvider(envSource);
  }

  /** Resolve a secret value by name, or `undefined` when this local provider has none for it. */
  get(name: string): string | undefined {
    if (Object.prototype.hasOwnProperty.call(this.values, name)) return this.values[name];
    // Try the exact name, then an UPPER_SNAKE_CASE form (`db-url` → `DB_URL`) — the common env shape.
    const exact = this.env.get(name);
    if (exact !== undefined) return exact;
    const upper = name.replace(/[-.\s]+/g, "_").toUpperCase();
    return this.env.get(upper);
  }

  /** Whether this local provider can resolve a value for the name (for pre-run validation). */
  has(name: string): boolean {
    return this.get(name) !== undefined;
  }
}

/**
 * Load a `LocalDevSecretsProvider` seeded from a creds-free local secrets file, if present. The file
 * is `.ever/secrets.local.json` (a flat `{ "db-url": "postgres://…" }` map of secret NAME → value)
 * — the conventional gitignored local-dev store. A missing/unreadable file yields a provider that
 * falls back to `process.env` only (still fully offline). The file holds LOCAL DEV values only; it is
 * never the committed config (ever.yml stays reference-only, Principle 9).
 */
export async function loadLocalDevSecrets(cwd: string): Promise<LocalDevSecretsProvider> {
  const file = path.join(cwd, ".ever", "secrets.local.json");
  let values: Record<string, string> = {};
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string") values[k] = v;
      }
    }
  } catch {
    values = {}; // no local secrets file → env-only provider (offline floor).
  }
  return new LocalDevSecretsProvider(values);
}

/**
 * Resolve a map of ever.yml env REFERENCES (`{ DATABASE_URL: "@db-url" }`) into the VALUES a child
 * process receives. For each entry:
 *   - a `@ref` whose name the provider resolves → the DECRYPTED value (the real injection);
 *   - a `secret:NAME` / `env:NAME` handle (051 FR-006, ADDITIVE) → routed through the handle
 *     resolver — `secret:` to the given (selected) provider, `env:` to process env;
 *   - a reference the provider can NOT resolve (absent OR write-only) → the raw reference string is
 *     kept (a configuration gap, not a crash — the child still sees the by-name reference so the
 *     failure is visible + actionable, and a write-only backend never fabricates a value, FR-003);
 *   - a plain literal → passed through unchanged (already a value).
 *
 * Deterministic + creds-free with the LOCAL provider; the same call resolves through a live provider
 * when the caller wires one (Principle 8).
 */
export async function resolveRefValues(
  refs: Readonly<Record<string, string>>,
  provider: SecretsProvider,
  /**
   * OPTIONAL scope (additive, 051 FR-009) — e.g. `{ environment }` so a per-environment backend
   * (Ever One, R104) resolves the right environment's value. Absent ⇒ the pre-scope by-name call.
   */
  scope?: SecretScope,
): Promise<Record<string, string>> {
  const resolver = createSecretHandleResolver({ selected: provider });
  const out: Record<string, string> = {};
  for (const [key, ref] of Object.entries(refs)) {
    if (parseSecretHandle(ref) === null) {
      out[key] = ref; // a plain literal default, not a secret reference.
      continue;
    }
    const value = await resolver.resolve(ref, scope);
    out[key] = value ?? ref; // decrypted value, or the raw reference when unresolved (visible gap).
  }
  return out;
}
