# Quickstart — Plugin management — list, activate & configure plugins per project

This walkthrough exercises the feature once built. Every step maps to an acceptance scenario and a requirement, so it doubles as the manual acceptance script. The seam is host-agnostic: the same `@ever-zero/plugin-admin` calls the CLI uses here are what the SaaS console (033) drives.

> Prereq: an Ever Zero project with several `@ever-zero/*` plugins installed in `node_modules` (e.g. `@ever-zero/git-github`, `@ever-zero/deploy-node`, `@ever-zero/deploy-cloudflare`, `@ever-zero/proto-graphql`, `@ever-zero/proto-mcp-apps`) and an `ever.yml`. The optional dashboard (`@ever-zero/plugin-ui`, `0 add ui`) is installed for the UI steps. All steps run creds-free (no model key, no network) — secrets are referenced by NAME only.

## 1. Enumerate installed plugins (no-exec) (FR-001, FR-002 · scenario 1)

```bash
# CLI parity verb over @ever-zero/plugin-admin; or call describeProjectPlugins() programmatically.
0 plugin list --json
```

**Verify:**
- One descriptor per discovered plugin, assembled from each `package.json` `"ever"` block **without importing the plugin module** (a fixture plugin that throws on import still lists).
- Each row carries `name`, `category`, `kind`, `enabled`, `selectedForLayers`, `provides`, `contributes`, normalized `needs`, `secretDescriptors`, and (when booted) `grant`/`degraded`.

## 2. Confirm `enabled` derives from selection, not the installed-list (FR-003, FR-004 · scenario 2)

```bash
# @ever-zero/proto-graphql is in ever.yml `plugins:` but NOT in `extensions:` — so it is installed, not active.
0 plugin list --json | jq '.[] | select(.name=="@ever-zero/proto-graphql") | {enabled, selectedForLayers}'
```

**Verify:**
- `enabled: false`, `selectedForLayers: []` — activation comes from `Selection` + the resolved `Registry`, never the descriptive `plugins:` array (census GAP 3).
- A selected provider (e.g. `git: github`) shows `enabled: true`, `selectedForLayers: ["git"]`, `selectionKey: "git"`.

## 3. Enable a deploy provider — single-select (FR-005, FR-014 · scenario 3)

```bash
# deploy is provider-wins-one (kind: provider): selecting one REPLACES the prior winner.
0 plugin enable @ever-zero/deploy-cloudflare --layer deploy
```

**Verify:**
- `ever.yml` now has `deploy: cloudflare` (a reviewable data diff); any prior deploy winner is replaced and reported as `replacedWinner`.
- Exactly ONE deploy provider resolves at the next boot (§32). The package is **not** installed/removed — this only changes activation (deactivate ≠ uninstall).
- The result reports `restart.reboot: true` (and `rebake: true` if rendering is affected).

## 4. Enable a protocol extension — checkbox/accumulate (FR-006, FR-015 · scenario 4)

```bash
# proto-graphql is an accumulating extension (kind: extension): enabling ADDS to extensions:.
0 plugin enable @ever-zero/proto-graphql
```

**Verify:**
- `ever.yml` `extensions:` now includes `graphql`, leaving any other enabled extensions intact.
- Re-running `0 plugin list` shows `@ever-zero/proto-graphql` `enabled: true`, `selectedForLayers: ["extensions"]`.
- The affordance came from `kind` — provider (step 3) was single-select; extension (here) accumulates.

## 5. Configure a plugin against its schema (FR-007, FR-008, FR-016 · scenario 5)

```bash
# proto-mcp-apps ships a configSchema (ever.schema.json). Options validate BEFORE write.
# The shipped surface takes a single `--options '<json>'` string (apps/cli/src/commands/plugin.ts).
0 plugin config @ever-zero/proto-mcp-apps --options '{"delivery":"text","mutationApproval":"host","failClosedCsp":"deny"}'
# An invalid value is rejected, not written:
0 plugin config @ever-zero/proto-mcp-apps --options '{"failClosedCsp":"bogus"}'    # → ConfigureError(invalid-options)
```

**Verify:**
- A valid options object lands at `plugins."@ever-zero/proto-mcp-apps".options` in `ever.yml` (the canonical generic block).
- An invalid object throws `ConfigureError` with `reason: 'invalid-options'` and Standard-Schema-style `issues`; nothing is persisted.
- A schemaless plugin's options are written but the descriptor is flagged `unvalidated: true`.

## 6. Confirm the generic options bridge threads to the kernel (FR-009, FR-017 · scenario 6)

```bash
# Boot the kernel; the generic plugins.<name>.options block flows as pluginOptions[name],
# validated against the plugin's configSchema BEFORE the module is imported.
0 dev --check    # or any verb that boots the kernel
```

**Verify:**
- `pluginOptionsFromEverYml(ever.yml)` projects `plugins.<name>.options` → `pluginOptions[<name>]` for **every** plugin (not just `eve:`/`runtime.<x>`).
- A misconfigured options block degrades **only that one plugin** (it does not load) and the kernel still boots; `0 plugin list` shows that plugin's `degraded` reason.

## 7. Open the "Plugins / Integrations" dashboard page (FR-010, FR-018, FR-024 · scenario 7)

```bash
0 ui .            # then open /plugins in the dashboard
```

