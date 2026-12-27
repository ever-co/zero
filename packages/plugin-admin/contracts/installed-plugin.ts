/**
 * Contract: InstalledPlugin (+ manifest enrichment, canonical needs, secret descriptors)
 * Feature: 053-plugin-management
 *
 * The host-agnostic, NO-EXEC description of one plugin discovered under a project. It is the single
 * row a "list installed/available plugins" surface renders — assembled from the static `ever`
 * manifest (read WITHOUT importing the plugin module, §73.2) + the kernel `Selection` (what is
 * actually active) + the boot `ResolvedRuntime` (grants/degraded + resolution-enrichment). It closes
 * the central census gap: today there is NO function returning
 * `{ plugin, manifest, enabled, selectedFor, grant, configSchema?, degraded }` per plugin.
 *
 * This file ALSO defines the additive manifest ENRICHMENT (`ever.category`/`ever.kind`/
 * `ever.selectionKey` + per-secret descriptors) the census found missing for 43/45 plugins, and the
 * canonical `needs` normalization (the census found `net`/`network`, `fs`/`filesystem`,
 * `string[]`/`{path,mode}[]`, the non-standard `storage`, and per-leg `publish` shapes).
 *
 * Grounding: design §72.8 (the dashboard lists removable plugins), §73/§73.2 (read-before-execute
 * manifest), §32 (provider-wins-one vs contribution-accumulates), §33 (least-privilege needs +
 * secrets-by-name). Constitution Principles 1, 8, 9 (and 5 — manifest fields are untrusted display
 * data, never executed). Spec FR-001..FR-004, FR-012..FR-013, FR-016, FR-019, FR-021..FR-022;
 * NFR-002, NFR-003, NFR-011.
 *
 * SELF-CONTAINED / VENDORABLE: this contract imports nothing from docs/specs and re-declares the
 * minimal manifest shape it builds on, so `@ever-zero/plugin-admin` and the platform (033) can vendor it
 * verbatim (spec-contracts-are-vendored rule). The concrete `EverManifest`/`DiscoveredPlugin`/
 * `Selection`/`ResolvedRuntime` types live in `@ever-zero/kernel`; the shapes below MUST stay structurally
 * compatible with them (additive only — widen, never narrow).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// 0. The minimal manifest shape this contract extends (kept compatible with
//    @ever-zero/kernel's EverManifest — additive only).
// ---------------------------------------------------------------------------

/**
 * The RAW resource-needs block as authored in `package.json` `"ever".needs`. The census found this
 * inconsistent across plugins; the SHAPES below are all observed in the real corpus and MUST all be
 * accepted by {@link normalizeNeeds}. A host MUST NOT read this raw block directly for display — it
 * MUST go through the canonical {@link CanonicalNeeds} (FR-012).
 */
export interface RawResourceNeeds {
  /** allowed network hosts — observed key `net` (the kernel's canonical) … */
  readonly net?: readonly string[];
  /** … and the inconsistent alias `network` (census GAP 2). */
  readonly network?: readonly string[];
  /** secret NAMES only — never values (§33, FR-015/NFR-002). */
  readonly secrets?: readonly string[];
  /** filesystem scopes — observed as `fs` (kernel canonical) … */
  readonly fs?: readonly (string | FsScope)[];
  /** … and the alias `filesystem`, in either `string[]` or `{path,mode}[]` form (census GAP 2). */
  readonly filesystem?: readonly (string | FsScope)[];
  /** the NON-STANDARD `storage` key (`@ever-zero/shadow` declares `storage: "unstorage"`). Preserved. */
  readonly storage?: string;
  /**
   * per-leg extra needs — e.g. `export-github`/`export-openai` declare a distinct `publish` block
   * whose secret is required ONLY on the opt-in publish leg (FR-021). Any extra block keyed by a leg
   * name rides here so a host can show "required only on <leg>".
   */
  readonly [leg: string]: unknown;
}

