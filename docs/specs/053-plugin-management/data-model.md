# Data Model — Plugin management — list, activate & configure plugins per project

The authoritative validators/types live in `./contracts/installed-plugin.ts` and `./contracts/plugin-admin.ts`; this document is the prose model that explains them and pins the on-disk `ever.yml` shapes. The shapes below MUST stay structurally compatible with the real `@ever-zero/kernel` types (`EverManifest`, `Selection`, `ResolvedRuntime`, `DiscoveredPlugin`) — **additive only: widen, never narrow** (improve-additively rule).

> Core invariant: a plugin's **enabled** state and **configuration** are derived from / written to the
> declarative `ever.yml` **selection surface** + a generic `plugins.<name>.options` block — never from
> the descriptive `plugins:` installed-list, never as code, never as a secret value. Resolution is
> decided once at boot (§75.3): there is **no hot-toggle**. (Constitution Principles 1, 8, 9.)

## On-disk layout (`ever.yml`)

The selection surface (kernel-read) plus the NEW generic options block. Everything is declarative YAML; secrets are by NAME only (§33, Principle 9).

```yaml
# --- selection surface (what ACTIVATES plugins; the kernel reads these) ---
git: github                       # provider layer (top-level sugar) — one wins per ref (§32)
provider: provider-ai-anthropic   # AgentProvider layer
deploy: cloudflare                # DeployTarget layer
runtime: flue                     # 035 runtime selection layer (≠ the @ever-zero/plugin mirror id)
materialize: { commit: true }     # 037
channel: slack                    # 038
extensions: [graphql, mcp-apps]   # accumulating contribution gate — many coexist (§32)
compliance: { risk_tier: standard }   # 039 (always-on engine; narrows posture)
layout: { ... }                   # 036

# --- descriptive installed list (what `0 add` recorded; NOT the activation source — census GAP 3) ---
plugins: ["@ever-zero/git-github", "@ever-zero/deploy-cloudflare", "@ever-zero/proto-graphql"]

# --- secret REFERENCES by NAME (never values; §33, Principle 9) ---
env: { GITHUB_TOKEN: "env:GITHUB_TOKEN", CF_API_TOKEN: "env:CF_API_TOKEN" }

# --- NEW: the GENERIC per-plugin options block (canonical location; FR-007) ---
plugins:                          # NOTE: when used as an options map, keyed by plugin name
  "@ever-zero/proto-mcp-apps":
    options:                      # → threaded as pluginOptions["@ever-zero/proto-mcp-apps"], validated
      delivery: text              #   against the plugin's manifest.configSchema BEFORE load (FR-008/009/017)
      mutationApproval: host
      failClosedCsp: deny
```

> The `plugins:` key is OVERLOADED in the corpus: an array (the installed-list) and — in this feature —
> a name-keyed options map. The canonical options path is `plugins.<name>.options`
> ({@link PLUGIN_OPTIONS_PATH}); the installed-list array is a SEPARATE concern read by `withPlugin`/
> `withoutPlugin`. A host MUST keep them distinct. The top-level `<name>:` block (the `eve:` precedent)
> is read as a back-compat alias and migrated to `plugins.<name>.options` on the next write.
> [NEEDS CLARIFICATION — canonical options location. Routed to Governance.]

## Entity: EnrichedEverManifest

The `package.json` `"ever"` block, extended with the additive enrichment the census found missing (43/45 plugins). Every new field is OPTIONAL with an inferred fallback.

```ts
interface EnrichedEverManifest {
  name: string;
  provides?: readonly string[];         // provider-token id STRINGS (data, not code — §73.2)
  contributes?: readonly string[];      // extension-point id strings
  needs?: RawResourceNeeds;             // read ONLY via normalizeNeeds (FR-012)
  configSchema?: string;                // path to a Standard/JSON Schema of the options
  // --- 053 additive enrichment (census GAPs 1/5/6/7) ---
  category?: string;                    // grouping axis; inferred when absent
  kind?: 'provider' | 'extension' | 'library' | 'docs';  // selectability; inferred when absent
  selectionKey?: string;                // which ever.yml key activates it (≠ token id — GAP 8)
  secretDescriptors?: readonly SecretDescriptor[];        // enrich name-only secrets
}
```