**Verify:**
- Plugins are grouped by `category` (Git, AI provider, Runtime, Deploy, Protocol, Export, …).
- Provider rows render a **single-select per layer**; extension rows render **checkboxes** — driven from `kind`, not hard-coded.
- The page was contributed through the 048 `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) from the feature plugin's `register(reg)`, folded into the `DashboardPageRegistry` **after** the built-ins with `nav: { group: 'Project', label: 'Plugins' }` (the shipped `plugins-page.ts` groups under `'Project'`, matching the sibling Deployments/Domains/Secrets/Sandbox pages) — the dashboard's route switch was not edited. `0 ui` **routes** `/plugins` and shows it in the nav; `GET /_ever/api/v1/pages` lists it.
- The page reads its data through the 048 `PageContext` seam — `ctx.resolve(PluginAdminProviderRef)` (the creds-free local default), not the whole-workspace `ctx.data`.
- The page composes from the typed `DashboardNode` IR using only catalog node kinds (the five 048 kinds + base kinds: list = `table`, status = the real `status-badge`, category/kind = `badge`, toggles = `button-link`); no iframe (the `assertNoIframe` guard holds).

```bash
# Fresh project (no @ever-zero/* plugins installed yet): the page shows an honest first-run empty state.
0 ui .            # then open /plugins
```

**Verify (empty/first-run):**
- When `describeProjectPlugins()` returns `[]`, the `/plugins` `table` shows the 048 `emptyText` **"No plugins installed — run `0 add <name>`."** — never a blank table, never a "not provisioned" error (FR-026/FR-028).

## 8. Configure + bind secrets in the UI — by name only (FR-011, FR-019 · scenario 8)

```bash
# In /plugins/<name>, the JSON-Schema-driven config form + a secrets sub-form render from the manifest.
# Binding a secret writes a by-NAME reference; the value resolves through the 051 secrets provider.
```

**Verify:**
- The config form is generated from the plugin's `configSchema`.
- The secrets sub-form lists each `secretDescriptor` with required/optional/group/help (e.g. `CF_API_TOKEN` required, `CF_ZONE_ANALYTICS_TOKEN` optional, `export-github`'s `GITHUB_TOKEN` shown as publish-only).
- Binding writes only a NAME into `ever.yml` `env:` (via `withSecretRef`); no secret value is displayed or written (a high-entropy literal is rejected).

## 9. Disable a plugin — deactivate, not uninstall (FR-014 · scenario 3/4 inverse)

```bash
0 plugin disable @ever-zero/proto-graphql
```

**Verify:**
- `ever.yml` `extensions:` no longer lists `graphql` (for a provider, its layer winner is cleared).
- The package **remains** in `node_modules` (deactivate ≠ uninstall — `0 remove` owns uninstall).

## 10. Confirm the re-boot requirement (no hot-toggle) (FR-020, NFR-004 · scenario 9)

```bash
0 plugin enable @ever-zero/deploy-node --layer deploy --json | jq '.restart'
```

**Verify:**
- Every write result carries `restart: { reboot: true, rebake: <bool>, reason: ... }`.
- The change is **not** live: it takes effect on the next kernel boot (and a re-bake where rendered output is affected). The surface never claims a live toggle (§75.3).

## 11. Confirm `needs` normalization + library/docs exclusion (FR-012, FR-021, FR-022 · scenarios 10, 11)

```bash
0 plugin list --json | jq '.[] | {name, kind, needs: .needs.network, secrets: .needs.secrets, legs: (.needs.legs|keys)}'
```

**Verify:**
- A plugin authored with `network:`/`filesystem:` reads identically to one authored with `net:`/`fs:` — one canonical `needs`.
- `export-github`/`export-openai` show their `publish` leg under `needs.legs` (secret required only on that leg).
- `@ever-zero/deploy-container`, `@ever-zero/export-core`, `@ever-zero/export-adapters`, `@ever-zero/catalog` appear with `kind: 'library'|'docs'`, carry **no** `selectionKey`, and are **excluded** from the enable/disable selectable list (but still enumerable).
- A code-only-declaring plugin with an `ever: null`/empty manifest (e.g. `@ever-zero/git-github`, `@ever-zero/proto-graphql`) is **NOT** mis-classified `library`/`docs` and **stays selectable** — the `classifyKind` guard (no `configSchema`/`selectionKey`/name-prefix match required for the `library`/`docs` inference) plus the booted `ResolvedRuntime` that enriches its `provides`/`contributes` keep it on the selectable list (FR-030).

```bash
# Prove the guard: list WITHOUT booting (staticOnly) vs WITH a ResolvedRuntime (selectable list).
0 plugin list --json | jq '.[] | select(.name=="@ever-zero/git-github") | {kind, staticOnly, enabled}'
```

**Verify (guard):**
- Even when its static manifest is `ever: null`, `@ever-zero/git-github` is `kind: 'provider'` (not `library`/`docs`) on the resolution-enriched selectable list; a `staticOnly` descriptor never drives its enable/disable exclusion.

## Acceptance trace

| Step | Scenario | Requirements |
|---|---|---|
| 1 | 1 | FR-001, FR-002, FR-013, NFR-003 |
| 2 | 2 | FR-003, FR-004 |
| 3 | 3 | FR-005, FR-014, NFR-001, FR-020 |
| 4 | 4 | FR-006, FR-015 |
| 5 | 5 | FR-007, FR-008, FR-016 |
| 6 | 6 | FR-009, FR-017 |
| 7 | 7, 12, 13, 14 | FR-010, FR-018, FR-024, FR-026, FR-027, FR-028, FR-029, NFR-008 |
| 8 | 8 | FR-011, FR-019, NFR-002 |
| 9 | 3/4 inverse | FR-014 |
| 10 | 9 | FR-020, NFR-004 |
| 11 | 10, 11, 15 | FR-012, FR-021, FR-022, FR-030 |
