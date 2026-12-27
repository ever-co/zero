/**
 * The concrete `RenderKit` lowering kit-html publishes for the no-iframe stack (§58, 019, 025).
 *
 * Feature 004-render-ir + 025-mcp-apps-projection. kit-html IS the default render kit (§58 "the two
 * layers"): Layer-2 `renderHtml` lowers the ONE IR plan to INERT HTML + island hook points. This
 * module wraps that real lowering into the small structural `RenderKit` shape that REUSERS of the
 * kit consume — most notably `@ever-zero/proto-mcp-apps`'s `emitBundle(plan, kit)`, whose `renderInertHtml`
 * hook was previously a `TODO(M-render-kit)` "day-0 fallback" awaiting exactly this concrete lowering.
 *
 * Why this lives here (and not in the proto plugin): the kit OWNS the renderer (§36 Table 18 "reuses
 * the render kit"; CON-001). The proto plugin must never re-implement a renderer — it REUSES the kit
 * through this seam. Publishing the kit's `RenderKit` from kit-html is what lets the reuser delegate
 * to the real no-iframe stack instead of an inline placeholder document.
 *
 * Invariants preserved (same ones `renderHtml` guarantees — see ../renderer/render-html):
 *   - NO iframe is ever produced (Constitution P6 / §9.4 *Scope*). The bundle is INERT.
 *   - No inline executable `<script>` carrying generated code; interactive nodes are declarative
 *     island HOOK POINTS only.
 *   - Deterministic for fixed input (byte-reproducible — FR-012/NFR-002): a fixed plan (+ optional
 *     fixed kit assets) yields identical HTML.
 *   - Host-agnostic (NFR-007): NO host-specific sandbox attribute / `Permissions-Policy` /
 *     display-mode is baked into the document — the foreign host applies those after it frames the
 *     bundle in its OWN sandbox. The only live surface after framing is the `ui/*` bridge the host
 *     boots; the document at rest does nothing.
 *
 * See Ever_Framework_Design.pdf §58/§36/§9.4; docs/specs/004-render-ir, 025-mcp-apps-projection.
 */

import type { UIPlan } from "../ir/ir-types.js";
import type { KitAssets } from "../renderer/kit-assets.js";
import { renderHtml } from "../renderer/render-html.js";

/**
 * The structural `RenderKit` a reuser of the kit consumes (§58; §36 "reuses the render kit").
 *
 * This is the PRODUCER side of the exact shape `@ever-zero/proto-mcp-apps` reads through
 * (its `RenderKit` seam, `types.ts`): an `id`/`version` for the determinism key plus the
 * `renderInertHtml` lowering. We type it locally (rather than importing the proto plugin's copy)
 * because the kit must NOT depend on a reuser — the kit is upstream. The shapes are intentionally
 * structurally aligned so `createRenderKit()` is directly assignable to the proto plugin's
 * `RenderKit` parameter (whose fields are all OPTIONAL) without a vendor edge: a producer with
 * REQUIRED `id`/`version`/`renderInertHtml` is assignable to a consumer that accepts them optional.
 *
 * NOTE: this PRODUCER deliberately keeps its three fields REQUIRED. The kit is the renderer owner
 * (§36/CON-001): a kit it hands a reuser MUST carry a real `renderInertHtml` lowering and an
 * `id`/`version` determinism key — there is no valid kit-html `RenderKit` missing them. Widening
 * them to optional (to mirror the reuser) would erase that guarantee, so we do not.
 *
 * TODO(M-core): @ever-zero/core does NOT yet export a `RenderKit` matching this shape, so the swap to
 *   `import type { RenderKit } from "@ever-zero/core"` is NOT yet possible — keeping the local declaration
 *   is the correct, non-breaking state. Precise structural gap (verified against
 *   packages/core/src/lifecycle/index.ts): core's render-side export is `RenderKitContribution`,
 *   a name-only registration shape `{ name?: string }` for the `RenderKitPoint`. It is the wrong
 *   contract here — it is MISSING all three load-bearing members this lowering producer requires:
 *   the `id`/`version` determinism key (FR-012) and the `renderInertHtml(plan) => string` no-iframe
 *   lowering (§58) reusers delegate to. Importing it would silently drop `renderInertHtml`, breaking
 *   every reuser that calls it. Resolve ONLY when 019/§58 publish a canonical `RenderKit` into
 *   `@ever-zero/core` that carries (at least) `renderInertHtml` plus `id`/`version`; then replace this
 *   local declaration with the import (no call-site changes — only the source of the type moves) and
 *   align the reuser's `TODO(M-core)` in `@ever-zero/proto-mcp-apps/src/types.ts` in the same pass.
 */
