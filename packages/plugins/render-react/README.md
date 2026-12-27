# @ever-zero/render-react

The **OPT-IN React renderer** for Ever Zero's `output: app` sub-mode `rsc` (specs **004-render-ir** +
**018-output-modes**). React is the *ecosystem* renderer — Ever Zero's default output stays inert
HTML / Solid islands; React (and the `app:rsc` sub-mode) is opt-in.

## What it does

It lowers the ONE IR (`UIPlan`) to a React element tree over the **same catalog vocabulary** as the
inert kit-html default (`Hero` / `Card` / `Button` / `List` / `Nav` / `Link` / …), then emits a
**deterministic, indexable HTML string** via `react-dom/server`'s `renderToStaticMarkup` — **no
hydration markers** (`data-reactroot`-free), so the output is crawlable and reproducible (NFR-001 /
NFR-004).

Every node carries the **same `data-ever-*` identity + island hook attributes** as the kit-html site
lowering (`data-ever-component`, `data-ever-node`, `data-ever-island` / `data-ever-hydrate` /
`data-ever-action` for plan-marked interactive nodes, every scalar prop as `data-prop-*`), so the
React projection is a **structural parity** of the default site render. Interactive nodes are
surfaced as **island refs only** (reusing kit-html's `synthesizeIslandModuleId` — the same
`ever-island:` seam the inert renderer + runtime key on); the rendered HTML never carries an inline
executable `<script>` and is **never** an `<iframe>` (Constitution P6). Hrefs flow through kit-html's
`safeHref` scheme guard, so a model can never inject an active scheme (`javascript:`).

It fills kit-html's existing `RendererPlugin` contract for `(mode: 'app', subMode: 'rsc')` — so it
plugs into the output-mode lowering **seam with NO core/kernel change**. kit-html resolves it from the
renderer registry once injected.

## Honest maturity

This is **React SSR-to-string** — it works, it's indexable, it's deterministic. It is **NOT** true
React Server Components (streaming RSC payloads / server-action wiring), which is **deferred to v2**.
The renderer therefore reports `maturity: "experimental"` and a description that says so, so
`0 targets` reads it back honestly rather than overclaiming `first-class`.

## OSS-only default preserved

`react` and `react-dom` are **OPTIONAL peer dependencies** (mirroring `@ever-zero/plugin-ui`). They are
loaded **lazily**, only when `lower()` actually runs, via a dynamic `import()`. The package installs
and loads **without them**; merely registering the plugin or reading its maturity never touches React.
The default `0` boot (no injected renderer) stays inert-HTML / Solid and never pulls React in.
Invoking `lower()` without the peers throws **one clear, typed `ReactRendererError`** (not a cryptic
`ERR_MODULE_NOT_FOUND`).

## Install

```sh
0 add render-react        # resolves to @ever-zero/render-react
0 add react react-dom     # the optional peers (only needed to actually ship app:rsc)
```

Then name it in `ever.yml`:

```yaml
plugins:
  - "@ever-zero/render-react"
output: app
# per-route or global:  app:rsc  → lowers through React
```

## Usage (programmatic)

```ts
import { createReactRendererEverPlugin, createReactRendererPlugin } from "@ever-zero/render-react";
import { createKitHtmlPlugin } from "@ever-zero/kit-html";

// As a EverPlugin contributing on RenderKitPoint:
const plugin = createReactRendererEverPlugin();

// Or inject the RendererPlugin straight into kit-html's registry:
const kit = createKitHtmlPlugin({ renderers: [createReactRendererPlugin()] });
```

A host can pass a custom React component map (`{ components }`) or href/text vocab (`{ walk }`) to
`createReactRendererPlugin`. Custom React components can spell `@ever-zero/plugin-ui`'s shared theme
(`cn()` + the CVA variant catalog) so a React-lowered render is theme-consistent with the Platform.

## Theme

The shared Apache-2.0 theme — the `@ever-zero/plugin-ui/theme` CVA token catalog + the portable `cn()` helper —
is available to host component overlays so a React render matches the Solid / HTML surfaces. The
built-in registry stays class-free for byte-stable identity parity with kit-html; opt into the theme
in a custom component map.
