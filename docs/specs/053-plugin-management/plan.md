# Implementation Plan: Plugin management — list, activate & configure plugins per project

**Spec**: ./spec.md · **Repo**: ever

> Scope: a single, host-agnostic plugin-management seam for an installed Ever Zero project — a
> `describeProjectPlugins(root, selection)` enumerator (manifest, no-exec) assembling
> `InstalledPlugin[]` from `discoverPlugins()` + `Selection` + `ResolvedRuntime`; a
> `PluginAdminProvider` (read `list` + write `enable`/`disable`/`configure`) behind
> `PluginAdminProviderRef`, layered over the existing pure `ever-yml.ts` helpers; an additive
> manifest enrichment (`ever.category`/`ever.kind`/`ever.selectionKey` + per-secret descriptors)
> with a canonical `needs` normalization; a generic `plugins.<name>.options` block bridged into the
> kernel's `pluginOptions` and validated against `configSchema` before load; and a built-in
> "Plugins / Integrations" `DashboardPage` (route `/plugins`) contributed through the 048
> `UiSurfacePoint`. OUT of scope (separate work / separate repo): the SaaS plugin-admin console
> (the hosted platform), the 048 page-registry machinery, secret-value resolution (051), package
> install/uninstall (feature 001 / `apps/cli`), and the kernel boot/resolution lifecycle itself.
> Everything traces to the design and the
> design doc (§72.8, §73/§73.2, §32, §33, §70.4, §75.3) + Constitution Principles 1/8/9; nothing is
> invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | Repo baseline (CLAUDE.md): NodeNext, `.js` import specifiers, `strict` + `noUncheckedIndexedAccess`. The shared module is a normal `@ever-zero/*` package; no new runtime. |
| Shared package home | **A new host-agnostic `@ever-zero/plugin-admin` package under `packages/`** (extracted, not duplicated) | The design (a recommended new seam): `describeProjectPlugins(root, selection)` + a write counterpart "extracted out of `apps/cli` so both the CLI and the platform consume one implementation (mirrors the config/materialize 'no second drifting validator' discipline)". FR-025/NFR-006. |
| Enumeration source | **`discoverPlugins({ root })` → `DiscoveredPlugin[]`** (`@ever-zero/kernel/discovery/discover.ts`) | Pure I/O, reads `ever` manifest WITHOUT importing the module (§73.2; `readManifest` L122). The side-effect-free source of "available plugins + capabilities + needs". FR-001/002, NFR-003. |
| Activation source (read) | **`Selection` (`config/select.ts`) + `Registry`/`ResolvedRuntime` (`kernel.ts`)** | `selectedFor(layer)`/`selectedProviders()`/`isExtensionEnabledForPlugin(name)`/`secretNames()`; `registry.boundIds()`/`pointIds()`/`hasContributions()`; `ResolvedRuntime.grants`/`degraded`. `enabled` derives here, NOT from the descriptive `plugins:` array. FR-003/004. |
| Activation write | **The existing pure `ever-yml.ts` helpers**: `withPlugin`/`withoutPlugin` (installed list), `setDeep(doc, dotPath, value)` (any selection key), `withSecretRef` (by-name) | The design: "reusable, pure, host-agnostic functions a SaaS server action should call (no oclif/CLI coupling)". The write API adds NO second YAML writer (§70.4). FR-005/006/007/014/015, NFR-001. |
| Provider vs extension affordance | **Derive from `kind` + the resolved ref/point** — `ProviderRegistration`/`ProviderRef` ⇒ single-select per layer; `Registrar`/`ExtensionPoint` ⇒ checkbox | §32: a provider ref binds exactly one winner; an extension point accumulates. The design names this as the UI-affordance driver. FR-010/018. |
| Selection layers registry | **A kernel-exported `SELECTION_LAYERS` map** (`providers`/`extensions`/`runtime`/`materialize`/`channel`/`layout`/`compliance`) consumed by the enumerator | "which ever.yml keys are selection layers is encoded implicitly across `DeclarativeSelection` + per-feature bridge modules; no exported registry." The layer key ≠ token id, and the five mirror tokens (`@ever-zero/plugin`) are NOT resolved (GAP 8). [NEEDS CLARIFICATION — selection-key source.] |
| Generic options bridge | **A `pluginOptionsFromEverYml`-class generic bridge: `plugins.<name>.options` → `pluginOptions[<name>]`**, validated against `manifest.configSchema` before load | today only `eve:`/`runtime.<x>` are threaded; "no generic `plugins.<name>.options` → `pluginOptions[name]` mapping." `KernelOptions.pluginOptions` + `validateForLoad`'s `configSchema` check already exist; this generalizes the host bridge (kernel-bridge.ts `bootKernel`). FR-009/017. |
| Config schema loader | **`loadConfigSchema(path, { baseDir })` + `validateOptions(schema, input)`** (`@ever-zero/kernel/discovery/schema.ts`) | The design: load a plugin's Standard/JSON Schema to render + validate a config form; `configSchema` resolves relative to `DiscoveredPlugin.dir`. FR-008/011. Only `proto-mcp-apps` ships one today (`ever.schema.json`); `plugin-runtime-eve` has `eve-config.schema.json` not yet referenced from package.json — both become enrichment seeds. |
| Manifest enrichment | **Additive optional `ever.category` / `ever.kind` / `ever.selectionKey` + a `SecretDescriptor[]`** on the existing `EverManifest` | Census GAPs 1/4/5/6/7: 43/45 plugins lack category, 43/45 lack a config schema pointer, secrets are name-only, selection key is convention, library/docs unflagged. Every field is OPTIONAL with an inferred fallback (NFR-011). The authoritative JSON Schema is `contracts/manifest.schema.json`'s additive extension. FR-016/019/022. |
| `needs` normalization | **A canonical `normalizeNeeds(manifest)`** reconciling `net`↔`network`, `fs`↔`filesystem` (`string[]` and `{path,mode}[]`), `storage`, and per-leg `publish` needs | Census GAP 2: "`needs` key naming is inconsistent and not normalized … a SaaS surface parsing `needs` must handle ≥3 shapes." FR-012/021. |
| Dashboard page | **A `DashboardPage` (route `/plugins`, `/plugins/<name>`) contributed via the 048 `UiSurfacePoint` from the feature plugin's `register(reg)`** | pages are a hardcoded `if/else` today; 048 introduces the page registry + `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`). 053's plugin contributes a `UiSurfaceContribution = { plugin, pages: [pluginsPage] }`, folded into the `DashboardPageRegistry` AFTER the built-ins with `nav: { group, label }`, never edits `serve.ts`'s `view()`. So `0 ui` routes `/plugins`, shows it in the nav, and `GET /_ever/api/v1/pages` lists it (048 FR-024). FR-024/FR-027, NFR-008. |
| Dashboard data path | **The 048 `PageContext` provider-resolution seam — the page declares `PluginAdminProviderRef` and reads `ctx.resolve(PluginAdminProviderRef)`, NOT the whole-workspace `ctx.data`** | 048 FR-032/FR-011: the registry runs the `PageDataResolver` before `page.project(ctx)`; a contributed page renders from ITS provider. The creds-free local default impl (`createLocalPluginAdmin`, `provides[PluginAdminProviderRef]`) backs it with zero cloud creds; an unbound ref degrades to the empty state. FR-028/FR-029. |
| Dashboard composition | **The existing typed `DashboardNode` IR + the five 048 surface kinds** (`nav`/`table`/`key-value`/`log-stream`/`metric`) atop the pre-existing base kinds; no bespoke markup, no iframe | The design: closed IR catalog + `assertNoIframe`. Plugin list = a `table` (with `emptyText` for the first-run state, 048 FR-015); a plugin's detail = `detail-list`/`key-value` + `section`/`grid`; status = the real `status-badge` (`{ status; label }`, closed lifecycle enum) for degraded/healthy and a tone+text `badge` for category/kind; toggles + config-form actions = `button-link`. NO new or redefined node kind is introduced. NFR-008, Constitution Principles 3/6. |
| Config format | **`ever.yml` (declarative YAML), parsed with the `yaml` package** via `readEverYml`/`writeEverYml` | Constitution Principle 1; `ever.config.ts` rejected. Selection keys + `plugins.<name>.options` are pure data. NFR-001. |
| Secrets | **By-NAME refs only**, bound through the auth/secrets provider (051); `withSecretRef`'s high-entropy guard stays in force | §33, Principle 9; census GAP 5 secret descriptors. The management surface never reads/writes a value. NFR-002, FR-011/019. |
| Testing | **Vitest** — unit/contract over the enumerator (fixtures of installed plugins), the write API (ever.yml diffs), `normalizeNeeds`, the generic options bridge, and the dashboard projector | Repo runner (CLAUDE.md); creds-free, no network — fixtures of `package.json` `"ever"` blocks + a stub `ResolvedRuntime`. |
| Target / runtime | **Runtime-agnostic, no live creds** | The enumerator is pure filesystem + in-memory; tests run with no model key, no network (CLAUDE.md creds-free rule). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/kernel` (peer, `workspace:*`) — `discoverPlugins`/`DiscoveredPlugin`/`readManifest`/`EverManifest`, `Selection`/`DeclarativeSelection`, `ResolvedRuntime`/`Registry`, `loadConfigSchema`/`validateOptions`, and the new `SELECTION_LAYERS` export. The enumerator is a thin projection over these. The generic options bridge extends the kernel host-bridge.
- `@ever-zero/plugin` (peer, `workspace:*`) — `defineToken` for `PluginAdminProviderRef`, the `ProviderRef`/`ExtensionPoint` vocabulary used to classify provider-vs-contribution, and (for the page) the 048 `UiSurfacePoint`/`DashboardPage` types.
- The `ever-yml.ts` helpers — extracted/shared so the write API calls `withPlugin`/`withoutPlugin`/`setDeep`/`withSecretRef` directly. [NEEDS CLARIFICATION: whether these move into `@ever-zero/plugin-admin` or a small shared `@ever-zero/ever-yml` package both `apps/cli` and `@ever-zero/plugin-admin` import — to avoid a second copy.]
- `@ever-zero/plugin-ui` (peer, `workspace:*`) — the dashboard page is contributed as a built-in `DashboardPage`; the page projector composes from `@ever-zero/plugin-ui`'s `DashboardNode` IR + 048 surface kinds.

**The plugin-admin surface deliberately does NOT depend on:** the hosted platform repository (`platform`), Postgres/Prisma/Clerk/Trigger.dev/Stripe (033's concern), any concrete plugin package by name, or any auth vendor (secrets resolve behind the 051 provider). Integration-target plugin names appear only as reflected data, never as imports (NFR-007).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001: activation = selection-key edits; config = a generic `plugins.<name>.options` YAML block; both reviewable data diffs via `ever-yml.ts`. No `ever.config.ts`; the write API emits only YAML. |
| 2 | Agent is the request handler | **PASS (scoped)** | The dashboard `/plugins` page renders as an Ever Zero app from the descriptors (no build-time codegen); the enumerator is a deterministic data projection, not a model call. Inherits 019/048's render-from-data path. |
| 3 | Probabilistic planning, deterministic output | **PASS** | The page composes from the closed `DashboardNode` IR; no free-form markup. Enumeration + normalization are pure deterministic functions (golden-fixture testable). NFR-008. |
| 4 | Cache-first: inference is the exception | **PASS** | The plugins list/settings views are cached, deterministic derivations of manifests + `ever.yml` (no inference). Tier `cached` per 048's `RenderedView`. |
| 5 | No hallucinated facts — everything grounded | **PASS** | Every descriptor field derives from a manifest / `Selection` / `ResolvedRuntime` — grounded by construction. NFR-009: a manifest field is untrusted display data, never executed as an instruction (relevant when reading a third-party plugin's `ever` block). |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | The page ships inert IR through the no-iframe `assertNoIframe` guard. NFR-008. The enumerator runs no plugin code (§73.2), so a malicious plugin's code never executes during a census. |
| 7 | One source, every audience — bi-modal | **PASS** | The descriptors are one definition that projects to the human plugins page and to the JSON/MCP surface (048's `ui-json-api`) without separate authoring. |
| 8 | Everything swappable except the substrate | **PASS** | FR-023/NFR-005: `PluginAdminProvider` behind `PluginAdminProviderRef` — local filesystem impl default, hosted (033) impl interchangeable. The surface classifies, never hard-wires, providers. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The whole feature is *about* runtime activation/config: it reads `discoverPlugins` (no build-graph entry), writes selection as data, surfaces least-privilege `needs`, and keeps secrets by-name (§33, NFR-002/003). Deactivate ≠ uninstall (FR-014). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The self-improvement loop is `packages/runtime`; this feature's only writes are reviewable `ever.yml` diffs (consistent with the principle, but the loop is out of scope). |
| 11 | Stable, crawlable URLs | **PASS (scoped)** | NFR-010: `/plugins`, `/plugins/<name>` are stable routes in the 048 registry. Public crawl scope inherited from 019/048 (a local authenticated tool). [NEEDS CLARIFICATION — NFR-010.] |
| 12 | TypeScript first; one spec across languages | **PASS** | The shared module + page ship in the Apache-2.0 TypeScript framework repo; no Python/Rust scope, no contract fork. |

**Violations / gates:** No principle is violated. The single load-bearing discipline is Principle 1/§70.4 + NFR-006: activation/config MUST be expressed as `ever.yml` data diffs through the **one** shared `ever-yml.ts`-backed write path — never a second YAML writer, never code. Five genuine `[NEEDS CLARIFICATION]` items (below) are open questions routed to Governance, each with a shipped default behind a seam; none is a constitutional conflict.

## Project Structure

Real paths this feature creates in the `ever` monorepo. The shared module is extracted so CLI + platform consume one implementation.

```
packages/
  plugin-admin/                       # @ever-zero/plugin-admin — the shared, host-agnostic enumerator + write API (NEW)
    package.json                      # name "@ever-zero/plugin-admin"; deps: @ever-zero/kernel, @ever-zero/plugin (peer); no hosted dep, no plugin named
    contracts/
      installed-plugin.ts             # vendored copy of docs/specs/053/contracts/installed-plugin.ts (spec-contracts-are-vendored rule)
      plugin-admin.ts                 # vendored copy of docs/specs/053/contracts/plugin-admin.ts
    src/
      index.ts                        # the importable surface (describeProjectPlugins, the admin impl factory, the ref, types)
      describe.ts                     # describeProjectPlugins(root, selection, resolved?) → InstalledPlugin[]; assembles manifest + Selection + ResolvedRuntime
      classify.ts                     # category/kind inference (ever.category/kind first; else name-prefix + provides/contributes heuristic); library/docs flag — GUARDED: ever:null/empty ⇒ library/docs ONLY when ALSO no configSchema + no selectionKey/name-prefix match (FR-030); staticOnly never drives exclusion
      needs.ts                        # normalizeNeeds(manifest) → CanonicalNeeds (net/network, fs/filesystem, storage, per-leg publish)
      secrets.ts                      # secretDescriptorsFor(manifest) → SecretDescriptor[] (name + label/required/group/help; name-only fallback)
      selection-layers.ts             # consumes the kernel SELECTION_LAYERS registry; maps a plugin → its selectionKey + selectedForLayers
      admin/
        provider.ts                   # createLocalPluginAdmin(root): PluginAdminProvider over readEverYml/writeEverYml + ever-yml helpers
        enable.ts                     # enable(name, selection?): provider ⇒ setDeep(layer, name); extension ⇒ add extensions token (single-select vs accumulate)
        disable.ts                    # disable(name): clear provider layer winner / remove extensions token (deactivate ≠ uninstall)
        configure.ts                  # configure(name, options): validate vs configSchema (loadConfigSchema/validateOptions) BEFORE setDeep(plugins.<name>.options)
        restart.ts                    # RestartRequirement computation (reboot always; rebake when a render-affecting layer changed)
      tokens.ts                       # PluginAdminProviderRef = defineToken<PluginAdminProvider>('ever.plugin-admin')
    test/
      describe.test.ts                # fixtures of installed plugins → descriptors; no-exec; enabled-from-selection (not plugins:)
      classify.test.ts               # category/kind inference + library/docs exclusion
      needs.test.ts                   # net/network, fs/filesystem (both shapes), storage, publish-leg normalization
      secrets.test.ts                 # descriptor required/optional/group/publish-only
      admin-enable-disable.test.ts    # provider single-select replace; extension checkbox add/remove; deactivate ≠ uninstall
      admin-configure.test.ts         # schema validate-before-write; schemaless ⇒ unvalidated flag; reject invalid
      selection-layers.test.ts        # selectionKey resolution incl. the five cosmetic-mirror tokens (never mirror-derived)

