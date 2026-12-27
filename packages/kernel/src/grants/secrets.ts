/**
 * Secrets-by-name boundary (FR-015, NFR-003; §33, §73.2, D7) — WIDENED ADDITIVELY by
 * 051-secrets-providers (FR-003, FR-004, FR-008, FR-009, FR-012).
 *
 * Secrets are referenced BY NAME (e.g. `GITHUB_TOKEN`) and resolved LAZILY
 * through an injected secrets provider — never read from `ever.yml` and never
 * stored in the selection surface. The secrets-provider IMPLEMENTATION is an
 * out-of-scope integration point; the kernel only owns the boundary.
 *
 * 051 widening (all ADDITIVE — every pre-051 `get`/`has`-only impl stays valid UNCHANGED, FR-012):
 *   - `get` is now OPTIONAL so a WRITE-ONLY backend (one that seals values one-way and cannot read
 *     them back) is expressible (FR-003, NFR-001);
 *   - `get`/`has` accept an optional {@link SecretScope}; omitting it resolves exactly as pre-051;
 *   - optional scope-aware management members `list`/`set`/`delete` (FR-004);
 *   - {@link SecretMeta} (names + non-secret metadata, NEVER a value) + {@link SecretDescriptor}
 *     (the declarative form metadata a UI/SaaS renders, FR-008);
 *   - the additive fourth `write-only` {@link SecretResolution} state + the typed
 *     {@link WriteOnlyBackendError} (FR-003 — shipped provisional default: BOTH, routed to Governance).
 */

/** A by-name handle to a secret. The value is resolved lazily, never inlined. */
export interface SecretRef {
  name: string;
}

/**
 * The three built-in Ever Zero environments (§62) plus any custom named environment a project declares —
 * kept wide (`| string`) so a backend whose environment vocabulary differs maps without a contract
 * change (051 FR-009).
 */
export type SecretEnvironment = 'production' | 'preview' | 'development' | (string & {});

/**
 * Optional addressing for a secret (051 FR-009). BOTH members are OPTIONAL: omitting `scope`
 * entirely MUST resolve exactly as the pre-051 by-name call. A backend that does not support
 * scoping MUST ignore unknown scope members, never error (graceful narrowing).
 * [NEEDS CLARIFICATION — 051 FR-009 default scope: shipped provisional default is per-project, with
 *  the active `0 env` environment layered when a target is in play; routed to Governance.]
 */
export interface SecretScope {
  readonly project?: string;
  readonly environment?: SecretEnvironment;
}

/**
 * Metadata about ONE secret as the backend knows it — the result element of
 * {@link SecretsProvider.list} (051 FR-004/FR-008). Carries the NAME + non-secret metadata ONLY;
 * it MUST NOT carry the secret VALUE (invariant I4 — secrets by name, Principle 9).
 */
export interface SecretMeta {
  /** The secret NAME (the by-name handle — e.g. `DATABASE_URL`). */
  readonly name: string;
  /** When this secret was last written, if the backend reports it (ISO-8601). */
  readonly updatedAt?: string;
  /** The scope this meta was listed under, when scope-addressed. */
  readonly scope?: SecretScope;
}

/**
 * A DECLARATIVE descriptor of a secret a plugin REQUIRES, rich enough for a UI/SaaS form (label,
 * required, group, help) — 051 FR-008 (census GAP #5). It describes a secret's SHAPE, never its
 * value (Principle 9). Feature 053 (the secrets dashboard) is the primary consumer.
 */
export interface SecretDescriptor {
  /** The by-name handle (matches a manifest `needs.secrets` entry). */
  readonly name: string;
  /** Human label for a form field (e.g. "GitHub token"). */
  readonly label?: string;
  /** Whether the capability fails closed without it. Defaults to `true` when omitted. */
  readonly required?: boolean;
  /** A grouping key so related secrets render together (e.g. "AWS", "publish"). */
  readonly group?: string;
  /** Help text / a link describing how to obtain the value. NEVER an example secret value. */
  readonly help?: string;
  /** When `true`, the secret is needed only on an opt-in leg (e.g. a publish leg). */
  readonly optional?: boolean;
}

