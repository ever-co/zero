/**
 * render-targets — resolve the OPT-IN renderer plugins an author DECLARED in ever.yml `plugins:` and
 * surface them to BOTH `0 targets` (enumeration) and `0 dev`/serve (lowering), so an opt-in render
 * target the user added (`0 add render-react` / `0 add render-mobile`) is actually visible AND usable
 * through the `0` binary — closing the W7 caveat (004/018 FR-009/FR-013/FR-014).
 *
 * THE GAP THIS FILLS: `0 targets` and the dev server previously only knew the kit-html DEFAULT
 * renderer registry (`site` + `app:islands`). The ever.yml-declared opt-in renderers
 * (`@ever-zero/render-react` → `app:rsc`, `@ever-zero/render-mobile` → `mobile`) registered against kit-html's
 * registry only when a host explicitly wired them — never from the `0` binary reading ever.yml. This
 * module is the missing bridge: it reads ever.yml `plugins:`, resolves each declared name through
 * `@ever-zero/catalog` to its real `@ever-zero/*` package, dynamically imports it, runs its `EverPlugin.register`
 * against a tiny CAPTURE registrar to collect the `RenderKitContribution`s it announces on the
 * `RenderKitPoint`, and reads the carried `RendererPlugin`s back out via each plugin's
 * `collectRenderKitRenderers` (the same helper kit-html's host assembly uses).
 *
 * ADDITIVE + OSS-only-default-preserving (Constitution P8): a project that declares NO renderer plugins
 * yields an EMPTY renderer list ⇒ `0 targets` enumerates the default registry byte-identically and the
 * dev server renders byte-identically. Loading a renderer plugin NEVER resolves React / native peers
 * (those load lazily only when `lower()` runs), so the default boot stays inert-HTML/Solid and a missing
 * optional peer never breaks `0 targets` / `0 dev`. Resolution is BEST-EFFORT: a renderer package that
 * is declared but not installed (or fails to import) is skipped (warned to stderr), never fatal — the
 * binary still serves the default targets.
 *
 * CREDS-FREE: pure local module resolution + import; no model, no kernel boot, no network.
 */

import {
  createKitHtmlEngine,
  defaultCatalog,
  type KitHtmlBoundEngine,
  type RendererPlugin,
} from "@ever-zero/kit-html";
import { RenderKitPoint, type Registrar } from "@ever-zero/plugin";
import type { EverPlugin } from "@ever-zero/plugin";
import { resolveCatalogPackage } from "@ever-zero/catalog";
import type { EverYml } from "./ever-yml.js";

/**
 * A structural view of one declared output-mode selection (mirrors the runtime's `OutputModeConfig`
 * without importing it). `subMode` rides along for the `app:rsc` form.
 */
export interface ResolvedOutputMode {
  readonly mode: string;
  readonly subMode?: string;
}

/** A best-effort warn sink (defaults to a guarded `console.warn`); side-effect-only, never throws. */
export interface RenderTargetsLogger {
  warn(message: string): void;
}

/**
 * The shape a renderer-kit plugin package must export for this module to read its renderers back: a
 * `collectRenderKitRenderers(contributions)` helper (both `@ever-zero/render-react` and
 * `@ever-zero/render-mobile` export it from their package root). Read structurally — no static dependency.
 */
interface RenderKitPluginModule {
  collectRenderKitRenderers?: (
    contributions: readonly { name?: string }[],
  ) => RendererPlugin[];
  [key: string]: unknown;
}