packages/plugins/ui/
  src/
    render/
      render-plugins.ts               # the /plugins + /plugins/<name> projector(s): InstalledPlugin[] → RenderedView (category groups via `table`+`emptyText` first-run state, kind-driven toggles via `button-link`, schema form, secrets sub-form binding NAMES); status via the real `status-badge` ({status;label}) + tone `badge`; NO new node kind
    surface/
      plugins-page.ts                 # the /plugins (+ /plugins/<name>) DashboardPage descriptors — route + project(ctx) reading ctx.resolve(PluginAdminProviderRef); declares PluginAdminProviderRef as the page-data dep + nav:{ group:'Plugins', label:'Plugins' }
      register.ts                      # the feature plugin's register(reg): reg.get(UiSurfacePoint).add({ plugin, pages:[pluginsPage] }) — folded AFTER the built-ins into the 048 DashboardPageRegistry (FR-027); provides[PluginAdminProviderRef] = createLocalPluginAdmin(root) (creds-free default, FR-028)
  test/
    render-plugins.test.ts            # category grouping; provider single-select vs extension checkbox; no-iframe; secrets bind to NAMES only

packages/kernel/
  src/
    config/
      selection-layers.ts # SELECTION_LAYERS: the exported registry of selection-layer keys + their kind (provider|extension) + value domain (NEW)
    discovery/
      manifest.ts                     # ADDITIVE: EverManifest gains optional category/kind/selectionKey + secretDescriptors; validateManifest accepts them (improve-additively)
  # (the generic options bridge lands in apps/cli/src/kernel-bridge.ts — see Integration phase)