export interface RenderKit {
  /** Kit identifier (e.g. "kit-html") — part of a reuser's determinism key (FR-012). */
  readonly id: string;
  /** Kit version — part of a reuser's determinism key (FR-012). */
  readonly version: string;
  /**
   * Lower a plan to a self-contained INERT HTML document via the no-iframe stack (§58). The result
   * is a complete `<!doctype html>` document (not just a body fragment) so a reuser can hand it
   * straight to a host as a `text/html` resource. It is deterministic, iframe-free, and carries no
   * inline executable script. Reusers REUSE this — they never re-implement a renderer.
   */
  readonly renderInertHtml: (plan: UIPlan) => string;
}

/** The body-marker a host uses to boot the live `ui/*` bridge AFTER it frames the inert bundle. */
const UI_BRIDGE_BOOT = 'data-ever-ui-bridge="ext-apps"';

/**
 * Wrap the kit's inert body HTML into a complete, self-contained, host-agnostic inert document.
 *
 * The body comes from the real `renderHtml` no-iframe stack (escaped, island hook points, no
 * executable script). We add ONLY a minimal document scaffold + the `ui/*` bridge boot marker — no
 * sandbox attribute, no `Permissions-Policy`, no `<base>`, no `<script src>` to a foreign origin, no
 * inline executable script. The document is therefore inert at rest and host-agnostic (NFR-007); the
 * host applies its own CSP/sandbox when it frames the bundle.
 */
function wrapInertDocument(bodyHtml: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Ever Zero App</title>",
    "</head>",
    `<body ${UI_BRIDGE_BOOT}>`,
    `<div id="ever-app-root">${bodyHtml}</div>`,
    "</body>",
    "</html>",
  ].join("");
}

// ---------------------------------------------------------------------------
// Day-0 / bare-kit inert-DATA fallback — the kit-owned escape-hatch lowering (025)
// ---------------------------------------------------------------------------

/**
 * Recursively collect a stable, sorted key set so a `JSON.stringify` replacer-array produces
 * byte-identical output regardless of property INSERTION order at any depth (FR-012). A flat
 * `Object.keys(plan).sort()` only orders the TOP level; the plan's `meta`/`root` subtrees would still
 * serialise in insertion order. Walking the whole value fixes that. Pure + deterministic.
 */
function stableKeyOrder(value: unknown, acc: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) stableKeyOrder(item, acc);
    return;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      acc.add(key);
      stableKeyOrder((value as Record<string, unknown>)[key], acc);
    }
  }
}

/** Deterministically serialise a plan to a stable string (sorted key allow-list at every depth). */
function stablePlanString(plan: UIPlan): string {
  const keys = new Set<string>();
  stableKeyOrder(plan, keys);
  return JSON.stringify(plan, [...keys].sort());
}

/**
 * U+2028 / U+2029 line/paragraph separators. Built from an escaped pattern so this source file
 * carries no literal separator bytes. They are valid inside a JSON string but break a `<script>` body
 * in some legacy HTML parsers, so we escape them for defence-in-depth.
 */
// eslint-disable-next-line no-misleading-character-class
const JSON_LINE_SEPARATORS = new RegExp("[\\u2028\\u2029]", "g");

/**
 * Neutralise the characters that could let JSON DATA break out of an inert
 * `<script type="application/json">` block and become live markup: escape `<` and `>` (so a
 * `</script>` sequence can never close the data block early) and the U+2028/U+2029 separators, each
 * to a `\uXXXX` escape. The result is still valid JSON (the escapes decode back) but contains no
 * literal `<`/`>`/separator. Pure + deterministic (FR-012).
 */