/**
 * The pluggable backend that turns a secret NAME into a value AND (051, additively) manages
 * secrets. Implemented by a host integration (env, vault, KMS, a `provider-secrets-*` plugin) —
 * NOT by the kernel.
 *
 * CRITICAL capability asymmetry (051 FR-003, NFR-001): `get` is OPTIONAL. A backend that physically
 * cannot read a value back (write-only sealed stores) MAY omit `get` or throw a typed
 * {@link WriteOnlyBackendError}; callers MUST treat that as "write-only", never "not provisioned".
 */
export interface SecretsProvider {
  /**
   * Resolve a secret value by name, or `undefined` if not present. OPTIONAL since 051 (FR-003) so
   * a write-only backend is expressible. A call with no `scope` behaves exactly as pre-051.
   */
  get?(name: string, scope?: SecretScope): Promise<string | undefined> | string | undefined;
  /** Whether a secret is present (for pre-install `needs` validation, §73.2). */
  has?(name: string, scope?: SecretScope): Promise<boolean> | boolean;
  /**
   * List secret NAMES + metadata for a scope — names + non-secret metadata ONLY, never values (so
   * a write-only backend can still be enumerated). OPTIONAL (051 FR-004, invariant I8).
   */
  list?(scope?: SecretScope): Promise<readonly SecretMeta[]>;
  /**
   * Write (create or update) a secret value by name. OPTIONAL — management-capable backends only.
   * The VALUE is transient and MUST NOT be logged or persisted beyond the backend write (FR-004).
   */
  set?(name: string, value: string, scope?: SecretScope): Promise<void>;
  /** Delete a secret by name. OPTIONAL — management-capable backends only (051 FR-004). */
  delete?(name: string, scope?: SecretScope): Promise<void>;
}

/**
 * Thrown by a write-only backend's `get` to signal — distinctly from a merely-absent value — that the value
 * cannot be read back from this backend (051 FR-003, NFR-001). `reason` is fixed so callers
 * branch on it rather than on message text.
 */
