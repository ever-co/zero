/**
 * Kernel error taxonomy (FR-016, FR-017; contracts/kernel-api.ts §83-94).
 *
 * Every failure the kernel surfaces is a `KernelError` carrying a stable `code`
 * and — where known — the `plugin` it is attributed to and the `phase` it threw
 * in. Backstage-style attribution (§33): one bad plugin degrades only its own
 * capability and never silently clobbers another.
 */

/** Stable, machine-readable failure codes (contracts/kernel-api.ts). */
export type KernelErrorCode =
  | 'TOKEN_REDECLARED' // two plugins bind the same ref in the same scope (FR-016)
  | 'PROVIDER_UNRESOLVED' // a selected token has no providing plugin (FR-008)
  | 'UNDECLARED_RESOURCE' // a plugin touched a resource not in its `needs` (FR-014)
  | 'PLUGIN_PHASE_THROW'; // a plugin threw during a lifecycle phase (FR-017)

export interface KernelErrorAttribution {
  /** The plugin the failure is attributed to (FR-017, §33). */
  plugin?: string;
  /** The lifecycle phase the failure occurred in. */
  phase?: string;
  /** The token/ref/point id involved, when relevant. */
  token?: string;
  /** The underlying error a contained plugin throw wraps (PLUGIN_PHASE_THROW). */
  cause?: unknown;
}

/**
 * The single error type the kernel throws. Concrete class (not just an
 * interface) so callers can `instanceof KernelError` and `err.code` switch.
 */
export class KernelError extends Error implements KernelErrorAttribution {
  readonly code: KernelErrorCode;
  readonly plugin?: string;
  readonly phase?: string;
  readonly token?: string;
  override readonly cause?: unknown;

  constructor(code: KernelErrorCode, message: string, attribution: KernelErrorAttribution = {}) {
    // Forward `cause` to the native Error so platform tooling (Node's util.inspect,
    // structured loggers) can walk the cause chain, while still mirroring it onto
    // the typed `cause` field below for `instanceof KernelError` consumers.
    super(message, attribution.cause !== undefined ? { cause: attribution.cause } : undefined);
    this.name = 'KernelError';
    this.code = code;
    if (attribution.plugin !== undefined) this.plugin = attribution.plugin;
    if (attribution.phase !== undefined) this.phase = attribution.phase;
    if (attribution.token !== undefined) this.token = attribution.token;
    if (attribution.cause !== undefined) this.cause = attribution.cause;
    // Maintain a clean prototype chain for `instanceof` across transpile targets.
    Object.setPrototypeOf(this, KernelError.prototype);
  }

  /**
   * A plain, JSON-serializable view of this error for structured logging. Omits
   * `cause` (which may be a non-serializable Error) in favor of its message.
   */
  toJSON(): {
    name: string;
    code: KernelErrorCode;
    message: string;
    plugin?: string;
    phase?: string;
    token?: string;
    cause?: string;
  } {
    const out: ReturnType<KernelError['toJSON']> = {
      name: this.name,
      code: this.code,
      message: this.message,
    };
    if (this.plugin !== undefined) out.plugin = this.plugin;
    if (this.phase !== undefined) out.phase = this.phase;
    if (this.token !== undefined) out.token = this.token;
    if (this.cause !== undefined) {
      out.cause = this.cause instanceof Error ? this.cause.message : String(this.cause);
    }
    return out;
  }
}

/** Type guard. */
export function isKernelError(value: unknown): value is KernelError {
  return value instanceof KernelError;
}

// --- Convenience constructors for the four codes (consumed by C-phase modules). ---

export function tokenRedeclared(tokenId: string, plugin: string, scope: string): KernelError {
  return new KernelError(
    'TOKEN_REDECLARED',
    `Token "${tokenId}" is already bound in scope "${scope}"; plugin "${plugin}" cannot redeclare it. ` +
      `Providers resolve to exactly one winner — select between them in ever.yml, do not bind twice (§32, §33).`,
    { token: tokenId, plugin },
  );
}

export function providerUnresolved(tokenId: string, selectedAs?: string): KernelError {
  const sel = selectedAs ? ` (selected as "${selectedAs}" in ever.yml)` : '';
  return new KernelError(
    'PROVIDER_UNRESOLVED',
    `No installed plugin provides token "${tokenId}"${sel}. The kernel will not boot half-wired (FR-008).`,
    { token: tokenId },
  );
}

export function undeclaredResource(
  plugin: string,
  kind: 'net' | 'secret' | 'fs',
  resource: string,
): KernelError {
  return new KernelError(
    'UNDECLARED_RESOURCE',
    `Plugin "${plugin}" attempted to access ${kind} resource "${resource}" not declared in its manifest \`needs\` (FR-014). ` +
      `Grants flow strictly from \`needs\`; they never widen.`,
    { plugin },
  );
}

export function pluginPhaseThrow(plugin: string, phase: string, cause: unknown): KernelError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new KernelError(
    'PLUGIN_PHASE_THROW',
    `Plugin "${plugin}" threw during phase "${phase}": ${detail}. ` +
      `Contained and attributed; sibling plugins continue (FR-017, §33).`,
    { plugin, phase, cause },
  );
}