```yaml
# Example enriched manifest (package.json "ever"), e.g. @ever-zero/deploy-cloudflare:
ever:
  category: deploy
  kind: provider
  selectionKey: deploy
  provides: ["ever.deploy"]
  needs:
    fs: [".ever/output/cloudflare"]
    net: ["api.cloudflare.com"]
    secrets: ["CF_API_TOKEN", "CF_ZONE_ANALYTICS_TOKEN"]
  configSchema: "./ever.schema.json"
  secretDescriptors:
    - { name: CF_API_TOKEN, label: "Cloudflare API token", required: true, group: cloudflare }
    - { name: CF_ZONE_ANALYTICS_TOKEN, label: "Zone analytics token", required: false, group: cloudflare,
        help: "Optional — falls back to *.workers.dev" }
```

**Validation:** all new fields OPTIONAL (NFR-011); `validateManifest` (kernel) widened to ACCEPT them, never to require them. `secretDescriptors[].name` MUST be a name, never a value (NFR-002). `kind` ∈ the closed set; `category` is free-form (third-party plugins). An absent field is inferred by `classifyCategory`/`classifyKind`/`secretDescriptorsFor`.
**Relationships:** the seed for every `InstalledPlugin` (FR-013); the `configSchema` drives the dashboard config form (FR-011) and the pre-load validation (FR-008); `selectionKey` is the authoritative activation key (FR-004).

## Entity: CanonicalNeeds

The one normalized read of a plugin's least-privilege needs (census GAP 2: `net`/`network`, `fs`/`filesystem` in two forms, `storage`, per-leg `publish`).

```ts
interface CanonicalNeeds {
  network: readonly string[];                 // net ∪ network
  filesystem: readonly FsScope[];             // fs ∪ filesystem, every entry → { path, mode? }
  secrets: readonly string[];                 // NAMES only (§33)
  storage?: string;                           // the non-standard `storage` (@ever-zero/shadow), preserved
  legs: Readonly<Record<string, CanonicalLegNeeds>>;  // per-leg extras, e.g. { publish: {...} }
  raw: RawResourceNeeds;                       // preserved for audit (never displayed)
}
interface FsScope { path: string; mode?: 'ro' | 'rw'; }
```

**Validation:** a `string` filesystem entry normalizes to `{ path, mode: 'rw' }` (broadest declared intent); merge is set-union by host/path. The raw block is preserved; display/grant MUST use the canonical read.
**Relationships:** `InstalledPlugin.needs`; the dashboard renders a uniform hosts/filesystem view; `legs` lets a host show "secret required only on `publish`" for `export-github`/`export-openai` (FR-021).

## Entity: SecretDescriptor

```ts
interface SecretDescriptor {
  name: string;        // env-var NAME, never a value (NFR-002)
  label?: string;
  required?: boolean;  // absent ⇒ treat as required (fail-safe)
  group?: string;      // e.g. the per-leg group `publish`, or a vendor group
  help?: string;
}
```

**Validation:** `name` only; no value field exists by construction. Derived name-only when not authored (`secretDescriptorsFor`).
**Relationships:** drives the dashboard secrets sub-form, which binds to NAMES and resolves values through the 051 secrets provider (FR-011, FR-019).

## Entity: InstalledPlugin

The descriptor a list/admin surface renders. Assembled host-agnostically, no-exec (§73.2).

