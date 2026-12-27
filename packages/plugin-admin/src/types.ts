/**
 * @ever-zero/plugin-admin — the working types of the shared plugin-management seam
 * (053-plugin-management; FR-001, FR-013, FR-016, FR-019, FR-022).
 *
 * In-source vendoring of `contracts/installed-plugin.ts` + `contracts/plugin-admin.ts` (spec
 * contracts are vendored, never imported from docs/specs — CLAUDE.md Known Gotchas). Every shape
 * stays STRUCTURALLY compatible with the contracts and with @ever-zero/kernel's
 * `EverManifest`/`Selection`/`ResolvedRuntime` (additive only — widen, never narrow).
 *
 * Grounding: design §72.8, §73/§73.2, §32, §33, §70.4, §75.3; Constitution Principles 1, 8, 9.
 */

import type { EverManifest, FsScope, ResourceNeeds, SecretDescriptor } from '@ever-zero/kernel';

export type { EverManifest, FsScope, ResourceNeeds, SecretDescriptor };

/** The selectability/affordance discriminator (FR-022). */
export type PluginKind = 'provider' | 'extension' | 'library' | 'docs';

/**
 * The canonical, normalized resource-needs read (FR-012, FR-021). A host MUST display/grant from
 * THIS, never from the raw `needs` block — the inconsistent authored shapes (`net`/`network`,
 * `fs`/`filesystem`, string vs `{path,mode}`, `storage`, per-leg blocks) reconcile in ONE place.
 */
export interface CanonicalNeeds {
  /** allowed network hosts, merged from `net` ∪ `network`. Empty ⇒ no network. */
  readonly network: readonly string[];
  /** filesystem scopes, merged from `fs` ∪ `filesystem`, every entry in object form. */
  readonly filesystem: readonly Required<FsScope>[];
  /** secret NAMES only (§33, NFR-002). Empty ⇒ no secrets. */
  readonly secrets: readonly string[];
  /** the non-standard `storage` backend hint, preserved verbatim. */
  readonly storage?: string;
  /** per-LEG extra needs (FR-021), keyed by leg name (e.g. `publish`). Empty ⇒ no extra legs. */
  readonly legs: Readonly<Record<string, CanonicalLegNeeds>>;
  /** the RAW block, preserved alongside for audit/debug (never for display). */
  readonly raw: ResourceNeeds;
}

/** A per-leg slice of canonical needs (the subset a leg adds). */
export interface CanonicalLegNeeds {
  readonly network: readonly string[];
  readonly filesystem: readonly Required<FsScope>[];
  readonly secrets: readonly string[];
}

/** The least-privilege grant a plugin received (= its manifest needs, no more; §33). */
export interface PluginGrant {
  readonly net: readonly string[];
  readonly fs: readonly string[];
  readonly secrets: readonly string[];
}

/**
 * The single descriptor a list/admin surface renders for one discovered plugin (FR-013).
 * Assembled host-agnostically with NO plugin code executed (§73.2, NFR-003); every field derives
 * from the manifest / `Selection` / `ResolvedRuntime` — grounded by construction (Principle 5).
 */
export interface InstalledPlugin {
  /** the package name, e.g. `@ever-zero/git-github`. */
  readonly name: string;
  /** the enriched `ever` manifest, read WITHOUT importing the module (§73.2, FR-002). */
  readonly manifest: EverManifest;
  /** the grouping axis (authored `ever.category` or inferred). (FR-013/FR-016.) */
  readonly category: string;
  /** the selectability/affordance discriminator (authored `ever.kind` or inferred). (FR-022.) */
  readonly kind: PluginKind;
  /** ACTIVE now — derived from `Selection` + the resolved `Registry`, NEVER `plugins:` (FR-003). */
  readonly enabled: boolean;
  /** the selection layers the plugin is active under right now; empty when not enabled (FR-004). */
  readonly selectedForLayers: readonly string[];
  /** the `ever.yml` key that activates this plugin; absent for `library`/`docs` (FR-004). */
  readonly selectionKey?: string;
  /** provider-token id strings (manifest-first; resolution-enriched — see `staticOnly`). */
  readonly provides: readonly string[];
  /** extension-point id strings (manifest-first; resolution-enriched). */
  readonly contributes: readonly string[];
  /** the canonical, normalized needs (FR-012). Display/grant from THIS, never the raw block. */
  readonly needs: CanonicalNeeds;
  /** the least-privilege grant (present only when a `ResolvedRuntime` was supplied; NFR-003). */
  readonly grant?: PluginGrant;
  /** the plugin's options-schema path (relative to its package dir), when it ships one. */
  readonly configSchema?: string;
  /** a typed degraded reason (from `ResolvedRuntime.degraded`); absent ⇒ healthy (FR-017). */
  readonly degraded?: string;
  /** the secret descriptors (authored or derived); a form binds to these NAMES (FR-019). */
  readonly secretDescriptors: readonly SecretDescriptor[];
  /**
   * `true` when built from the manifest ALONE (no `ResolvedRuntime`), so code-declared
   * capabilities may be under-reported. A `staticOnly` descriptor MUST NOT drive enable/disable
   * EXCLUSION (FR-030) — the toggle path boots once first.
   */
  readonly staticOnly: boolean;
  /** `true` when the configured options had no `configSchema` to validate against (FR-016). */
  readonly unvalidated?: boolean;
}

// ---------------------------------------------------------------------------
// Structural views of the kernel shapes the enumerator consumes (vendorable).
// ---------------------------------------------------------------------------

