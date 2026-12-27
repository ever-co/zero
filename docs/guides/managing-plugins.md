# Managing plugins — list, activate & configure per project

Ever Zero ships dozens of framework plugins — Git providers, runtimes, deploy targets, AI providers,
protocols, exporters, render kits. This guide covers the **plugin-management surface** (spec
`053-plugin-management`): seeing what is installed, what is *actually active*, and changing that —
always as a reviewable `ever.yml` data diff, never code.

## The census: what's installed vs what's active

```bash
0 plugin list
```

Lists every plugin discovered under the project's `node_modules` — **without executing any plugin
code** (the manifest read-before-execute contract). Each row carries:

- `category` — the grouping axis (`git`, `deploy`, `runtime`, `proto`, …);
- `kind` — the selectability axis: a **provider** (exactly one wins per layer), an **extension**
  (contributions accumulate), or a non-selectable `library`/`docs` package;
- `enabled` + `layers` — derived from the **selection surface** of `ever.yml`
  (`git:`, `deploy:`, `runtime:`, `extensions:`, …). The `plugins:` list records what is
  *installed*, never what is *active*;
- the canonical `needs` (network hosts, filesystem scopes, secret **names** — least privilege);
- `degraded` — a typed reason when the kernel contained the plugin at boot.

The same census backs the dashboard's **Plugins** page (`0 ui` → `/plugins`), grouped by category
with a single-select affordance for providers and checkboxes for extensions. A fresh project shows
an honest empty state — ``No plugins installed — run `0 add <name>`.``

## Activate / deactivate (≠ install / uninstall)

```bash
0 plugin enable @ever-zero/deploy-cloudflare   # provider: writes `deploy: cloudflare` — one wins per layer
0 plugin enable graphql                   # extension: adds a token to `extensions:` — accumulates
0 plugin disable @ever-zero/deploy-cloudflare  # clears the layer winner; the package stays installed
```

- Enabling a **provider** replaces the prior winner for that layer (reported back to you).
- Enabling an **extension** leaves every other enabled extension intact.
- `disable` edits the selection surface only — use `0 remove <name>` to actually uninstall.
- `library`/`docs` packages are refused with a typed `not-selectable` error.

**Changes apply on the next kernel boot.** Provider resolution is decided once at boot; there is
no hot-toggle. Every write reports whether a re-bake is also needed (render-affecting layers).

## Configure a plugin

```bash
0 plugin config @ever-zero/proto-mcp-apps --options '{"port":8080}'
```

Options land in the generic `plugins.<name>.options` block of `ever.yml` and are threaded into the
kernel's per-plugin options channel for **every** plugin uniformly. When the plugin ships a
`configSchema`, options are validated **before** anything is written — invalid options are rejected
with typed issues and nothing persists. A schemaless plugin's options are written but flagged
`unvalidated`. At boot the kernel re-validates each block before importing the module, so a
misconfigured plugin degrades alone — never a broken kernel.

Secrets never go in options: a secret-shaped **value** is refused. Bind secrets **by name**
(`0 secret set <NAME> <value>`; the manifest's secret descriptors drive the dashboard's form).

## For plugin authors: manifest enrichment (all optional)

Make your plugin legible to the census by enriching the `package.json` `"ever"` block:

```jsonc
{
  "ever": {
    "provides": ["ever.deploy"],
    "category": "deploy",            // the grouping axis
    "kind": "provider",              // provider | extension | library | docs
    "selectionKey": "deploy",        // which ever.yml key activates it
    "configSchema": "./ever.schema.json",
    "secretDescriptors": [           // names + form metadata — never a value
      { "name": "MY_API_TOKEN", "label": "API token", "required": true }
    ],
    "needs": { "net": ["api.example.com"], "secrets": ["MY_API_TOKEN"] }
  }
}
```

Every field is optional and inferred when absent; existing manifests stay valid unchanged.

See also: `docs/specs/053-plugin-management/` (the spec + quickstart), `0 add`/`0 remove`
(install/uninstall), `0 providers list` (the resolved-seam mirror), and the `@ever-zero/plugin-admin`
package README (the shared enumerator + write API both the CLI and a host consume).
