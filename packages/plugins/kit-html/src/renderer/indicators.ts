/**
 * Inert render-status INDICATORS — the two governance affordances.
 *
 * Feature 029-self-healing-codegen (#3 budget-out) + 030-progressive-instant-home (partial-fail).
 * Two SUBTLE, OPTIONAL, CONFIG-GATED status markers the default HTML renderer MAY surface — and the
 * inert markup each emits:
 *
 *   A · "simplified view" (029 budget-out, Clarification #3): when the synthesis budget is exhausted
 *       before any heal attempt completes, the runtime serves the SAFE Tier-2 fallback render (it
 *       already does this). The kit also surfaces a SUBTLE "simplified view" indicator on
 *       that render. The runtime FLAGS it on the served plan (`UIPlan.meta.degraded === "simplified"`,
 *       stamped via @ever-zero/runtime `simplifiedViewMeta()`); this module renders a small inert badge.
 *
 *   B · "incomplete / still-generating" (030 partial-fail): when a background-generated route
 *       PARTIALLY fails, Ever Zero serves the skeleton + silently retries (kept). The kit adds
 *       an OPTIONAL "incomplete/still-generating" indicator on the incomplete block — DEFAULT a tiny
 *       ANIMATED `0` (the Ever Zero brand mark), REPLACEABLE via config. A block is flagged `_generating`
 *       (e.g. by `@ever-zero/plugin-self-building`'s `markStillGenerating`); this module renders the
 *       indicator on it. Default ON, replaceable markup, OFF ⇒ nothing rendered (the old behavior).
 *
 * INERT-OUTPUT INVARIANT (Constitution P6 / AbsoluteFloor.noIframeEver, §9.4 *Scope*): EVERY indicator
 * this module emits is pure inert HTML/CSS/SVG — NEVER a `<script>` carrying code, NEVER an `<iframe>`,
 * under ANY circumstance. The animated `0` is a CSS/SVG animation only (a `@keyframes` rule inlined in
 * an inert `<style>` + an inline SVG); nothing executes. All caller-supplied text/markup is treated as
 * UNTRUSTED — escaped through ./escape.ts before it reaches markup — so a replacement indicator can
 * carry no breakout, and the `</style>`/`</template>` close sequences in any inlined CSS are neutralized.
 *
 * Deterministic for fixed input (golden-snapshot determinism, NFR-001); dependency-free; creds-free.
 */

import { escapeAttr, escapeHtml } from "./escape.js";

// ---------------------------------------------------------------------------
// Decision A — the "simplified view" indicator (029 budget-out, #3)
// ---------------------------------------------------------------------------

/** The render-degradation kinds a served plan may be flagged with (mirrors runtime `RenderDegradation`). */
export type RenderDegradationKind = "simplified" | (string & {});

/**
 * Config for the SUBTLE "simplified view" indicator (029 budget-out). All OPTIONAL with sane defaults;
 * omitting the whole block renders the DEFAULT badge when (and only when) the served plan is flagged
 * degraded. Set `enabled: false` to suppress it entirely (silent — the prior behavior).
 */
export interface SimplifiedIndicatorConfig {
  /** Whether to render the indicator at all. DEFAULT `true`. `false` ⇒ nothing rendered (silent). */
  readonly enabled?: boolean;
  /**
   * The visible label text. DEFAULT {@link DEFAULT_SIMPLIFIED_LABEL} ("Simplified view"). Escaped —
   * untrusted input is safe. Kept short + unobtrusive by intent (it is a SUBTLE marker, not a banner).
   */
  readonly label?: string;
  /**
   * OPTIONAL replacement INERT markup for the whole indicator (a site swaps the default badge for its
   * own). When present it is used VERBATIM as the indicator body INSTEAD of the default badge —
   * neutralized for `</style>`/`</template>` breakout but otherwise emitted as given (the author owns
   * its inertness; it still rides inside the inert wrapper, never a script/iframe). Omit to use the
   * default badge built from {@link label}.
   */
  readonly markup?: string;
}

/** The default visible label for the "simplified view" indicator (Decision A). */
export const DEFAULT_SIMPLIFIED_LABEL = "Simplified view";

// ---------------------------------------------------------------------------
// Decision B — the "incomplete / still-generating" indicator (030 partial-fail)
// ---------------------------------------------------------------------------

/**
 * Config for the OPTIONAL "incomplete / still-generating" indicator (030 partial-fail). All OPTIONAL
 * with sane defaults; omitting the whole block renders the DEFAULT animated `0` on a flagged-incomplete
 * block. Set `enabled: false` to suppress it entirely (silent — the prior skeleton-only behavior).
 */
export interface GeneratingIndicatorConfig {
  /** Whether to render the indicator at all. DEFAULT `true`. `false` ⇒ nothing rendered (silent). */
  readonly enabled?: boolean;
  /**
   * OPTIONAL REPLACEMENT inert markup a site swaps in for the default animated `0` (the chosen
   * "replaceable" requirement). When present it is used VERBATIM as the indicator body INSTEAD of the
   * default `0` — neutralized for `</style>`/`</template>` breakout but otherwise emitted as given (the
   * author owns its inertness; it still rides inside the inert wrapper, NEVER a script/iframe). Omit to
   * use the default tiny animated `0`.
   */
  readonly markup?: string;
  /**
   * The accessible label announced for the indicator (an `aria-label` on the wrapper + the SVG title).
   * DEFAULT {@link DEFAULT_GENERATING_LABEL} ("Still generating"). Escaped — untrusted input is safe.
   */
  readonly label?: string;
}

/** The default accessible label for the "still generating" indicator (Decision B). */
export const DEFAULT_GENERATING_LABEL = "Still generating";

