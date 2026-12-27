/**
 * Contract: PluginAdmin — the shared enumerator + read/write admin surface
 * Feature: 053-plugin-management
 *
 * The host-agnostic seam that makes the dozens of framework plugins VISIBLE, ACTIVATABLE, and
 * CONFIGURABLE per project. ONE implementation backs both the single-project dashboard ("Plugins /
 * Integrations" page) and, later, the SaaS console (033) — mirroring the config/materialize "no second
 * drifting validator" discipline. It closes the two central gaps the census found: there is NO
 * "list installed/available plugins" API and NO programmatic write/admin API (all activation is
 * `ever.yml` file edits today).
 *
 * Three things live here:
 *   1. `describeProjectPlugins(root, selection, resolved?)` — the shared, no-exec enumerator that
 *      assembles `InstalledPlugin[]` from `discoverPlugins()` + `Selection` + `ResolvedRuntime`.
 *   2. `PluginAdminProvider` (behind `PluginAdminProviderRef`) — `list` + the WRITE counterpart
 *      (`enable`/`disable`/`configure`) over the existing pure `ever-yml.ts` helpers.
 *   3. The GENERIC options bridge (`plugins.<name>.options` → `pluginOptions[<name>]`, validated
 *      against `configSchema` BEFORE load) + the kernel `SELECTION_LAYERS` registry seam.
 *
 * Grounding: design §72.8 (dashboard lists removable plugins), §73/§73.2 (manifest read-before-execute),
 * §32 (provider-wins-one vs contribution-accumulates), §70.4 (ever.yml is a reviewable data diff),
 * §75.3 (resolution decided ONCE at boot — no hot-toggle). Constitution Principles 1 (data, never code),
 * 8 (swappable behind a ref), 9 (runtime install, least privilege, secrets by name). Spec FR-001,
 * FR-005..FR-009, FR-014..FR-018, FR-020, FR-023..FR-030; NFR-001, NFR-004, NFR-005, NFR-006.
 *
 * Cross-cutting framework-feature-page rules (049–053): the `/plugins` page is contributed via the 048
 * `UiSurfacePoint` from this feature's plugin `register(reg)`, folded into the `DashboardPageRegistry`
 * AFTER the built-ins with `nav: { group, label }` (FR-027); its default `PluginAdminProviderRef` impl is
 * CREDS-FREE and the page reaches it through the 048 `PageContext` seam (`ctx.resolve`), rendering the
 * 048 `table.emptyText` honest empty state for a fresh project (FR-026/FR-028/FR-029).
 *
 * SELF-CONTAINED / VENDORABLE: imports nothing from docs/specs; the `InstalledPlugin` types it uses are
 * re-stated by reference to the sibling `./installed-plugin.ts` shapes (vendored together). The concrete
 * `Selection`/`ResolvedRuntime`/`DiscoveredPlugin`/`defineToken` live in @ever-zero/kernel + @ever-zero/plugin;
 * the structural shapes below MUST stay compatible (additive only — widen, never narrow).
 */

import type {
  InstalledPlugin,
  EnrichedEverManifest,
  PluginKind,
} from './installed-plugin.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// 0. Structural shapes this contract builds on (kept compatible with the
//    real @ever-zero/kernel types — re-declared so the contract is vendorable).
// ---------------------------------------------------------------------------

/**
 * The normalized, queryable selection surface of `ever.yml` (structurally @ever-zero/kernel's `Selection`).
 * Only the read methods the enumerator needs are required here.
 */
export interface SelectionView {
  /** the selected token id for a layer, e.g. `selectedFor('git') === 'github'`. */
  selectedFor(layer: string): string | undefined;
  /** all (layer, selectedTokenId) pairs the operator chose. */
  selectedProviders(): ReadonlyArray<readonly [layer: string, tokenId: string]>;
  /** whether the named plugin's contributions are switched on (the `extensions:` gate). */
  isExtensionEnabledForPlugin(pluginName: string): boolean;
  /** whether the operator narrowed the `extensions:` surface at all (false ⇒ all enabled). */
  hasExtensionSelection(): boolean;
  /** all secret NAMES referenced in selection (names only, §33). */
  secretNames(): readonly string[];
}

/**
 * The boot result the enumerator OPTIONALLY enriches from (structurally @ever-zero/kernel's
 * `ResolvedRuntime`). Only the introspection the enumerator reads is required here. Supplying it
 * enriches `provides`/`contributes` (code-declared capabilities), `grant`, and `degraded`; omitting it
 * yields `staticOnly` descriptors (still a valid no-exec census).
 */