```ts
interface InstalledPlugin {
  name: string;
  manifest: EnrichedEverManifest;
  category: string;                       // authored or inferred
  kind: 'provider' | 'extension' | 'library' | 'docs';
  enabled: boolean;                       // FROM Selection + Registry — NOT the plugins: array (GAP 3)
  selectedForLayers: readonly string[];   // active layers (≠ token ids)
  selectionKey?: string;                  // the activating ever.yml key (undefined for library/docs)
  provides: readonly string[];            // manifest-first; resolution-enriched
  contributes: readonly string[];         // manifest-first; resolution-enriched
  needs: CanonicalNeeds;
  grant?: PluginGrant;                    // present iff a ResolvedRuntime was supplied (§33)
  configSchema?: string;
  degraded?: string;                      // from ResolvedRuntime.degraded
  secretDescriptors: readonly SecretDescriptor[];
  staticOnly: boolean;                    // true iff no ResolvedRuntime supplied
  unvalidated?: boolean;                  // true iff configured without a configSchema
}
```

**Validation:** `enabled` derives from `Selection`/`Registry` (FR-003); for `kind: 'provider'` at most one is enabled per ref (§32); `library`/`docs` carry no `selectionKey` and are excluded from selectability (FR-022). `kind` inference is GUARDED (FR-030): an empty/`ever:null` manifest is classified `library`/`docs` ONLY when it ALSO has no `configSchema` and no `selectionKey`/name-prefix match — so the ≈13 code-only-declaring plugins (`git-github`, `proto-*`, …) are NOT mis-excluded — and a `staticOnly: true` descriptor MUST NOT drive enable/disable exclusion (the toggle path supplies a `ResolvedRuntime` first). No field ever holds a secret value (NFR-002).
**Relationships:** produced by `describeProjectPlugins` (FR-001); consumed by `PluginAdminProvider.list` and the dashboard `/plugins` page (FR-010), which reads it via `ctx.resolve(PluginAdminProviderRef)` through the 048 `PageContext` seam (FR-029) and renders the 048 `table.emptyText` empty state when the list is `[]` (FR-026).

## Entity: SelectionLayer (kernel `SELECTION_LAYERS` registry)

```ts
interface SelectionLayer {
  key: string;                            // the ever.yml key, e.g. "deploy" (≠ token id)
  kind: 'provider' | 'extension';         // single-select vs checkbox affordance
  refId?: string;                         // resolved provider-ref id (for matching only)
  label?: string;
}
declare const SELECTION_LAYERS: readonly SelectionLayer[];  // exported by @ever-zero/kernel (NEW — GAP 5)
```

**Validation:** the kernel owns it; the five `@ever-zero/plugin` cosmetic-mirror ids are NEVER a `SelectionLayer.refId` source for a `key` (GAP 8). `selectionKeyFor` resolves `ever.selectionKey` first, then matches against this registry.
**Relationships:** resolves `InstalledPlugin.selectionKey`/`selectedForLayers`; drives the provider-vs-extension affordance (FR-018).

## Entity: PluginAdminProvider + AdminWriteResult + RestartRequirement

```ts
interface PluginAdminProvider {
  list(): Promise<InstalledPlugin[]>;
  enable(name: string, selection?: { layer?: string }): Promise<AdminWriteResult>;
  disable(name: string): Promise<AdminWriteResult>;
  configure(name: string, options: Record<string, unknown>): Promise<AdminWriteResult>;
}
interface AdminWriteResult {
  plugin: string;
  everYml: string;          // the serialized ever.yml after the edit (a reviewable diff, §70.4)
  changed: string;
  restart: RestartRequirement;
  replacedWinner?: string;  // the displaced provider when single-select replaced a winner (§32)
}
interface RestartRequirement { reboot: true; rebake: boolean; reason: string; }
declare const PluginAdminProviderRef: unique symbol;  // defineToken<PluginAdminProvider>('ever.plugin-admin')
```

**Validation:** write ops are a thin layer over `ever-yml.ts` (`withPlugin`/`withoutPlugin`/`setDeep`/`withSecretRef`) — no second YAML writer (FR-015, NFR-006). `configure` validates against `configSchema` before writing (FR-008). `reboot` is always `true` (no hot-toggle, §75.3, FR-020).
**Relationships:** the default local impl writes the filesystem ever.yml; the hosted impl (033) is interchangeable behind `PluginAdminProviderRef` (Principle 8, FR-023). Backs the dashboard toggles + config form.

## Entity: generic options bridge