/** A filesystem scope in object form (some plugins, e.g. `plugin-runtime-flue`, use `{path,mode}`). */
export interface FsScope {
  readonly path: string;
  /** read-only / read-write; absent ⇒ treat as read-write (the broadest declared intent). */
  readonly mode?: 'ro' | 'rw';
}

/**
 * One secret descriptor — the census GAP 5 enrichment. Today secrets are NAME-ONLY
 * (`secrets: ["GITHUB_TOKEN"]`), giving no way to tell required vs optional vs publish-leg. A plugin
 * MAY author these under `ever.secretDescriptors`; when absent, {@link secretDescriptorsFor} derives a
 * minimal name-only descriptor from `needs.secrets` (FR-019, NFR-011).
 */
export interface SecretDescriptor {
  /** the env-var NAME the secret is referenced by (e.g. `GITHUB_TOKEN`). NEVER a value (NFR-002). */
  readonly name: string;
  /** a human label for a secrets form (e.g. "GitHub token"). Absent ⇒ derive from `name`. */
  readonly label?: string;
  /** whether the deployment cannot function without it. Absent ⇒ treat as required (fail-safe). */
  readonly required?: boolean;
  /**
   * an optional grouping for the form — e.g. the per-leg group (`publish`) for `export-github`'s
   * publish-only `GITHUB_TOKEN`, or a vendor group. Lets a form show "required only on <group>".
   */
  readonly group?: string;
  /** short help text / a docs anchor for the form. */
  readonly help?: string;
}

/**
 * The ENRICHED `ever` manifest. Every NEW field is OPTIONAL and additive — an existing
 * `package.json` `"ever"` block with none of them MUST remain valid, and the enumerator MUST infer a
 * fallback (FR-016, NFR-011, improve-additively). Kept structurally compatible with @ever-zero/kernel's
 * `EverManifest`.
 */
export interface EnrichedEverManifest {
  readonly name: string;
  /** provider-token id STRINGS (e.g. `["ever.deploy"]`). Data, not typed code (§73.2). */
  readonly provides?: readonly string[];
  /** extension-point id strings (e.g. `["ever.protocol"]`). */
  readonly contributes?: readonly string[];
  /** the raw least-privilege declaration — read it ONLY via {@link normalizeNeeds} (FR-012). */
  readonly needs?: RawResourceNeeds;
  /** path (relative to the package dir) to a Standard/JSON Schema of the plugin's options. */
  readonly configSchema?: string;

  // --- 053 additive enrichment (census GAPs 1/5/6/7) ---

  /**
   * NEW (FR-016): the grouping axis a list UI groups by (e.g. `"git"`, `"provider-ai"`, `"deploy"`,
   * `"runtime"`, `"export"`, `"proto"`, `"sandbox"`, `"ui"`). When absent, {@link classifyCategory}
   * infers it from the package-name prefix + provides/contributes. Free-form string (not a closed
   * enum) so third-party plugins can introduce a category.
   */
  readonly category?: string;
  /**
   * NEW (FR-016/FR-022): the selectability discriminator. `provider` ⇒ one wins per ref (single-select
   * affordance); `extension` ⇒ accumulates (checkbox affordance); `library`/`docs` ⇒ NOT user-selectable
   * (excluded from the enable/disable list, still enumerable). When absent, {@link classifyKind} infers
   * it (empty provides+contributes / `ever: null` ⇒ `library`/`docs`).
   */
  readonly kind?: PluginKind;
  /**
   * NEW (FR-004/FR-016): which `ever.yml` key activates this plugin (`"git"`, `"deploy"`, `"runtime"`,
   * `"extensions"`, …). Authoritative when present. The five cosmetic-mirror `@ever-zero/plugin` `*Ref` ids
   * MUST NEVER be used to derive this (the layer key ≠ token id — census GAP 8); when absent, the
   * enumerator resolves it from the kernel `SELECTION_LAYERS` registry (see ./plugin-admin.ts).
   * [NEEDS CLARIFICATION — FR-004: `ever.selectionKey` vs the kernel registry as the authoritative
   *  source; shipped default is field-first then registry. Routed to Governance.]
   */
  readonly selectionKey?: string;
  /**
   * NEW (FR-019): per-secret descriptors. When present they enrich/override the name-only secrets in
   * `needs.secrets`; when absent, name-only descriptors are derived. Additive (NFR-011).
   */
  readonly secretDescriptors?: readonly SecretDescriptor[];
}