/** Type guard: a value is a {@link EverPlugin} (has a string `name` and an optional `register`). */
function isEverPlugin(value: unknown): value is EverPlugin {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

/**
 * A minimal CAPTURE {@link Registrar}: a plugin's `register(reg)` adds its `RenderKitContribution`s to
 * the `RenderKitPoint`; this registrar records exactly those (and ignores every other point, so a
 * plugin that also contributes elsewhere does not error). The recorded contributions are then read by
 * the package's own `collectRenderKitRenderers` to extract the carried {@link RendererPlugin}s.
 */
function captureRenderKitContributions(plugin: EverPlugin): { name?: string }[] {
  const contributions: { name?: string }[] = [];
  const registrar: Registrar = {
    get<T>(point: { id: string }) {
      // Only the render-kit point carries renderers; everything else accumulates into a black hole so
      // a plugin that registers on several points (defensive) never throws here.
      const isRenderKit = point.id === (RenderKitPoint as unknown as { id: string }).id;
      return {
        add(item: T): void {
          if (isRenderKit) contributions.push(item as unknown as { name?: string });
        },
      };
    },
  };
  plugin.register?.(registrar);
  return contributions;
}

/**
 * Resolve a declared plugin NAME (e.g. `render-react`, `@ever-zero/render-mobile`) to its REAL package
 * specifier via the catalog, falling back to the name itself when the catalog does not own it (a
 * scoped/community package is passed through unchanged — mirrors the CLI's `0 add` pass-through rule).
 */
function packageSpecifierFor(name: string): string {
  return resolveCatalogPackage(name) ?? name;
}

/**
 * The curated set of catalog package specifiers KNOWN to ship a renderer-kit plugin. We only attempt
 * to import + harvest renderers from these (so an unrelated declared plugin — e.g. `@ever-zero/proto-rest`
 * — is never imported here). New renderer packages are added to the catalog AND this set together.
 */
const RENDERER_PACKAGES: ReadonlySet<string> = new Set([
  "@ever-zero/render-react",
  "@ever-zero/render-mobile",
]);

/**
 * Collect every {@link RendererPlugin} declared by the ever.yml `plugins:` list, in declaration order
 * (deterministic). For each declared name that resolves to a KNOWN renderer package, the module is
 * dynamically imported, its `EverPlugin` export's `register` is run against a capture registrar, and
 * its own `collectRenderKitRenderers` reads the carried renderers back out. A package that is declared
 * but not installed / fails to import / exports no plugin is SKIPPED (warned), never fatal.
 *
 * ADDITIVE: a project with no declared renderer plugins returns an EMPTY array, so every caller stays
 * byte-identical to before (the default registry / dev render). OSS-only default preserved — importing
 * the plugin never resolves React / native peers (lazy in `lower()`).
 */
export async function collectDeclaredRenderers(
  config: EverYml,
  logger: RenderTargetsLogger = guardedConsole(),
): Promise<RendererPlugin[]> {
  const declared = config && Array.isArray(config.plugins) ? config.plugins : [];
  const renderers: RendererPlugin[] = [];
  for (const name of declared) {
    if (typeof name !== "string") continue;
    const spec = packageSpecifierFor(name);
    if (!RENDERER_PACKAGES.has(spec)) continue; // not a renderer plugin — nothing to harvest.
    let mod: RenderKitPluginModule;
    try {
      mod = (await import(spec)) as RenderKitPluginModule;
    } catch (err) {
      logger.warn(
        `[0 targets] declared renderer plugin "${name}" (${spec}) is not installed or failed to import ` +
          `— skipping (run \`0 add ${name}\` to install it). ${(err as Error).message}`,
      );
      continue;
    }
    // Find the EverPlugin export (named, e.g. reactRendererEverPlugin / mobileRendererEverPlugin, or a
    // default export) so we can run its register to harvest the RenderKitContributions.
    const plugin = pickEverPlugin(mod);
    const collect = mod.collectRenderKitRenderers;
    if (!plugin || typeof collect !== "function") {
      logger.warn(
        `[0 targets] renderer package "${spec}" did not export a EverPlugin + collectRenderKitRenderers ` +
          `pair — skipping (its render targets will not be available).`,
      );
      continue;
    }
    const contributions = captureRenderKitContributions(plugin);
    for (const r of collect(contributions)) renderers.push(r);
  }
  return renderers;
}

/** Pick the first {@link EverPlugin}-shaped export from a renderer module (default or named). */
function pickEverPlugin(mod: RenderKitPluginModule): EverPlugin | undefined {
  const dflt = (mod as { default?: unknown }).default;
  if (isEverPlugin(dflt)) return dflt;
  for (const value of Object.values(mod)) {
    if (isEverPlugin(value) && typeof (value as EverPlugin).register === "function") return value;
  }
  return undefined;
}

/**
 * Parse the author's ever.yml `output:` setting into a {@link ResolvedOutputMode}, supporting BOTH the
 * compact STRING form (`output: site` / `output: app` / `output: app:rsc` / `output: mobile`) and the
 * structured OBJECT form (`output: { mode: app, subMode: rsc }`). Returns `undefined` when no `output:`
 * is declared (the greenfield default — the caller keeps its byte-identical default lowering). An
 * unrecognized value also returns `undefined` (the caller falls back safely — never throws).
 */
export function parseOutputMode(config: EverYml): ResolvedOutputMode | undefined {
  if (!config) return undefined;
  const raw = (config as { output?: unknown }).output;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return undefined;
    // Compact `mode:subMode` form (`app:rsc`). A bare `app`/`site`/`mobile` has no sub-mode.
    const [mode, subMode] = trimmed.split(":");
    if (!mode) return undefined;
    return subMode ? { mode, subMode } : { mode };
  }
  if (typeof raw === "object") {
    const obj = raw as { mode?: unknown; subMode?: unknown };
    if (typeof obj.mode !== "string" || obj.mode.length === 0) return undefined;
    return typeof obj.subMode === "string" && obj.subMode.length > 0
      ? { mode: obj.mode, subMode: obj.subMode }
      : { mode: obj.mode };
  }
  return undefined;
}

