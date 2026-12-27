/**
 * @ever-zero/proto-mcp-apps — emit the self-contained, inert HTML bundle (FR-003, §58, §9.4 *Scope*).
 *
 * This is a THIN LOWERING, not a new renderer/IR (§36 Table 18 "reuses the render kit"). It REUSES
 * the injected render kit + the no-iframe stack (server-side execution, signal islands, CSP +
 * Trusted Types, Shadow-DOM encapsulation) to lower the SAME plan that produces the human HTML into
 * a self-contained, INERT bundle whose ONLY live surface after the host frames it is the standard
 * `ui/*` JSON-RPC-over-postMessage bridge.
 *
 * The bundle is HOST-AGNOSTIC (NFR-007): it bakes in NO host-specific sandbox / Permissions-Policy /
 * display-mode assumptions — per-host application is the host's job. It is byte-reproducible for a
 * fixed plan + kit (FR-012): the same plan through the same kit yields identical HTML.
 *
 * Spec: FR-001, FR-003, FR-012, FR-015, NFR-007. Design: §36, §58, §9.4 *Scope*.
 */

import type { RenderKit, UIPlan } from './types.js';
import { assertNoIframe } from './no-iframe-guard.js';

/** The boot tag for the live `ui/*` bridge. Inert at rest; activated by the host AFTER framing. */
const UI_BRIDGE_BOOT = 'data-mcp-ui-bridge="ext-apps"';

/**
 * Recursively collect a stable, sorted key order for an arbitrary value so `JSON.stringify`'s
 * replacer-array trick produces byte-identical output regardless of property INSERTION order at any
 * depth (FR-012). A flat `Object.keys(plan).sort()` only orders the TOP level — the plan's `meta`
 * and `root` subtrees would still serialise in insertion order. Walking the whole value fixes that.
 */
function stableKeyOrder(value: unknown, acc: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) stableKeyOrder(item, acc);
    return;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      acc.add(key);
      stableKeyOrder((value as Record<string, unknown>)[key], acc);
    }
  }
}

/**
 * Deterministically serialise a plan to a stable string for the fallback bundle. JSON with a sorted
 * key allow-list (collected at every depth) so two projections of the same plan are byte-identical
 * regardless of property iteration order at any level (FR-012). Used only by the day-0 fallback.
 */
function stablePlanString(plan: UIPlan): string {
  const keys = new Set<string>();
  stableKeyOrder(plan, keys);
  return JSON.stringify(plan, [...keys].sort());
}

/**
 * Matches the U+2028 / U+2029 line/paragraph separators. Built from an escaped string so this source
 * file carries no literal separator bytes. They are valid inside a JSON string but break a `<script>`
 * body in some legacy HTML parsers, so we escape them for defence-in-depth.
 */
// eslint-disable-next-line no-misleading-character-class
const JSON_LINE_SEPARATORS = new RegExp('[\\u2028\\u2029]', 'g');

/**
 * Neutralise the characters that could let JSON DATA break out of an inert
 * `<script type="application/json">` block and become live markup. We escape `<` and `>` (so a
 * `</script>` sequence can never close the data block early) and the U+2028/U+2029 line separators,
 * each to a `\uXXXX` escape. The result is still valid JSON — the escapes decode back to the original
 * characters — but contains no literal `<`/`>`/separator. Deterministic, a pure function (FR-012).
 */
function escapeForInertScript(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(JSON_LINE_SEPARATORS, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * Lower a plan to a self-contained INERT HTML document.
 *
 * PRODUCTION path: the injected render kit's `renderInertHtml` IS the no-iframe stack output (§58) —
 * we use it verbatim. The concrete producer is `@ever-zero/kit-html`'s `createRenderKit()` (it wraps the
 * real `renderHtml` no-iframe lowering); wire the projection with that kit and this branch always
 * wins. (§36 "reuses the render kit"; CON-001 — the plugin never re-implements a renderer.)
 *
 * DAY-0 / BARE-KIT fallback: when a kit omits `renderInertHtml` (a bare kit, or a test stub), we emit
 * a minimal, deterministic, self-contained inert document carrying the plan as inert DATA (not code)
 * + the `ui/*` bridge boot marker. This is NOT a renderer — it is a safe, valid, inert placeholder so
 * the projection never throws on a partial kit and never ships executable code (cf. llms-txt's
 * schema-derived default). It stays as a permanent seam: a reuser may legitimately inject an
 * id/version-only `RenderKit` (e.g. to key a cache) before its lowering is bound.
 *
 * Resolved (was TODO(M-render-kit)): the concrete `RenderKit` lowering now EXISTS — `@ever-zero/kit-html`
 * exports `createRenderKit()`. The remaining `TODO(M-core)` is purely the type SOURCE moving into
 * `@ever-zero/core`; the runtime behaviour here is complete (delegate-if-present, inert-fallback-if-not).
 */
function lowerToInertHtml(plan: UIPlan, kit: RenderKit): string {
  if (typeof kit.renderInertHtml === 'function') {
    return kit.renderInertHtml(plan);
  }

  // Day-0 / bare-kit inert fallback: a self-contained document. The plan is inlined as inert JSON in
  // a non-executable <script type="application/json"> (data, not code) — there is NO <script src> to
  // a foreign origin and NO inline executable script, so the only live surface after the host frames
  // the bundle is the `ui/*` bridge it boots. Host-agnostic: no sandbox/Permissions-Policy baked in.
  const payload = escapeForInertScript(stablePlanString(plan));

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>MCP App</title>',
    '</head>',
    `<body ${UI_BRIDGE_BOOT}>`,
    '<div id="mcp-app-root"></div>',
    `<script type="application/json" id="mcp-app-plan">${payload}</script>`,
    '</body>',
    '</html>',
  ].join('');
}

/** The emitted bundle delivery modes (mirrors `ever.schema.json#delivery`). */
export type Delivery = 'text' | 'blob';

/** The emitted bundle: the inert HTML carried inline (`text`) or base64 (`blob`) — exactly one. */
export type EmittedBundle = { readonly text: string } | { readonly blob: string };

/** Base64-encode a UTF-8 string deterministically (Node Buffer; runtime-agnostic via globalThis). */
function toBase64(html: string): string {
  // Node ≥ 24 has Buffer; this is deterministic for fixed input (FR-012).
  return Buffer.from(html, 'utf8').toString('base64');
}

/**
 * Emit the inert bundle for a plan. Reuses the render kit (§58), asserts the output is iframe-free
 * (FR-015, NFR-001) and self-contained, and returns it in the requested delivery mode. Deterministic
 * for a fixed plan + kit (FR-012).
 */
export function emitBundle(plan: UIPlan, kit: RenderKit, delivery: Delivery = 'text'): EmittedBundle {
  const html = lowerToInertHtml(plan, kit);

  // Ever Zero emits NO iframe into any surface it controls — the host frames the inert bundle (FR-015).
  assertNoIframe(html, 'the emitted ui:// bundle');

  return delivery === 'blob' ? { blob: toBase64(html) } : { text: html };
}

/** Predicate used by tests/guards: the bundle is self-contained (no `<script src>` to a foreign origin). */
export function isSelfContained(html: string): boolean {
  // Reject any <script src=...> (a self-contained bundle inlines everything). Inert data scripts
  // (`<script type="application/json">`) carry no `src` and are fine.
  return !/<\s*script\b[^>]*\bsrc\s*=/i.test(html);
}