export interface ResolvedRuntimeView {
  /** the resolved capability registry — introspected, never re-resolved (§75.3). */
  readonly registry: RegistryView;
  /** per-plugin least-privilege grants (name → {net,fs,secrets}). */
  readonly grants: ReadonlyMap<string, { net: readonly string[]; fs: readonly string[]; secrets: readonly string[] }>;
  /** plugins that were contained/degraded at boot (name → reason). */
  readonly degraded: ReadonlyMap<string, string>;
}

/** The minimal registry introspection the enumerator uses (structurally @ever-zero/kernel's `Registry`). */
export interface RegistryView {
  /** provider-ref ids that actually bound a winner. */
  boundIds(): readonly string[];
  /** extension-point ids that have ≥1 contribution. */
  pointIds(): readonly string[];
  /** whether a point has any contributions. */
  hasContributions(pointId: string): boolean;
}

/** A discovered plugin before any code runs (structurally @ever-zero/kernel's `DiscoveredPlugin`). */
export interface DiscoveredPluginView {
  readonly name: string;
  readonly manifest: EnrichedEverManifest;
  /** absolute package dir — the base a relative `configSchema` resolves against. */
  readonly dir?: string;
}

// ---------------------------------------------------------------------------
// 1. The shared, host-agnostic enumerator (FR-001, FR-025).
// ---------------------------------------------------------------------------

/** Options for {@link describeProjectPlugins}. */
export interface DescribeOptions {
  /** project root containing `node_modules` (passed straight to `discoverPlugins({ root })`). */
  readonly root: string;
  /** the normalized selection surface (from the host's ever.yml parse). */
  readonly selection: SelectionView;
  /**
   * the boot result, when available — enriches code-declared provides/contributes, grant, degraded.
   * When omitted, descriptors are `staticOnly` (a pure no-exec manifest census). (FR-002.)
   */
  readonly resolved?: ResolvedRuntimeView;
  /**
   * inject the discovered set (tests / a host that already discovered). When omitted, the impl calls
   * `discoverPlugins({ root })` itself. The enumerator MUST NEVER call a plugin's `load()` (§73.2).
   */
  readonly discovered?: readonly DiscoveredPluginView[];
}

/**
 * THE shared enumerator. Returns one {@link InstalledPlugin} per discovered plugin, assembled
 * host-agnostically with NO plugin code executed (§73.2, NFR-003). Both the CLI and the platform
 * (033) MUST call THIS — there MUST NOT be a second copy (FR-025, NFR-006).
 *
 * MUST: read manifests via discovery (no import); derive `enabled` from `selection` + `resolved.registry`
 * (never the `plugins:` array, FR-003); normalize needs; derive secret descriptors; resolve each
 * `selectionKey` from `ever.selectionKey` then {@link SELECTION_LAYERS} (never a mirror id, GAP 8);
 * flag `library`/`docs` kinds excluded from selectability (FR-022) — GUARDED so a code-only-declaring
 * plugin (`ever: null`, empty `provides`/`contributes`) is NOT mis-inferred non-selectable (FR-030).
 *
 * Selectability vs the no-exec census: with NO `resolved`, descriptors are `staticOnly` (the
 * unbooted/untrusted census) and MUST NOT drive enable/disable EXCLUSION; the surface that TOGGLES
 * plugins (local CLI/UI) supplies a `ResolvedRuntime` (boots once) so code-declared capabilities are
 * resolution-enriched BEFORE the selectable list is computed (FR-030).
 */
export declare function describeProjectPlugins(options: DescribeOptions): Promise<InstalledPlugin[]>;

// ---------------------------------------------------------------------------
// 2. The selection-layer registry seam (closes census GAP 5 / GAP 8).
// ---------------------------------------------------------------------------

/**
 * One selection LAYER — an `ever.yml` key that activates plugins, its activation kind, and (optionally)
 * its value domain. The kernel owns the authoritative {@link SELECTION_LAYERS} (it knows which keys are
 * selection layers); a host reads it to resolve a plugin's `selectionKey` and to render the right
 * affordance. The layer `key` is the `ever.yml` key (e.g. `"deploy"`), which is INDEPENDENT of the
 * provider-ref token id (census GAP 8).
 */