/** The normalized, queryable selection surface (structurally @ever-zero/kernel's `Selection`). */
export interface SelectionView {
  selectedFor(layer: string): string | undefined;
  selectedProviders(): ReadonlyArray<readonly [layer: string, tokenId: string]>;
  isExtensionEnabledForPlugin(pluginName: string): boolean;
  hasExtensionSelection(): boolean;
  secretNames(): readonly string[];
}

/** The minimal registry introspection the enumerator reads (structurally kernel `Registry`). */
export interface RegistryView {
  boundIds(): readonly string[];
}

/**
 * The boot result the enumerator OPTIONALLY enriches from — structurally compatible with BOTH the
 * contract's `ResolvedRuntimeView` (maps) and @ever-zero/kernel's real `ResolvedRuntime` (`grants` a
 * `ReadonlyMap<string, ResourceGrant>`, `degraded` a `readonly string[]`), so a host can pass the
 * kernel's boot result STRAIGHT IN (FR-030 boot-once). All members optional/loose by design.
 */
export interface ResolvedRuntimeView {
  readonly registry?: RegistryView;
  readonly grants?: ReadonlyMap<
    string,
    { net: readonly string[]; fs: readonly string[]; secrets: ReadonlyArray<string | { name: string }> }
  >;
  readonly degraded?: readonly string[] | ReadonlyMap<string, string>;
}

/** A discovered plugin before any code runs (structurally @ever-zero/kernel's `DiscoveredPlugin`). */
export interface DiscoveredPluginView {
  readonly name: string;
  readonly manifest: EverManifest;
  /** absolute package dir — the base a relative `configSchema` resolves against. */
  readonly dir?: string;
}

// ---------------------------------------------------------------------------
// The admin write surface (contracts/plugin-admin.ts, vendored).
// ---------------------------------------------------------------------------

/** What an `enable` call may specify when a layer choice is ambiguous. */
export interface EnableSelection {
  /** the `ever.yml` selection layer to activate under, e.g. `"deploy"`. */
  readonly layer?: string;
}

/**
 * What must restart for a change to take effect (§75.3, FR-020, NFR-004). `reboot` is ALWAYS
 * true; `rebake` additionally when a render-affecting layer changed. Triggering it is the HOST's
 * job — there is NO hot-toggle.
 */
export interface RestartRequirement {
  readonly reboot: true;
  readonly rebake: boolean;
  readonly reason: string;
}

/** The outcome of a write op — a reviewable `ever.yml` data diff + the restart it requires. */
export interface AdminWriteResult {
  readonly plugin: string;
  /** the serialized ever.yml after the edit (a reviewable data diff, §70.4). */
  readonly everYml: string;
  /** the human-readable diff summary of the selection/options change. */
  readonly changed: string;
  /** what must restart for the change to take effect — NEVER a live toggle (FR-020, NFR-004). */
  readonly restart: RestartRequirement;
  /** when a provider single-select replaced a prior winner, the displaced plugin/token. */
  readonly replacedWinner?: string;
}

/** Why an admin write op was refused (typed; mirrors the contract's `ConfigureError`). */
export type PluginAdminErrorReason =
  | 'invalid-options'
  | 'unknown-plugin'
  | 'not-selectable'
  | 'secret-value-rejected';

/** One Standard-Schema-style validation issue. */
export interface PluginAdminIssue {
  readonly path?: ReadonlyArray<string | number>;
  readonly message: string;
}

/**
 * The typed admin-op rejection (FR-008, FR-022, NFR-002). Structurally satisfies the contract's
 * `ConfigureError` (`plugin`/`reason`/`message`/`issues?`) while remaining a real `Error`.
 */
export class PluginAdminError extends Error {
  readonly plugin: string;
  readonly reason: PluginAdminErrorReason;
  readonly issues?: readonly PluginAdminIssue[];
  constructor(
    reason: PluginAdminErrorReason,
    plugin: string,
    message: string,
    issues?: readonly PluginAdminIssue[],
  ) {
    super(message);
    this.name = 'PluginAdminError';
    this.reason = reason;
    this.plugin = plugin;
    if (issues !== undefined) this.issues = issues;
  }
}

/** Type guard for the typed admin rejection. */
export function isPluginAdminError(err: unknown): err is PluginAdminError {
  return err instanceof Error && err.name === 'PluginAdminError';
}

/**
 * The read + write admin surface over a project's plugins (FR-005..FR-009, FR-014, FR-023).
 * Resolved behind `PluginAdminProviderRef`; the local-filesystem impl (default) and the hosted
 * impl are interchangeable without touching callers (Principle 8, NFR-005). Write ops are a THIN
 * orchestration over the pure ever-yml helpers — no second YAML writer (FR-015, NFR-006).
 */
export interface PluginAdminProvider {
  /** List the project's plugins as descriptors. READ-only; executes no plugin code (§73.2). */
  list(): Promise<InstalledPlugin[]>;
  /** Enable a plugin (provider ⇒ single-select layer write; extension ⇒ accumulate token). */
  enable(name: string, selection?: EnableSelection): Promise<AdminWriteResult>;
  /** Disable a plugin (deactivate ≠ uninstall, FR-014 — the package stays in node_modules). */
  disable(name: string): Promise<AdminWriteResult>;
  /** Configure a plugin (validated against `configSchema` BEFORE writing, FR-007/FR-008). */
  configure(name: string, options: Record<string, unknown>): Promise<AdminWriteResult>;
}
