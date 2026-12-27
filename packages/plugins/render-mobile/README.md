# @ever-zero/render-mobile

The **OPT-IN mobile output renderer** for Ever Zero's `output: mobile` (spec **018-output-modes**,
**FR-006**, pragmatic-first). Ever Zero's default output stays inert HTML / Solid islands; mobile (the
Capacitor native-shell wrap) is opt-in.

## What it does

In `mobile` mode the page content **IS the inert web build** (FR-006). So this renderer **delegates**
the HTML lowering to kit-html's `site` web lowering (`createSiteRendererPlugin().lower`, which runs
the same `renderHtml` inert stack) — it never re-implements rendering — then **attaches a
`NativeShellArtifact { platform, webBuildRef }`** describing the Capacitor wrap of that web build:

```ts
const result = await mobileRendererPlugin.lower({ plan, route });
// result.html  → byte-identical to the kit-html `site` web build of the same plan
// result.shell → { platform: "android", webBuildRef: "ever-web-build:index@…" }
```

It fills kit-html's existing `RendererPlugin` contract for `mode: 'mobile'` — so it plugs into the
output-mode lowering **seam with NO core/kernel change**. kit-html resolves it from the renderer
registry once injected.

## Capacitor scaffold

`emitCapacitorScaffold(artifact)` (or `emitScaffoldForArtifact(result.shell)`) returns the
deterministic set of plain-text **files** a build step writes to package the web build into an
ios/android Capacitor project referencing `webBuildRef`:

- `capacitor.config.json` — `appId` / `appName` / `webDir`, plus the platform + `webBuildRef` it wraps
- `www/index.html` — an **inert** WebView wrapper (no `<iframe>`, no inline executable `<script>`) that
  carries a `data-ever-web-build` marker pointing at the wrapped build
- `www/EVER_MOBILE_README.md` — the finish-the-wrap instructions

## Scope (honest)

This package **stops at the scaffold + the artifact descriptor**. It does **not** run `npx cap add
ios/android`, does **not** compile a native binary, and pulls **no native toolchain** — a real
device/SDK is required (out of CI scope). To finish the wrap, a build step writes these files, copies
the web build into `www/`, then runs the Capacitor CLI (`npx cap add …`, `npx cap sync`).

## Honest maturity

Mobile-via-Capacitor-wrap is the **pragmatic first** mobile path, so the renderer reports
`maturity: "pragmatic-first"` (the truthful value `0 targets` surfaces) — not `first-class` (which
would overclaim a native renderer). First-class native ships behind the **same** renderer interface
as it hardens (FR-014).

## OSS-only default preserved

The default `0` boot (no injected renderer) stays inert-HTML / Solid and never loads this renderer or
any native toolchain. `mobile` only lowers through this renderer when the author selects it.

## Install

```sh
0 add render-mobile        # resolves to @ever-zero/render-mobile
```

Then name it in `ever.yml`:

```yaml
plugins:
  - "@ever-zero/render-mobile"
output: mobile
```

## Usage (programmatic)

```ts
import {
  createMobileRendererEverPlugin,
  createMobileRendererPlugin,
  emitScaffoldForArtifact,
} from "@ever-zero/render-mobile";
import { createKitHtmlPlugin } from "@ever-zero/kit-html";

// As a EverPlugin contributing on RenderKitPoint:
const plugin = createMobileRendererEverPlugin();

// Or inject the RendererPlugin straight into kit-html's registry:
const kit = createKitHtmlPlugin({ renderers: [createMobileRendererPlugin({ platform: "ios" })] });

// After lowering, emit the Capacitor scaffold files for the shell:
const { shell } = await createMobileRendererPlugin().lower({ plan, route });
if (shell) for (const file of emitScaffoldForArtifact(shell)) writeFile(file.path, file.content);
```