// ---------------------------------------------------------------------------
// Shared inert-markup helpers
// ---------------------------------------------------------------------------

/** Case/whitespace-insensitive `</style>` neutralizer so inlined CSS cannot close the style element. */
const STYLE_CLOSE_RE = /<\s*\/\s*style/gi;
/** Neutralizes a `</template>` (any case/spacing) inside replacement markup. */
const TEMPLATE_CLOSE_RE = /<\s*\/\s*template/gi;

/**
 * Neutralize the `</style>`/`</template>` close sequences in author-supplied replacement markup so it
 * cannot break out of an inert carriage. NOT a full sanitizer — a replacement indicator's inertness is
 * the author's responsibility (it rides inside the inert wrapper, never a script/iframe) — but this
 * closes the one breakout that would let it escape the kit's inert blocks.
 */
function neutralizeCloseSequences(markup: string): string {
  return String(markup).replace(STYLE_CLOSE_RE, "<\\/style").replace(TEMPLATE_CLOSE_RE, "<\\/template");
}

/**
 * The inline, inert CSS animation for the default `0` brand mark — a gentle pulse (opacity + scale).
 * Pure `@keyframes`; honours `prefers-reduced-motion` (the animation is disabled, the mark stays
 * visible) so it never forces motion on a user who opted out (a11y, Principle 11). The class is
 * namespaced so it cannot collide with author CSS. Inlined ONCE per indicator in an inert `<style>`.
 */
const GENERATING_ANIM_CSS =
  "@keyframes ever-gen-pulse{0%,100%{opacity:.45;transform:scale(.92)}50%{opacity:1;transform:scale(1)}}" +
  ".ever-gen-mark{animation:ever-gen-pulse 1.2s ease-in-out infinite;transform-origin:center}" +
  "@media (prefers-reduced-motion:reduce){.ever-gen-mark{animation:none}}";

/**
 * The DEFAULT "still generating" body: a tiny INERT, ANIMATED `0` (the Ever Zero brand mark) — an inline
 * `<svg>` ring + the digit, animated by the inert {@link GENERATING_ANIM_CSS} `<style>`. No script, no
 * iframe — a pure CSS/SVG animation. The `<title>` carries the accessible label. Deterministic markup.
 */
function defaultGeneratingMark(label: string): string {
  const safeLabel = escapeAttr(label);
  return (
    `<style data-ever-indicator-style>${GENERATING_ANIM_CSS}</style>` +
    `<svg class="ever-gen-mark" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" ` +
    `focusable="false" role="img"><title>${safeLabel}</title>` +
    `<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="2" ` +
    `stroke-dasharray="28 10" stroke-linecap="round"></circle></svg>`
  );
}

// ---------------------------------------------------------------------------
// Render entry points (consumed by ./render-html.ts)
// ---------------------------------------------------------------------------

/**
 * Render the SUBTLE "simplified view" indicator for a budget-out Tier-2 render (Decision A), or `""`
 * when it should not appear. Returns markup ONLY when the served plan is flagged degraded
 * (`degraded` truthy) AND the indicator is enabled (default on). The badge is an inert
 * `<aside data-ever-degraded="…" role="status">` carrying either the author's replacement markup or
 * the default text badge — never a script, never an iframe.
 *
 * @param degraded the plan's degradation marker (`UIPlan.meta.degraded`); falsy ⇒ no indicator.
 * @param config   the optional indicator config (default: enabled, default label).
 */
export function renderSimplifiedIndicator(
  degraded: RenderDegradationKind | undefined | false,
  config?: SimplifiedIndicatorConfig,
): string {
  if (!degraded) return ""; // not a degraded render → nothing to flag.
  if (config?.enabled === false) return ""; // explicitly disabled → silent.
  const kind = escapeAttr(String(degraded));
  const body =
    config?.markup !== undefined
      ? neutralizeCloseSequences(config.markup)
      : `<span data-ever-degraded-label>${escapeHtml(config?.label ?? DEFAULT_SIMPLIFIED_LABEL)}</span>`;
  // role="status" + a polite live region: announced subtly to AT without stealing focus. Inert.
  return (
    `<aside data-ever-degraded="${kind}" data-ever-indicator="simplified" role="status" ` +
    `aria-live="polite">${body}</aside>`
  );
}

/**
 * Render the OPTIONAL "incomplete / still-generating" indicator for a flagged-incomplete block
 * (Decision B), or `""` when it should not appear. Returns markup ONLY when the block is flagged
 * (`generating` true) AND the indicator is enabled (default on). The body is either the author's
 * replacement markup or the DEFAULT tiny ANIMATED `0` — a pure inert CSS/SVG animation, never a
 * script, never an iframe. OFF ⇒ `""` (silent — the prior skeleton-only behavior).
 *
 * @param generating whether the block is flagged still-generating (`UINode._generating`).
 * @param config     the optional indicator config (default: enabled, animated `0`, default label).
 */
export function renderGeneratingIndicator(
  generating: boolean | undefined,
  config?: GeneratingIndicatorConfig,
): string {
  if (!generating) return ""; // not flagged incomplete → nothing rendered.
  if (config?.enabled === false) return ""; // explicitly disabled → silent (old behavior).
  const label = config?.label ?? DEFAULT_GENERATING_LABEL;
  const body =
    config?.markup !== undefined ? neutralizeCloseSequences(config.markup) : defaultGeneratingMark(label);
  // role="status" + aria-label so AT announces the in-progress state; aria-busy marks the live region.
  return (
    `<span data-ever-generating="true" data-ever-indicator="generating" role="status" ` +
    `aria-live="polite" aria-busy="true" aria-label="${escapeAttr(label)}">${body}</span>`
  );
}