/** The selectability/affordance discriminator (FR-022). */
export type PluginKind = 'provider' | 'extension' | 'library' | 'docs';

// ---------------------------------------------------------------------------
// 1. Canonical needs — the one normalized read (FR-012, FR-021).
// ---------------------------------------------------------------------------

/**
 * The canonical, normalized resource-needs read. A host MUST display/grant from THIS, never from the
 * raw `needs` block, so the inconsistent authored shapes are reconciled in one place (census GAP 2).
 */
export interface CanonicalNeeds {
  /** allowed network hosts, merged from `net` ∪ `network`. Empty ⇒ no network. */
  readonly network: readonly string[];
  /** filesystem scopes, merged from `fs` ∪ `filesystem`, every entry normalized to object form. */
  readonly filesystem: readonly FsScope[];
  /** secret NAMES only (§33, NFR-002). Empty ⇒ no secrets. */
  readonly secrets: readonly string[];
  /** the non-standard `storage` backend hint (`@ever-zero/shadow`), preserved verbatim. */
  readonly storage?: string;
  /**
   * per-LEG extra needs (FR-021) — keyed by leg name (e.g. `publish`), each a nested canonical read,
   * so a host can show that a secret/host is required only on an opt-in leg. Empty ⇒ no extra legs.
   */
  readonly legs: Readonly<Record<string, CanonicalLegNeeds>>;
  /** the RAW block, preserved alongside for audit/debug (never for display). */
  readonly raw: RawResourceNeeds;
}

/** A per-leg slice of canonical needs (the subset a leg adds). */
export interface CanonicalLegNeeds {
  readonly network: readonly string[];
  readonly filesystem: readonly FsScope[];
  readonly secrets: readonly string[];
}

/**
 * Normalize a manifest's raw `needs` into one {@link CanonicalNeeds}. PURE + deterministic. MUST
 * accept every observed shape: `net`|`network`, `fs`|`filesystem` (both `string[]` and `{path,mode}[]`),
 * the non-standard `storage`, and per-leg blocks (e.g. `publish`). A `string` filesystem entry becomes
 * `{ path, mode: 'rw' }` (the broadest declared intent). (FR-012, FR-021.)
 */
export declare function normalizeNeeds(manifest: EnrichedEverManifest): CanonicalNeeds;

/**
 * Derive the secret descriptors for a plugin: `ever.secretDescriptors` when authored, else a minimal
 * name-only descriptor per `needs.secrets` name (+ a `group: '<leg>'` for per-leg secrets like
 * `publish`). PURE + deterministic. NEVER reads or returns a secret VALUE (NFR-002). (FR-019.)
 */
export declare function secretDescriptorsFor(manifest: EnrichedEverManifest): readonly SecretDescriptor[];

/** Infer the category when `ever.category` is absent (name-prefix + provides/contributes). (FR-016.) */
export declare function classifyCategory(manifest: EnrichedEverManifest): string;

/**
 * Infer the kind when `ever.kind` is absent: a plugin with `provides` ⇒ `provider`; with only
 * `contributes` ⇒ `extension`. An `ever: null`/empty-manifest package is inferred `library` (or `docs`
 * when it ships only documentation) ONLY when it is ALSO truly non-selectable — i.e. it has no
 * `configSchema` AND no recognizable `selectionKey`/name-prefix match. (FR-022.)
 *
 * GUARD (FR-030 — alignment-audit fix): ≈13 plugins (`git-github`, `proto-rest`/`proto-mcp`/
 * `proto-graphql`, …) declare their `provides`/`contributes` ONLY in code, so a pure-static no-exec
 * census sees an empty manifest. A naive "empty ⇒ library/docs" rule would mis-infer those as
 * non-selectable and WRONGLY exclude them from the enable/disable list. Hence the extra
 * `configSchema`/`selectionKey`/name-prefix guard above, AND the rule that a `staticOnly` descriptor
 * (built without a `ResolvedRuntime`, so code-declared capabilities are under-reported) MUST NOT drive
 * enable/disable EXCLUSION — the selectable list is computed on a descriptor that was resolution-enriched
 * (the local CLI/UI path boots once first; see ./plugin-admin.ts `describeProjectPlugins`).
 * [NEEDS CLARIFICATION — FR-030: who supplies the `ResolvedRuntime` for the selectable list. Shipped
 *  default: the toggle path boots once. Routed to Governance.]
 */
