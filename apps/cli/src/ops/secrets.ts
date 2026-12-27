/**
 * ops/secrets — the `SecretsOps` impl the `0 secret` verb delegates to (051-secrets-providers,
 * FR-004, FR-007; Principle 9).
 *
 * The MANAGEMENT face of the resolved `SecretsProviderRef` backend — additive to `0 env`
 * (`ops/environments.ts`), which manages by-name REFERENCES in ever.yml; THIS surface manages
 * VALUES in the selected backend (the creds-free `ever` sealed store, a write-only sealed vault,
 * a full-CRUD vault). Capability asymmetry is surfaced HONESTLY (FR-003, NFR-001):
 *
 *   - `get` on a backend with no `get` (write-only) → the `write-only` `SecretResolution`, never
 *     a fabricated value and never a `not-provisioned` masquerade;
 *   - `ls`/`set`/`rm` on a backend lacking the member → a typed
 *     {@link SecretsCapabilityUnsupportedError} naming the missing capability (a clear limitation
 *     report, not a crash and not a silent no-op).
 *
 * `ls` returns `SecretMeta` (names + non-secret metadata) ONLY — no value ever crosses this
 * surface except an explicit `get` against a read-capable backend (NFR-002, invariant I7).
 */

import { isWriteOnlyBackendError, type SecretsProvider } from "@ever-zero/kernel";
import type { SecretMeta, SecretResolution, SecretScope, SecretsOps } from "./contracts.js";

/** The management capabilities a backend may lack (the honest-limitation vocabulary). */
export type SecretsCapability = "list" | "set" | "delete" | "get";

/** Typed "the selected backend cannot do this" error (051 FR-007 — a limitation, not a crash). */
export class SecretsCapabilityUnsupportedError extends Error {
  readonly reason = "capability-unsupported" as const;
  constructor(
    readonly capability: SecretsCapability,
    detail?: string,
  ) {
    super(
      detail ??
        `the selected secrets backend does not support \`${capability}\` — pick a ${capability}-capable backend (\`secrets.provider: ever\` is the full-CRUD OSS default) or manage this secret where the backend lives`,
    );
    this.name = "SecretsCapabilityUnsupportedError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Build the {@link SecretsOps} facade over the ONE resolved backend (051 FR-007). The provider is
 * the boot-resolved `SecretsProviderRef` winner (or the host-injected/env fallback) — resolution
 * happened ONCE at boot; this facade never re-resolves (NFR-007).
 */
export class EverSecretsOps implements SecretsOps {
  constructor(private readonly provider: SecretsProvider) {}

  /** Names + non-secret metadata only — never values (NFR-002). */
  async ls(scope?: SecretScope): Promise<readonly SecretMeta[]> {
    if (typeof this.provider.list !== "function") {
      throw new SecretsCapabilityUnsupportedError("list");
    }
    return this.provider.list(scope);
  }

  /** Write a value into the selected backend. The value is transient — never logged (NFR-002). */
  async set(name: string, value: string, scope?: SecretScope): Promise<void> {
    if (typeof this.provider.set !== "function") {
      throw new SecretsCapabilityUnsupportedError("set");
    }
    await this.provider.set(name, value, scope);
  }

  async rm(name: string, scope?: SecretScope): Promise<void> {
    if (typeof this.provider.delete !== "function") {
      throw new SecretsCapabilityUnsupportedError("delete");
    }
    await this.provider.delete(name, scope);
  }

  /**
   * Read a value by name. A write-only backend (no `get`, or a `get` throwing the typed
   * write-only signal) yields the distinct `write-only` resolution — never a fake value and never
   * `not-provisioned` when the backend simply cannot read back (FR-003, NFR-001).
   */
  async get(name: string, scope?: SecretScope): Promise<SecretResolution> {
    if (typeof this.provider.get !== "function") {
      if (typeof this.provider.has === "function" && !(await this.provider.has(name, scope))) {
        return { status: "not-provisioned", name };
      }
      return { status: "write-only", name };
    }
    try {
      const value = await this.provider.get(name, scope);
      return value === undefined
        ? { status: "not-provisioned", name }
        : { status: "provisioned", name, value };
    } catch (err) {
      if (isWriteOnlyBackendError(err)) return { status: "write-only", name };
      throw err;
    }
  }
}
