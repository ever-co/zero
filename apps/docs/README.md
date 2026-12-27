# Ever Zero Documentation Site

This is the [Docusaurus 3](https://docusaurus.io/) documentation site for **Ever Zero — the AI-native web framework**. It is a workspace package (`ever-zero-docs`) inside the Ever Zero monorepo.

## Layout

- **App (this folder)** — `apps/docs/`
    - `docusaurus.config.ts` — site config (local search, optional Algolia/Sentry, Mermaid)
    - `sidebarsPlatform.ts` — sidebar configuration
    - `src/` — custom React pages, components, theme (navbar: the Ever Zero wordmark links to
      https://ever.co, the `/ zero` crumb to this site's root), CSS
    - `static/` — static assets (logo SVGs, favicon)
- **Docs content** — root `docs/`
    - All markdown files served by this site live here, NOT inside the app folder.
    - The Docusaurus `docs.path` is set to `../../docs/`.
    - `docs/specs/` (the 50 Spec Kit feature specs) is rendered under the collapsed "Specs" sidebar category.
    - `numberPrefixParser` is disabled so spec dirs like `001-plugin-kernel` keep their numeric prefixes in ids/routes.

## Local Development

All commands run from the **monorepo root** unless noted:

```bash
# From repo root — install once for the whole monorepo
pnpm install

# Run docs dev server (port 3000 by default)
pnpm dev:docs

# Build production bundle
pnpm build:docs

# Serve a built bundle
pnpm --filter ever-zero-docs serve

# Type-check
pnpm --filter ever-zero-docs typecheck
```

You can also `cd apps/docs` and run `pnpm dev`, `pnpm build`, etc. directly.

## Editing Docs

To add or edit a documentation page:

1. Edit/create the `.md` or `.mdx` file under the root `docs/` folder.
2. If it should appear in the sidebar, add an entry to `sidebarsPlatform.ts` (spec pages under `docs/specs/` are picked up automatically).
3. Internal links should use relative paths (e.g. `./getting-started.md`), not absolute `/docs/` prefixed paths.

## Environment Variables

| Variable                 | Required | Description                   |
| ------------------------ | -------- | ----------------------------- |
| `ALGOLIA_APP_ID`         | No       | Algolia search app ID         |
| `ALGOLIA_API_KEY`        | No       | Algolia search API key        |
| `ALGOLIA_INDEX_NAME`     | No       | Algolia index name            |
| `NEXT_PUBLIC_SENTRY_DNS` | No       | Sentry DSN for error tracking |

When Algolia env vars are unset, search falls back to `@easyops-cn/docusaurus-search-local`.
