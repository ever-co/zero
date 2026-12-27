# @ever-zero/plugin-admin

The **one shared, host-agnostic plugin-management seam** (spec `docs/specs/053-plugin-management`):
makes a project's installed plugins **visible**, **activatable**, and **configurable** — for the CLI
(`0 plugin …`), the local dashboard (`/plugins`), and the hosted platform alike. There is exactly
one implementation of the census and the selection-write logic; no consumer re-implements it
(FR-025, NFR-006 — the "no second drifting validator" discipline).

## What it exports

### The enumerator (read)

- `describeProjectPlugins({ root, selection, resolved?, discovered? })` → `InstalledPlugin[]` — the
  **manifest-only, no-exec census** (§73.2 read-before-execute): assembled from the kernel's
  `discoverPlugins()` + the `Selection` view + an optional boot `ResolvedRuntime`. A plugin whose
  module throws on import is still listed — **no plugin code ever runs during a census**.
- `describeProjectPluginsSync(...)` — the synchronous twin (the dashboard's request path).
- `selectionFromDoc(doc)` — the one host-side reader building a kernel `Selection` from a parsed
  `ever.yml` (`providers:` map + recognized top-level layer keys + `extensions:` + the 051
  `secrets.provider:`). **`enabled` derives from selection, never from the descriptive `plugins:`
  array** (FR-003).
- Pure helpers: `normalizeNeeds` (the canonical `net|network` / `fs|filesystem` / `storage` /
  per-leg read, FR-012/FR-021), `secretDescriptorsFor` (051 `SecretDescriptor`s — **names only,
  never a value**), `classifyCategory` / `classifyKind` (with the FR-030 guard: an `ever: {}`
  code-only declarer is **never** mis-inferred `library`/`docs` while it has a config schema or a
  recognizable selection key/name prefix), `selectionKeyFor` (authored `ever.selectionKey` → the
  kernel `SELECTION_LAYERS` registry; **a cosmetic-mirror token id is never a key source**, GAP 8).

### The admin surface (write)

- `PluginAdminProviderRef = defineToken<PluginAdminProvider>('ever.plugin-admin')` — the swappable
  token (Principle 8). The creds-free local default is provided by `@ever-zero/plugin-ui`; a hosted impl
  replaces it behind the same ref without touching callers.
- `createLocalPluginAdmin({ root, resolved? })` — `list` / `enable` / `disable` / `configure` over
  the project's `ever.yml`, plus the sync `listSnapshot()` census seam:
  - `enable` (provider) writes the selection-layer key so **exactly one provider wins per ref**
    (§32), reporting any `replacedWinner`; `enable` (extension) **adds** a token to `extensions:`
    leaving the others intact; `library`/`docs` packages are refused (`not-selectable`).
  - `disable` clears activation **only** — deactivate ≠ uninstall (FR-014): the package stays in
    `node_modules` and the `plugins:` installed-list is untouched.
  - `configure` validates options against the plugin's `configSchema` **before** anything persists
    (invalid ⇒ a typed `PluginAdminError('invalid-options')`, nothing written); a schemaless plugin
    is written **and flagged** `unvalidated`; a secret-shaped **value** is refused
    (`secret-value-rejected`) — secrets bind **by name** (Principle 9).
  - Every write returns a `RestartRequirement` (`reboot: true` always; `rebake` when a
    render-affecting layer changed). **There is no hot-toggle** — resolution is decided once at
    boot (§75.3); the host applies changes on the next boot.

### The shared ever.yml helpers + the generic options bridge

- `readEverYml` / `writeEverYml` / `withPlugin` / `withoutPlugin` / `setDeep` / `withoutKey` /
  `withSecretRef` (high-entropy-literal guard in force) / `withPluginOptions` / `pluginsListOf` —
  the **one** pure edit path every host uses (`apps/cli/src/ever-yml.ts` delegates here). The
  `plugins:` key supports both the historical name **array** and the **map** form carrying the
  canonical `plugins.<name>.options` block.
- `pluginOptionsFromEverYml(config)` + `PLUGIN_OPTIONS_PATH(name)` — the generic bridge projecting
  `plugins.<name>.options` (and the top-level `<package-name>:` back-compat alias; canonical wins)
  into `KernelOptions.pluginOptions[<name>]` for **every** plugin. The kernel validates each block
  against the plugin's `configSchema` before import, so a misconfigured plugin degrades — never a
  broken kernel (FR-009/FR-017).

## Invariants (tested)

- No-exec census (a throw-on-import fixture is listed); `enabled` never derives from `plugins:`.
- One winner per provider layer; extensions accumulate; deactivate ≠ uninstall.
- Validate-before-write; nothing persists on invalid options; secrets by name only.
- `reboot: true` on every write — never a live toggle.
- A fresh project yields an honest `[]` (the dashboard renders the
  `` No plugins installed — run `0 add <name>`. `` empty state) — never "not provisioned".

## Consumers

- `apps/cli` — `0 plugin list|enable|disable|config` + the kernel-bridge options threading.
- `@ever-zero/plugin-ui` — the `/plugins` + `/plugins/<name>` dashboard pages
  (`ctx.resolve(PluginAdminProviderRef)`, 048 `PageContext` seam) and the creds-free default
  provider binding.
- The hosted platform (033) — imports this same package; it must never re-implement the census.