export interface SelectionLayer {
  /** the `ever.yml` key, e.g. `"git"`, `"deploy"`, `"runtime"`, `"materialize"`, `"channel"`, `"extensions"`. */
  readonly key: string;
  /** `provider` ⇒ one wins (single-select); `extension` ⇒ accumulates (checkbox). Drives the affordance. */
  readonly kind: 'provider' | 'extension';
  /** the resolved provider-ref id (for provider layers), e.g. `ever.deploy` — for matching, NOT for the key. */
  readonly refId?: string;
  /** a human label for the layer (e.g. "Deploy target"). */
  readonly label?: string;
}

/**
 * The authoritative registry of selection layers, exported by @ever-zero/kernel (NEW — closes GAP 5). A host
 * MUST resolve a plugin's `selectionKey` from `ever.selectionKey` first, then by matching the plugin
 * against this registry — and MUST NEVER derive a key from a `@ever-zero/plugin` cosmetic-mirror `*Ref` id
 * (the five runtime/layout/governance/materialize/channel mirrors are NOT the resolved tokens, GAP 8).
 * (FR-004, FR-018.)
 */
export declare const SELECTION_LAYERS: readonly SelectionLayer[];

/**
 * Resolve which selection layer key activates a plugin: its `ever.selectionKey` when authored, else the
 * `SelectionLayer.key` whose ref/discriminators match the plugin. PURE. Returns `undefined` for a
 * `library`/`docs` plugin (not selectable). (FR-004.)
 * [NEEDS CLARIFICATION — FR-004: field-first vs registry-first precedence. Shipped default: field then
 *  registry. Routed to Governance.]
 */
export declare function selectionKeyFor(
  manifest: EnrichedEverManifest,
  layers?: readonly SelectionLayer[],
): string | undefined;

// ---------------------------------------------------------------------------
// 3. The admin provider — read + WRITE (FR-005..FR-009, FR-014, FR-023).
// ---------------------------------------------------------------------------

/**
 * What an `enable` call may specify when a layer choice is ambiguous. For a provider plugin that serves
 * exactly one layer this is unnecessary; for a plugin that could activate under more than one layer the
 * caller names the layer.
 */
export interface EnableSelection {
  /** the `ever.yml` selection layer to activate under, e.g. `"deploy"`. */
  readonly layer?: string;
}

/**
 * The outcome of a write op. Because resolution is decided ONCE at boot (§75.3), no change takes effect
 * live — the op reports what restart is required so a host can surface it honestly (FR-020, NFR-004).
 */
export interface AdminWriteResult {
  /** the plugin acted on. */
  readonly plugin: string;
  /** the serialized ever.yml after the edit (a reviewable data diff, §70.4). */
  readonly everYml: string;
  /** the human-readable diff summary of the selection/options change. */
  readonly changed: string;
  /** what must restart for the change to take effect — NEVER a live toggle (FR-020, NFR-004). */
  readonly restart: RestartRequirement;
  /** when the layer was provider-single-select and a prior winner was replaced, the displaced plugin. */
  readonly replacedWinner?: string;
}

/**
 * What must restart for a change to take effect. `reboot` is ALWAYS required (resolution is decided once
 * at boot, §75.3); `rebake` is additionally required when the change affects rendered output (a render
 * engine / kit / runtime change). Triggering it is the HOST's job — the dashboard surfaces a
 * pending-restart state; the CLI re-boots on the next command.
 * [NEEDS CLARIFICATION — FR-020: trigger ownership. Shipped default below. Routed to Governance.]
 */
export interface RestartRequirement {
  /** ALWAYS true — the kernel must re-boot to re-resolve selection (§75.3). */
  readonly reboot: true;
  /** additionally re-bake rendered output when a render-affecting layer changed. */
  readonly rebake: boolean;
  /** a short reason a host shows next to the pending-restart affordance. */
  readonly reason: string;
}

/**
 * The read + write admin surface over a project's plugins. Resolved behind {@link PluginAdminProviderRef}
 * so the local-filesystem impl (default) and the hosted impl (033) are interchangeable without touching
 * callers (Principle 8, FR-023, NFR-005). The WRITE ops are a THIN orchestration over the existing pure
 * `ever-yml.ts` helpers (`withPlugin`/`withoutPlugin`/`setDeep`/`withSecretRef`) — NO second YAML writer
 * or validator (FR-015, NFR-006).
 */