/**
 * The serve-time render hook the dev server uses to lower a route through the author's declared
 * `output:` mode + opt-in renderers (004/018 FR-010): build the kit-html bound engine with the
 * collected {@link RendererPlugin}s injected against its registry, then lower a core `PlanNode` for the
 * resolved (mode, subMode) to an HTML string. `lowerPlanToHtml` returns the rendered HTML, or
 * `undefined` when the engine declines (no renderer for the mode — the caller keeps its inert default).
 */
export interface OutputModeRenderHook {
  /** The resolved output mode this hook serves (informational; surfaced on `0 dev --json`). */
  readonly mode: ResolvedOutputMode;
  /** Lower a core PlanNode through the declared mode's renderer → HTML, or `undefined` if it declines. */
  lowerPlanToHtml(plan: unknown): Promise<string | undefined>;
}

/**
 * Build a {@link OutputModeRenderHook} for the author's declared `output:` mode + opt-in renderers, or
 * `undefined` when there is nothing to do (no `output:`, or it resolves to the bare `site` default with
 * no declared renderers — so the dev server keeps its byte-identical default lowering). The hook drives
 * the SAME kit-html output-mode engine a real boot binds (createKitHtmlEngine), so `output: app:rsc`
 * serves the React lowering and `output: mobile` serves the mobile shell's web build through the `0`
 * binary. ADDITIVE: only constructed when an opt-in mode is declared.
 *
 * The bound engine warns-on-fallback when a declared mode has NO registered renderer (kit-html's
 * onUnshippedMode), and `lowerPlanToHtml` returns `undefined` in that case so the caller falls back to
 * the inert default — honest, never a hard failure (018 FR-014, NFR-001).
 */
export async function buildOutputModeRenderHook(
  config: EverYml,
  logger: RenderTargetsLogger = guardedConsole(),
): Promise<OutputModeRenderHook | undefined> {
  const mode = parseOutputMode(config);
  if (!mode) return undefined;
  // The bare `site` default with no opt-in renderers is exactly the dev server's existing inert path —
  // skip the engine so that case stays byte-identical (the whole point of the additive guarantee).
  const renderers = await collectDeclaredRenderers(config, logger);
  if (mode.mode === "site" && renderers.length === 0) return undefined;

  const engine: KitHtmlBoundEngine = createKitHtmlEngine(defaultCatalog, {
    renderers,
    logger,
  });

  return {
    mode,
    async lowerPlanToHtml(plan: unknown): Promise<string | undefined> {
      // The runtime audience for a human page request; the engine lowers HTML for this audience and
      // declines (→ undefined) for a mode with no renderer, so the caller keeps its inert default.
      const lowered = engine.lower(
        { ir: plan },
        "human-html",
        mode.mode,
        mode.subMode,
      );
      const projection = await Promise.resolve(lowered);
      if (!projection) return undefined;
      return await streamToString(projection.body);
    },
  };
}

/** Drain a projection's byte stream to a UTF-8 string (the dev server serves a string body). */
async function streamToString(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  // Read every chunk; the kit projection is a single-chunk stream but we drain defensively.
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return new TextDecoder().decode(merged);
}

/** A guarded `console.warn` sink: best-effort, never throws (a broken console must not break a verb). */
function guardedConsole(): RenderTargetsLogger {
  return {
    warn(message: string): void {
      try {
        // eslint-disable-next-line no-console
        console.warn(message);
      } catch {
        /* a broken console sink must never escalate into a verb failure. */
      }
    },
  };
}