function escapeForInertScript(json: string): string {
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(JSON_LINE_SEPARATORS, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** The id of the inert `<script type="application/json">` element that carries the day-0 plan data. */
export const KIT_HTML_INERT_PLAN_ID = "ever-app-plan" as const;

/**
 * The kit-owned DAY-0 / BARE-KIT inert-DATA fallback (residual 025, the `TODO(M-render-kit)` seam).
 *
 * This is the canonical "no render kit injected" lowering: a self-contained, host-agnostic, inert
 * document that carries the plan as inert JSON DATA (NOT executable code) in a non-executable
 * `<script type="application/json">`, plus the `ui/*` bridge boot marker. It ships NO `<script src>`
 * to a foreign origin and NO inline executable script, so the only live surface after a host frames
 * the bundle is the bridge it boots; the document at rest does nothing.
 *
 * Why it lives HERE (not in a reuser): the kit OWNS the renderer (§36 "reuses the render kit";
 * CON-001), so the kit publishes BOTH lowering producers — the full no-iframe render
 * ({@link createRenderKit}) AND this day-0 inert-data escape hatch — and a reuser (e.g.
 * `@ever-zero/proto-mcp-apps`'s `emitBundle`) DELEGATES to one of them rather than re-implementing any
 * renderer. A reuser may legitimately inject an id/version-only kit (e.g. to key a cache) before a
 * full lowering is bound; this producer is what that path emits.
 *
 * Deterministic for a fixed plan (byte-reproducible — FR-012/NFR-002). Distinct from
 * {@link createRenderKit}'s default `renderInertHtml` (which runs the FULL render stack): this is the
 * intentionally minimal, render-free placeholder. Both paths are kept; this one is purely additive.
 */
export function renderInertDataFallback(plan: UIPlan): string {
  const payload = escapeForInertScript(stablePlanString(plan));
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Ever Zero App</title>",
    "</head>",
    `<body ${UI_BRIDGE_BOOT}>`,
    '<div id="ever-app-root"></div>',
    `<script type="application/json" id="${KIT_HTML_INERT_PLAN_ID}">${payload}</script>`,
    "</body>",
    "</html>",
  ].join("");
}

/**
 * Which lowering a constructed `RenderKit`'s `renderInertHtml` uses (residual 025). Both paths are
 * kept; the default reproduces the prior behavior exactly:
 *   - `"render"`        — DEFAULT: the FULL no-iframe `renderHtml` stack (escaped body, island hook
 *                         points), wrapped as a self-contained inert document.
 *   - `"data-fallback"` — the kit-owned DAY-0 / BARE-KIT escape hatch ({@link renderInertDataFallback}):
 *                         a render-free, self-contained inert document carrying the plan as inert JSON
 *                         DATA. For the "no full render bound yet" path, surfaced through the SAME
 *                         `RenderKit` shape so a reuser delegates identically.
 */
export type RenderKitLowering = "render" | "data-fallback";

/** Options for constructing the kit's `RenderKit` (the identity + optional themed assets). */
export interface CreateRenderKitOptions {
  /** Override the kit id (default "kit-html"). */
  readonly id?: string;
  /** Override the kit version (default the package's {@link kitId} default "1.0.0"). */
  readonly version?: string;
  /**
   * Optional kit assets (inert stylesheets/theme) inlined into the bundle by `renderHtml`. Folding
   * these in here keeps the lowering pure: a reuser calls `renderInertHtml(plan)` with no extra args
   * and still gets the themed, deterministic output. (Ignored by the `"data-fallback"` lowering, which
   * is intentionally render-free.)
   */
  readonly assets?: KitAssets;
  /**
   * Which lowering `renderInertHtml` uses (default `"render"` — unchanged prior behavior). Set
   * `"data-fallback"` to build an escape-hatch kit whose `renderInertHtml` emits the kit-owned day-0
   * inert-DATA document instead of the full render stack — the canonical "no render kit injected"
   * path, now OWNED by the kit (CON-001) rather than re-implemented by a reuser. Additive.
   */
  readonly lowering?: RenderKitLowering;
}

/**
 * Build the concrete kit-html `RenderKit` — the no-iframe lowering reusers (e.g. `@ever-zero/proto-mcp-apps`)
 * delegate to. By default `renderInertHtml(plan)` runs the SAME `renderHtml` stack that produces the
 * human HTML, then wraps it as a self-contained inert document. Deterministic, iframe-free,
 * host-agnostic.
 *
 * This is the producer the `TODO(M-render-kit)` in `proto-mcp-apps/src/emit-bundle.ts` was waiting
 * for: inject `createRenderKit()` and the reuser's day-0 inline fallback is never taken for the
 * default kit — it always delegates to the real lowering.
 *
 * The `lowering: "data-fallback"` option (residual 025) builds the SAME `RenderKit` shape but routes
 * `renderInertHtml` through the kit-owned {@link renderInertDataFallback} escape hatch — so the day-0
 * "no full render bound" path is produced by the KIT (which owns the renderer) and surfaced through
 * the identical seam, never re-implemented downstream. Both lowering paths are kept; the default is
 * byte-identical to before.
 */
export function createRenderKit(options: CreateRenderKitOptions = {}): RenderKit {
  const id = options.id ?? "kit-html";
  const version = options.version ?? "1.0.0";
  const assets = options.assets;
  const lowering: RenderKitLowering = options.lowering ?? "render";
  return {
    id,
    version,
    renderInertHtml(plan: UIPlan): string {
      if (lowering === "data-fallback") {
        // Kit-owned day-0 escape hatch: render-free, inert-DATA document. Deterministic for fixed input.
        return renderInertDataFallback(plan);
      }
      // Real no-iframe stack: escaped, inert, island hook points only, deterministic for fixed input.
      const { html } = renderHtml(plan, assets);
      return wrapInertDocument(html);
    },
  };
}

/** The bridge boot marker, exported so reusers/tests can assert the inert document carries it. */
export const KIT_HTML_UI_BRIDGE_BOOT = UI_BRIDGE_BOOT;