export interface PluginAdminProvider {
  /**
   * List the project's plugins as descriptors (delegates to {@link describeProjectPlugins}). READ-only;
   * executes no plugin code (§73.2). (FR-001.)
   */
  list(): Promise<InstalledPlugin[]>;

  /**
   * ENABLE a plugin by writing its activation to `ever.yml` as a reviewable data diff (§70.4):
   *   - a PROVIDER plugin ⇒ set its selection layer key to this plugin's discriminator (`setDeep(doc,
   *     layer, name)`), so exactly ONE provider wins per ref — REPLACING any prior winner for that
   *     layer (§32; reported via {@link AdminWriteResult.replacedWinner}). (FR-005.)
   *   - an EXTENSION plugin ⇒ add its discriminating token to `extensions:` so its contributions
   *     register, leaving other enabled extensions intact (accumulate, §32). (FR-006.)
   * MUST refuse to "enable" a `library`/`docs` plugin (not selectable, FR-022). Does NOT install the
   * package — deactivate/activate ≠ uninstall/install (`0 add`/`0 remove` own that; FR-014).
   */
  enable(name: string, selection?: EnableSelection): Promise<AdminWriteResult>;

  /**
   * DISABLE a plugin: clear its provider layer winner, or remove its `extensions:` token — a reviewable
   * `ever.yml` diff. MUST NOT remove the package from `node_modules` (deactivate ≠ uninstall, FR-014).
   */
  disable(name: string): Promise<AdminWriteResult>;

  /**
   * CONFIGURE a plugin: validate `options` against its `manifest.configSchema` (via the kernel's
   * `loadConfigSchema`/`validateOptions`) BEFORE writing, then write to the GENERIC
   * `plugins.<name>.options` block (`setDeep(doc, 'plugins.<name>.options', options)`). Rejects invalid
   * options with a typed {@link ConfigureError} rather than persisting them (FR-007, FR-008). A
   * schemaless plugin's options are written but the descriptor is flagged `unvalidated` (FR-016 default).
   * Secrets MUST stay by-name (any secret-shaped key routes through `withSecretRef`, NFR-002).
   */
  configure(name: string, options: Record<string, unknown>): Promise<AdminWriteResult>;
}

/** Thrown by {@link PluginAdminProvider.configure} when options fail `configSchema` validation. */
export interface ConfigureError {
  readonly plugin: string;
  readonly reason: 'invalid-options' | 'unknown-plugin' | 'not-selectable' | 'secret-value-rejected';
  readonly message: string;
  /** Standard-Schema-style issues when `reason === 'invalid-options'`. */
  readonly issues?: ReadonlyArray<{ readonly path?: readonly (string | number)[]; readonly message: string }>;
}

/**
 * The token under which the admin provider is resolved by the kernel — exactly one impl wins (§32).
 * The dashboard + the platform (033) depend on THIS ref, never on a concrete impl (Principle 8, FR-023).
 *
 *   export const PluginAdminProviderRef = defineToken<PluginAdminProvider>('ever.plugin-admin');
 *
 * (Illustrative — the concrete `defineToken` machinery lives in @ever-zero/plugin, feature 001. Provider refs
 * end in `Ref`, CLAUDE.md naming.)
 */
export declare const PluginAdminProviderRef: unique symbol;

/**
 * Construct the default LOCAL-filesystem admin provider over a project root (reads/writes its ever.yml).
 * This is the CREDS-FREE default bound to {@link PluginAdminProviderRef} (`provides[PluginAdminProviderRef]`
 * from the feature plugin's `register`), so the `/plugins` page shows real data — or the 048
 * `table.emptyText` honest empty state when `list()` returns `[]` — with ZERO cloud credentials, never a
 * "not provisioned" error (FR-028). The hosted impl (033) is interchangeable behind the same ref (FR-023).
 */
export declare function createLocalPluginAdmin(root: string): PluginAdminProvider;

// ---------------------------------------------------------------------------
// 4. The generic options bridge (closes census GAP 4; FR-009, FR-017).
// ---------------------------------------------------------------------------