apps/cli/
  src/
    config/
      plugin-options.ts               # GENERIC pluginOptionsFromEverYml: plugins.<name>.options → pluginOptions[<name>] for EVERY plugin (extends eve-only threading) (NEW)
    commands/
      plugins.ts (or plugin-admin.ts) # OPTIONAL CLI parity verbs over @ever-zero/plugin-admin (0 plugin list/enable/disable/config) — additive to existing 0 add/remove/config

docs/specs/053-plugin-management/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    installed-plugin.ts               # the InstalledPlugin descriptor + manifest-enrichment + canonical needs + SecretDescriptor seam
    plugin-admin.ts                   # describeProjectPlugins + PluginAdminProvider + PluginAdminProviderRef + the generic options/selection-layer seams

# NOT created here (separate feature / separate repo — boundary made explicit):
#   platform/ (033)                       — the hosted plugin-admin console over @ever-zero/plugin-admin           OUT OF SCOPE
#   packages/plugins/ui 048 UiSurfacePoint/page-registry machinery                                            048 owns it
#   the secrets-provider value resolution                                                                     051 owns it
#   0 add / 0 remove package install/uninstall                                                                feature 001 owns it
```

Notes:
- The `ever-yml.ts` helpers are currently in `apps/cli/src/ever-yml.ts`. They are already pure + host-agnostic, so the write API reuses them; whether they relocate into `@ever-zero/plugin-admin` or a tiny shared package both consume is an open structuring choice (avoid a second copy — see the dependency note). The vendored `contracts/*` in `@ever-zero/plugin-admin` follow the "spec contracts are vendored, not imported" repo rule.
- `SELECTION_LAYERS` lives in `@ever-zero/kernel` (it is the kernel's own knowledge of which `ever.yml` keys are selection layers, GAP 5). The five cosmetic-mirror `*Ref` ids in `@ever-zero/plugin` are NEVER used to derive a selection key (GAP 8); `selection-layers.ts` resolves the key from `ever.selectionKey` first, then this registry.

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + §72.8/§73/§32/§33/§70.4/§75.3):

1. **Descriptor assembly** — exactly how `describeProjectPlugins` composes manifest (`DiscoveredPlugin`) + `Selection` + `ResolvedRuntime`, including the no-exec guarantee and the resolution-enrichment for code-declared `provides`/`contributes` (Edge Case 1). (Resolves a clarification.)
2. **`enabled` derivation** — deriving activation from `Selection`/`Registry` not the descriptive `plugins:` array (GAP 3); the provider-wins-one vs extension-accumulate distinction (§32) and how it maps to `selectedForLayers`.
3. **Selection-key source** — `ever.selectionKey` vs a kernel `SELECTION_LAYERS` registry; correctly handling the five cosmetic-mirror tokens (GAP 8) and the layer-key ≠ token-id rule. (Resolves a clarification.)
4. **Generic options block + bridge** — the canonical `plugins.<name>.options` location, the `eve:` back-compat alias, and generalizing the host bridge to thread every plugin's options into `pluginOptions[<name>]` validated against `configSchema` before load (GAP 4). (Resolves a clarification.)
5. **Manifest enrichment** — the additive `ever.category`/`ever.kind`/`ever.selectionKey` + `SecretDescriptor[]` fields, their inferred fallbacks, and backward-compatibility for the 43 plugins with none of them (census GAPs 1/4/5/6/7). 
6. **`needs` normalization** — the canonical shape reconciling `net`/`network`, `fs`/`filesystem` (both forms), `storage`, and per-leg `publish` needs (GAP 2).
7. **Write API over `ever-yml.ts`** — provider single-select replace vs extension add/remove; deactivate ≠ uninstall; the no-second-validator discipline; the `RestartRequirement`/no-hot-toggle contract (§75.3). (Resolves a clarification.)
8. **Dashboard page via 048** — contributing a built-in `DashboardPage` through `UiSurfacePoint`; composing rows/toggles/config-form/secrets-sub-form from the `DashboardNode` IR + 048 surface kinds; kind-driven affordance.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design finding or design §.

## Phase 1 — Design

- **`data-model.md`** — the entities as TS-ish interfaces + the on-disk `ever.yml` shapes: `InstalledPlugin`, the enriched `EverManifest` (`category`/`kind`/`selectionKey`/`secretDescriptors`), `CanonicalNeeds`, `SecretDescriptor`, `SelectionLayer`, the generic `plugins.<name>.options` block, `RestartRequirement`, and `PluginAdminProvider`, with validation rules (enabled-from-selection, secrets-never-in-YAML, additive-optional-manifest, deactivate≠uninstall, one-winner-per-provider-ref).
- **`contracts/`**:
  - `installed-plugin.ts` — the `InstalledPlugin` descriptor, the manifest-enrichment fields, `CanonicalNeeds`/`normalizeNeeds`, `SecretDescriptor`, `PluginKind`, `PluginCategory`, and the `SelectionLayer` shape.
  - `plugin-admin.ts` — `describeProjectPlugins`, `PluginAdminProvider` (`list`/`enable`/`disable`/`configure`), `PluginAdminProviderRef`, the generic-options-block + `pluginOptions` bridge seam, the `SELECTION_LAYERS` registry seam, and `RestartRequirement`.
- **`quickstart.md`** — how a developer exercises the feature once built: enumerate a fixture project's plugins, see `enabled`/`selectedForLayers` derived from selection, enable a deploy provider (single-select) and a protocol extension (checkbox), configure a plugin against its `configSchema`, observe the `plugins.<name>.options` diff and the `pluginOptions` threading, open the `/plugins` dashboard page grouped by category, bind a secret by name, and confirm the "requires re-boot" message.

## Complexity & Risks

- **The selection-key / cosmetic-mirror trap (the load-bearing one).** GAP 8: `@ever-zero/plugin`'s `runtime`/`layout`/`governance`/`materialize`/`channel` `*Ref` ids are NOT the tokens the kernel resolves, and the ever.yml selection-layer key ≠ token id. A naive "ref id → selection key" mapping is wrong for exactly these five seams. Mitigation: resolve the selection key from `ever.selectionKey` (when present) then a kernel-exported `SELECTION_LAYERS` registry; never derive it from a `@ever-zero/plugin` mirror id; a `selection-layers.test.ts` pins all five.
- **Under-reporting code-declared capabilities.** GAP 3: ~13 plugins declare `provides`/`contributes` only in code, so a static no-exec census under-reports them. Mitigation: manifest-first + resolution-enrichment from `ResolvedRuntime`/`Registry` when a boot result is supplied; mark `staticOnly` honestly so a host knows a census was manifest-only. The no-exec guarantee is preserved (enrichment reads the already-resolved registry, not the plugin module).
- **`needs` shape sprawl.** GAP 2: `net`/`network`, `fs`/`filesystem` (`string[]` and `{path,mode}[]`), `storage`, per-leg `publish`. Mitigation: one `normalizeNeeds` with exhaustive fixtures across all observed shapes; keep the raw `needs` alongside the canonical read for audit.
- **No second drifting validator.** NFR-006: the temptation is to re-implement selection/normalization on the platform side (033). Mitigation: ship the one `@ever-zero/plugin-admin` module; 033 imports it; a contract test asserts the platform path calls the shared enumerator.
- **No hot-toggle.** §75.3: resolution is decided once at boot. A user expects a live toggle. Mitigation: `enable`/`disable`/`configure` return a `RestartRequirement`; the dashboard shows a pending-restart state; never present a false live toggle (NFR-004).
- **The code-only-declaration selectability trap (an alignment-audit defect).** ≈13 plugins (`git-github`, `proto-rest`/`proto-mcp`/`proto-graphql`, …) declare `provides`/`contributes` only in CODE with an `ever: null`/empty manifest, so a pure-static no-exec census returns empty `provides`/`contributes` + `staticOnly: true` — and a naive `classifyKind` would mis-infer them as `library`/`docs` and WRONGLY drop them from the selectable list (FR-022). Mitigation (FR-030): `classifyKind` infers `library`/`docs` ONLY when an `ever: null`/empty manifest ALSO has no `configSchema` and no `selectionKey`/name-prefix match; a `staticOnly` descriptor NEVER drives enable/disable exclusion. The pure-static path is the unbooted/untrusted census; the local CLI/UI toggle path supplies a `ResolvedRuntime` (boot once) before computing selectability. `classify.test.ts` pins an `ever:null` proto-plugin staying selectable.
- **Blank-table / "not provisioned" first-run state (an alignment-audit defect).** A fresh project returns `describeProjectPlugins() === []`; a naive page renders a blank table or errors that the provider is "not provisioned" (the hosted-impl failure mode). Mitigation (FR-026/FR-028): the `/plugins` `table` carries the 048 `emptyText` ("No plugins installed — run `0 add <name>`.", matching 033 FR-025 / 048 FR-015); the creds-free local default `PluginAdminProviderRef` impl backs it with zero cloud creds; an unbound ref degrades to the same empty state (FR-029). `render-plugins.test.ts` asserts the empty state.
- **Eight genuine `[NEEDS CLARIFICATION]` items (alignment-audit fixes, routed to Governance; each with a shipped default behind a seam — see spec.md Clarifications):** code-declared capability enrichment (manifest-first+resolution-enriched); selection-key source (`ever.selectionKey`→`SELECTION_LAYERS`); canonical options-block location (`plugins.<name>.options` canonical, top-level alias); schemaless `configure` (write+`unvalidated`); re-boot/re-bake trigger ownership (`RestartRequirement`, host triggers); `/plugins` crawl scope (stable routes, public crawl out of scope); the `classifyKind` selectability-trap guard + `ResolvedRuntime`-for-selectability owner (classify-with-guard + boot-once); the `/plugins` first-run empty-state copy (048 `table.emptyText`).

## Progress

- [x] Spec read; all FR/NFR traced to the design findings + design §§ (§72.8/§73/§32/§33/§70.4/§75.3) and the design
- [x] Phase 0 research complete (`research.md`) — 8 decisions with rationale + alternatives
- [x] Constitution Check passed (Principles 1/8/9 explicitly honored; 3/5/6/11 in support; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `describeProjectPlugins` proven host-agnostic + no-exec; `enabled` derived from `Selection`/`Registry` not `plugins:`
- [x] Manifest enrichment additive + optional; `normalizeNeeds` covers all observed shapes; secret descriptors required/optional/group/publish
- [x] Write API thin over `ever-yml.ts` (no second writer); provider single-select replace vs extension accumulate; deactivate ≠ uninstall
- [x] Generic `plugins.<name>.options` → `pluginOptions[<name>]` bridge validated against `configSchema` before load (every plugin)
- [x] `/plugins` `DashboardPage` contributed via the 048 `UiSurfacePoint` from `register(reg)`, folded into the `DashboardPageRegistry` after built-ins with `nav:{group,label}`; `0 ui` routes it + `GET /_ever/api/v1/pages` lists it; composed from the IR (only real node kinds); no iframe; secrets by name only
- [x] Creds-free default `PluginAdminProviderRef` impl backs the local page; the page reads `ctx.resolve(PluginAdminProviderRef)` (048 `PageContext`), not `ctx.data`; a fresh project renders the 048 `table.emptyText` empty state, never "not provisioned" (FR-026/FR-028/FR-029)
- [x] `classifyKind` guards the code-only-declaration selectability trap; `staticOnly` never drives exclusion; toggle path boots once for a `ResolvedRuntime` (FR-022/FR-030)
- [x] One shared `@ever-zero/plugin-admin` consumed by CLI (+ the hosted platform later); no second drifting validator
- [x] Eight `[NEEDS CLARIFICATION]` items recorded with shipped defaults behind seams; routed to Governance