export declare function classifyKind(manifest: EnrichedEverManifest): PluginKind;

// ---------------------------------------------------------------------------
// 2. InstalledPlugin — the descriptor (FR-013).
// ---------------------------------------------------------------------------

/**
 * The single descriptor a list/admin surface renders for one discovered plugin. Assembled
 * host-agnostically with NO plugin code executed (§73.2, NFR-003). EVERY field derives from the
 * manifest / `Selection` / `ResolvedRuntime` — grounded by construction (Constitution Principle 5).
 */
export interface InstalledPlugin {
  /** the package name, e.g. `@ever-zero/git-github`. */
  readonly name: string;
  /** the enriched `ever` manifest, read WITHOUT importing the module (§73.2, FR-002). */
  readonly manifest: EnrichedEverManifest;
  /** the grouping axis (authored `ever.category` or inferred). (FR-013/FR-016.) */
  readonly category: string;
  /** the selectability/affordance discriminator (authored `ever.kind` or inferred). (FR-022.) */
  readonly kind: PluginKind;
  /**
   * whether the plugin is currently ACTIVE — derived from `Selection` + the resolved `Registry`,
   * NEVER from the descriptive `plugins:` array (census GAP 3, FR-003). A provider is enabled iff it
   * is the selected/bound winner for its layer; an extension iff `extensions:` enables it (or no
   * `extensions:` narrowing exists — the "all enabled" default).
   */
  readonly enabled: boolean;
  /**
   * the selection LAYERS under which the plugin is active right now (e.g. `["deploy"]`, `["runtime"]`,
   * `["extensions"]`). Empty when not enabled. The layer key ≠ token id (census GAP 8). (FR-004.)
   */
  readonly selectedForLayers: readonly string[];
  /**
   * which single `ever.yml` key activates this plugin (`"git"`, `"deploy"`, …) — `ever.selectionKey`
   * when authored, else resolved from the kernel `SELECTION_LAYERS` registry; NEVER a mirror ref id.
   * Absent for `library`/`docs` kinds (not selectable). (FR-004.)
   */
  readonly selectionKey?: string;
  /**
   * provider-token id strings this plugin provides. Manifest-first; when a `ResolvedRuntime` was
   * supplied, ENRICHED from the resolved `Registry` so a code-declared provide is not under-reported
   * (census GAP 3). See {@link staticOnly}. (FR-013.)
   */
  readonly provides: readonly string[];
  /** extension-point id strings this plugin contributes (manifest-first; resolution-enriched). */
  readonly contributes: readonly string[];
  /** the canonical, normalized needs (FR-012). Display/grant from THIS, never the raw block. */
  readonly needs: CanonicalNeeds;
  /**
   * the least-privilege GRANT the kernel computed for this plugin (= its manifest `needs`, no more;
   * §33). Present only when a `ResolvedRuntime` was supplied. (FR-013, NFR-003.)
   */
  readonly grant?: PluginGrant;
  /** the plugin's options-schema path (relative to its package dir), when it ships one. (FR-008/FR-011.) */
  readonly configSchema?: string;
  /**
   * a typed reason the plugin failed to load / was contained (from `ResolvedRuntime.degraded`), so a
   * host can show "degraded: <why>" instead of a silent absence. Absent ⇒ healthy. (FR-013/FR-017.)
   */
  readonly degraded?: string;
  /** the secret descriptors (authored or derived); a secrets form binds to these NAMES (FR-019). */
  readonly secretDescriptors: readonly SecretDescriptor[];
  /**
   * `true` when the descriptor was built from the manifest ALONE (no `ResolvedRuntime` supplied), so
   * `provides`/`contributes` reflect only the static manifest and a code-declaring plugin may be
   * under-reported (census GAP 3). `false` when resolution-enriched. A `staticOnly` descriptor MUST NOT
   * drive enable/disable EXCLUSION (FR-030): the selectable list is computed on resolution-enriched
   * descriptors (the toggle path boots once first), so a code-only-declaring plugin is not mis-dropped.
   * [NEEDS CLARIFICATION — Edge Case 1 / FR-030: whether the host always supplies a `ResolvedRuntime`
   *  (and who boots once for the selectable list). Routed to Governance.]
   */
  readonly staticOnly: boolean;
  /**
   * `true` when the plugin's `configure` options were written WITHOUT a `configSchema` to validate
   * against (a schemaless plugin), so a host can warn. Absent/false otherwise.
   * [NEEDS CLARIFICATION — Edge Case: accept-unvalidated vs refuse for schemaless plugins. Shipped
   *  default: accept + flag. Routed to Governance.]
   */
  readonly unvalidated?: boolean;
}