export class WriteOnlyBackendError extends Error {
  readonly reason = 'write-only-backend' as const;
  constructor(readonly secretName: string, message?: string) {
    super(
      message ??
        `secret "${secretName}" is managed by a write-only backend — the value cannot be read back (set it there; it is not readable here)`,
    );
    this.name = 'WriteOnlyBackendError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Type guard for the typed write-only signal (051 FR-003). */
export function isWriteOnlyBackendError(err: unknown): err is WriteOnlyBackendError {
  return (
    err instanceof WriteOnlyBackendError ||
    (err instanceof Error && (err as { reason?: unknown }).reason === 'write-only-backend')
  );
}

/**
 * The outcome of resolving a secret by name, as a discriminated union so callers
 * can tell the three states apart instead of overloading a bare `undefined`:
 *
 *  - `provisioned`   — the name is granted AND the provider has a value.
 *  - `not-provisioned` — the name is granted but the provider has no value yet
 *    (e.g. an env var the operator hasn't set). A configuration gap, not a bug.
 *  - `denied`        — the name is NOT in the plugin's grant (least privilege,
 *    FR-014). The provider is never consulted.
 *
 * `undefined`-returning APIs (`resolve()`) cannot separate "absent value" from
 * "not allowed"; this signal can, so a host can surface an actionable message
 * ("set GITHUB_TOKEN") for a not-provisioned secret while treating a denied one
 * as a manifest error.
 *
 * 051 ADDITIVE fourth state `write-only` (FR-003, NFR-001): the name is granted and the backend
 * holds/accepts the secret, but this backend cannot return the value (a write-only sealed store).
 * Distinct from `not-provisioned` so a host shows "set in the backend; not readable here", never
 * "missing". The pre-051 three states are untouched — every existing consumer keeps compiling.
 */
export type SecretResolution =
  | { readonly status: 'provisioned'; readonly name: string; readonly value: string }
  | { readonly status: 'not-provisioned'; readonly name: string }
  | { readonly status: 'denied'; readonly name: string }
  | { readonly status: 'write-only'; readonly name: string };

/** Type guard: the secret resolved to an actual value. */
export function isProvisioned(
  r: SecretResolution,
): r is Extract<SecretResolution, { status: 'provisioned' }> {
  return r.status === 'provisioned';
}

/** A live, resolvable handle scoped to one secret name. */
export interface SecretHandle {
  readonly name: string;
  /**
   * Resolve to the value, or `undefined` when denied OR not provisioned. Kept
   * for the common "I just want the value" path and for backward compatibility;
   * use {@link resolveStatus} when the caller must distinguish the two
   * `undefined` cases.
   */
  resolve(): Promise<string | undefined>;
  /**
   * Resolve to a typed {@link SecretResolution} so callers can distinguish a
   * granted-but-absent secret (`not-provisioned`) from an undeclared one
   * (`denied`) and from a present value (`provisioned`).
   */
  resolveStatus(): Promise<SecretResolution>;
}

/**
 * The default secrets provider: reads from `process.env`. A safe baseline so the
 * kernel works out of the box; hosts inject a stronger provider for production.
 */
export class EnvSecretsProvider implements SecretsProvider {
  constructor(private readonly env: Record<string, string | undefined> = process.env) {}
  get(name: string): string | undefined {
    return this.env[name];
  }
  has(name: string): boolean {
    return this.env[name] !== undefined;
  }
}

/**
 * The secrets boundary for ONE plugin. Only secret names in the plugin's grant
 * resolve; an undeclared name returns `undefined` (least privilege, FR-014).
 */
export class ScopedSecrets {
  private readonly allowed: ReadonlySet<string>;

  constructor(
    private readonly provider: SecretsProvider,
    grantedNames: readonly string[],
  ) {
    this.allowed = new Set(grantedNames);
  }

  /** A by-name handle. Resolution is lazy; the value never touches config. */
  handle(name: string): SecretHandle {
    const allowed = this.allowed.has(name);
    const provider = this.provider;
    return {
      name,
      async resolveStatus(): Promise<SecretResolution> {
        if (!allowed) return { status: 'denied', name }; // undeclared — denied (FR-014)
        // 051 FR-003 (NFR-001): a backend with NO `get` is WRITE-ONLY — the name is granted and the
        // backend may well hold the secret (when `has` says so), but the value cannot be read back.
        // Surface the distinct `write-only` state, never a `not-provisioned` masquerade. When the
        // backend exposes `has` and answers false, the honest state is `not-provisioned`.
        if (typeof provider.get !== 'function') {
          if (typeof provider.has === 'function' && !(await provider.has(name))) {
            return { status: 'not-provisioned', name };
          }
          return { status: 'write-only', name };
        }
        let value: string | undefined;
        try {
          value = await provider.get(name);
        } catch (err) {
          // A `get` that throws the typed write-only signal maps to the same distinct state.
          if (isWriteOnlyBackendError(err)) return { status: 'write-only', name };
          throw err;
        }
        return value === undefined
          ? { status: 'not-provisioned', name } // granted but no value supplied
          : { status: 'provisioned', name, value };
      },
      async resolve(): Promise<string | undefined> {
        const r = await this.resolveStatus();
        return r.status === 'provisioned' ? r.value : undefined;
      },
    };
  }

  /** Whether a secret name is granted to this plugin. */
  grants(name: string): boolean {
    return this.allowed.has(name);
  }

  /** All secret names granted to this plugin (diagnostics; names only, FR-015). */
  names(): readonly string[] {
    return [...this.allowed];
  }
}

/** Make a plain `SecretRef` from a name. */
export function secretRef(name: string): SecretRef {
  return { name };
}