```ts
declare function pluginOptionsFromEverYml(config: Record<string, unknown>): Record<string, unknown> | undefined;
declare const PLUGIN_OPTIONS_PATH: (name: string) => string;  // (n) => `plugins.${n}.options`
```

**Validation:** projects `plugins.<name>.options` → `pluginOptions[<name>]` for EVERY plugin (GAP 4); the kernel validates each against the plugin's `configSchema` before import (FR-009/017); absent block ⇒ no-op (additive).
**Relationships:** extends the host bridge (`apps/cli/src/kernel-bridge.ts` `bootKernel`) which today threads only `eve:`/`runtime.<x>`.

## Relationship summary (ASCII)

```
package.json "ever" (EnrichedEverManifest)
        │  discoverPlugins() — NO module import (§73.2)
        ▼
 DiscoveredPluginView ──┐
 SelectionView ─────────┼─► describeProjectPlugins() ─► InstalledPlugin[] ─► dashboard /plugins page
 ResolvedRuntimeView ───┘        │ classify · normalizeNeeds · secretDescriptorsFor · selectionKeyFor
                                 │
 PluginAdminProvider (behind PluginAdminProviderRef)
   enable/disable ─► setDeep(layer,name) | withoutPlugin/extensions  ─┐
   configure ─► validate(configSchema) ─► setDeep(plugins.<name>.options) ─┤─► ever.yml (data diff, §70.4)
                                                                            │
 ever.yml plugins.<name>.options ─► pluginOptionsFromEverYml ─► pluginOptions[name] ─► validateForLoad ─► kernel boot
```

## Cross-cutting invariants

1. **Enabled ⇐ selection, not the installed-list.** Activation derives from `Selection` + `Registry`, never the descriptive `plugins:` array (FR-003, GAP 3).
2. **Read-before-execute.** The whole enumeration runs without importing any plugin module (§73.2, NFR-003).
3. **One winner per provider ref; extensions accumulate.** Enforced on read (`enabled`) and write (`enable`) (§32, FR-005/006).
4. **Secrets by name, never a value.** No descriptor, options block, or write ever holds a secret value; `withSecretRef`'s guard stays in force (Principle 9, NFR-002).
5. **Additive-only evolution.** Every new manifest field is optional with an inferred fallback; an existing `"ever"` block stays valid (NFR-011).
6. **No second drifting validator.** Enumeration + write live in one shared module both CLI and platform import (FR-025, NFR-006).
7. **No hot-toggle.** Every change requires a re-boot (and a re-bake where rendering is affected); the surface never claims a live toggle (§75.3, FR-020, NFR-004).
8. **No iframe / no free-form markup; only catalog node kinds.** The dashboard page composes from the closed `DashboardNode` IR — the pre-existing base kinds (`badge`/`status-badge`/`detail-list`/`section`/`grid`/`alert`/`button-link`) + the five 048 surface kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`) — under `assertNoIframe`; it introduces NO new or redefined node kind. Status uses the real `status-badge` (`{ status; label }`, closed lifecycle enum); a tone+text label uses `badge` (NFR-008, Principles 3/6).
9. **Contributed routed page, not a bare builder.** The `/plugins` page is contributed via the 048 `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from the feature plugin's `register(reg)`, folded into the `DashboardPageRegistry` AFTER the built-ins with `nav: { group, label }`, so `0 ui` routes it and `GET /_ever/api/v1/pages` lists it (FR-024/FR-027).
10. **Creds-free default + honest empty state.** The default `PluginAdminProviderRef` impl (`createLocalPluginAdmin`) is creds-free; the page resolves it via the 048 `PageContext` seam (`ctx.resolve`) and renders the 048 `table.emptyText` first-run state for an empty/`[]` project — never a blank table or a "not provisioned" error (FR-026/FR-028/FR-029).
11. **Guarded selectability.** `classifyKind` infers `library`/`docs` only with the FR-030 guard; a `staticOnly` descriptor never drives exclusion; the toggle path boots once for a `ResolvedRuntime`.