/**
 * Project the GENERIC `ever.yml` `plugins.<name>.options` blocks into the kernel's per-plugin options
 * channel (`KernelOptions.pluginOptions`, keyed by plugin name). This generalizes today's eve-only
 * threading so ANY plugin's options flow uniformly (census GAP 4). The kernel then validates each
 * `pluginOptions[name]` against that plugin's `manifest.configSchema` BEFORE importing the module
 * (`validateForLoad`), so a misconfigured plugin degrades — never loads, never boots a broken kernel
 * (FR-009, FR-017). The top-level `<name>:` block (the `eve:` precedent) is read as a BACK-COMPAT alias
 * and migrated to the canonical `plugins.<name>.options` location on the next write.
 * [NEEDS CLARIFICATION — canonical location: `plugins.<name>.options` vs top-level `<name>:`. Shipped
 *  default: `plugins.<name>.options` canonical, top-level alias. Routed to Governance.]
 */
export declare function pluginOptionsFromEverYml(
  config: Record<string, unknown>,
): Record<string, unknown> | undefined;

/** The canonical dot-path a plugin's options live at in `ever.yml` (FR-007). */
export declare const PLUGIN_OPTIONS_PATH: (name: string) => string; // e.g. (n) => `plugins.${n}.options`

// INVARIANTS (covered by contract tests):
// I1.  `describeProjectPlugins` and the admin `list` execute NO plugin code (read-before-execute,
//      §73.2) — a fixture plugin that throws on import is still listed.
// I2.  ONE shared enumerator backs CLI + platform: the platform path calls `describeProjectPlugins`,
//      not a re-implementation (FR-025, NFR-006) — asserted by the platform's contract test (033).
// I3.  `enable` on a provider yields an ever.yml where exactly ONE provider wins for that layer; a prior
//      winner is replaced and reported (§32, FR-005). `enable` on an extension ADDS a token, leaving
//      other enabled extensions intact (§32, FR-006).
// I4.  `disable` removes activation from the SELECTION surface only; the package stays in `node_modules`
//      (deactivate ≠ uninstall, FR-014). The `plugins:` installed-list is not the activation source.
// I5.  `configure` validates against `configSchema` BEFORE writing; invalid options throw `ConfigureError`
//      and NOTHING is persisted (FR-008). A schemaless plugin writes + flags `unvalidated`.
// I6.  No write op ever stores a secret VALUE in ever.yml — secret-shaped keys route through
//      `withSecretRef` (its high-entropy guard stays in force) (Principle 9, NFR-002).
// I7.  Every write op returns a `RestartRequirement` with `reboot: true`; the surface NEVER presents a
//      live toggle (resolution decided once at boot, §75.3, FR-020/NFR-004).
// I8.  `pluginOptionsFromEverYml` threads `plugins.<name>.options` for EVERY plugin (not just eve/runtime)
//      into `pluginOptions[name]`; a project with no such block is a no-op (additive, FR-009).
// I9.  `selectionKeyFor`/`SELECTION_LAYERS` resolve a layer key for provider/extension plugins and NEVER
//      derive it from a `@ever-zero/plugin` cosmetic-mirror `*Ref` id (census GAP 8). `library`/`docs` ⇒ undefined.
// I10. The write API is a thin layer over `ever-yml.ts` helpers — no second YAML writer/validator exists
//      (grep: the package declares no independent YAML serialize/parse of ever.yml) (FR-015, NFR-006).
// I11. `PluginAdminProvider` is resolved behind `PluginAdminProviderRef`; the local + hosted (033) impls
//      are interchangeable without changing callers (Principle 8, FR-023, NFR-005).
// I12. The `/plugins` page is contributed via the 048 `UiSurfacePoint` from the feature plugin's
//      `register(reg)`, folded into the `DashboardPageRegistry` AFTER the built-ins WITH `nav:{group,label}`,
//      so `0 ui` ROUTES `/plugins`, shows it in the nav, and `GET /_ever/api/v1/pages` lists it — it is a
//      routed `DashboardPage`, not a bare IR builder (FR-024/FR-027; 048 FR-024).
// I13. The page reaches its data through the 048 `PageContext` seam: it declares `PluginAdminProviderRef`
//      and reads `ctx.resolve(PluginAdminProviderRef)`, NOT the whole-workspace `ctx.data` (048 FR-032/
//      FR-011; FR-029). The default impl is creds-free; an unbound ref degrades to the empty state.
// I14. A fresh project (`describeProjectPlugins() === []`, or the resolved provider lists nothing) renders
//      the 048 `table.emptyText` first-run state ("No plugins installed — run `0 add <name>`.") — never a
//      blank table and never a "not provisioned" error (FR-026/FR-028; 048 FR-015 / 033 FR-025).