/** The least-privilege grant a plugin received (= its manifest needs, no more; §33). */
export interface PluginGrant {
  readonly net: readonly string[];
  readonly fs: readonly string[];
  readonly secrets: readonly string[];
}

// INVARIANTS (covered by contract tests):
// I1.  `describeProjectPlugins` builds every InstalledPlugin WITHOUT importing any plugin module
//      (read-before-execute, §73.2) — proven by a fixture whose plugin module throws on import.
// I2.  `enabled` derives from Selection + the resolved Registry, NEVER from the descriptive
//      `plugins:` array (census GAP 3): a plugin in `plugins:` but unselected has `enabled === false`.
// I3.  `kind === 'provider'` ⇒ at most one provider per ref is `enabled` (single-select, §32);
//      `kind === 'extension'` ⇒ many may be `enabled` concurrently (accumulate, §32).
// I4.  Every NEW manifest field (`category`/`kind`/`selectionKey`/`secretDescriptors`) is OPTIONAL:
//      a manifest with none of them still yields a complete descriptor via inference (NFR-011).
// I5.  `library`/`docs` kinds carry NO `selectionKey` and are excluded from the selectable list,
//      while still appearing in the full enumeration (FR-022).
// I6.  `normalizeNeeds` reconciles `net`↔`network` and `fs`↔`filesystem` (both string and
//      {path,mode} forms), preserves `storage`, and lifts per-leg blocks (e.g. `publish`) into
//      `legs` — every observed corpus shape maps to one CanonicalNeeds (FR-012/FR-021).
// I7.  `secretDescriptors` and `needs.secrets` carry NAMES only; no field of any InstalledPlugin
//      ever holds a secret value (NFR-002, §33).
// I8.  `selectionKey` is NEVER derived from a `@ever-zero/plugin` cosmetic-mirror `*Ref` id (census GAP 8):
//      a runtime/layout/governance/materialize/channel plugin resolves to its layer key, not its mirror.
// I9.  `staticOnly === true` iff no `ResolvedRuntime` was supplied; when supplied, `grant`/`degraded`
//      are populated and `provides`/`contributes` are resolution-enriched.
// I10. The descriptor is deterministic: same (manifest set, selection, resolved) ⇒ identical output
//      (golden-snapshot pinnable; Constitution Principle 3 in support).
// I11. `classifyKind` GUARD (FR-030): an `ever: null`/empty-array plugin that declares its capabilities
//      only in code (e.g. `git-github`, `proto-*`) is NOT inferred `library`/`docs` and NOT excluded
//      from the selectable list — it stays selectable once a `ResolvedRuntime` enriches its provides/
//      contributes; a `staticOnly` descriptor never drives enable/disable exclusion.
