/**
 * The default HTML renderer: lower the one IR plan to INERT HTML (FR-009, FR-011, NFR-005).
 *
 * Feature 004-render-ir + 016-policy-gate. Invariants this module enforces:
 *   - NO iframes on the HUMAN surface, ever (Constitution P6 / AbsoluteFloor.noIframeEver / §9.4
 *     *Scope*). We emit semantic elements only; an `<iframe>` is never produced. (The no-iframe rule
 *     is scoped to the markup Ever Zero renders into a browser it controls. The MCP-Apps agent projection
 *     — ../projection/mcp-apps — REUSES this inert renderer to emit a self-contained bundle that a
 *     FOREIGN host frames in its OWN sandbox; that host's iframe is the host's trust boundary, not
 *     Ever Zero's. This module never produces it.)
 *   - Inert by default: no `<script>` carrying generated code. Interactive nodes become island
 *     HOOK POINTS — `<element data-ever-island data-ever-hydrate="..." data-ever-node="...">` —
 *     that a separately-loaded, policy-gated runtime hydrates (Solid signal islands). The markup
 *     itself does not execute (FR-011, §9.4).
 *   - All model-derived text passes through escape.ts (the single sanitization choke point).
 *   - Deterministic for fixed input (golden-snapshot determinism, NFR-001).
 *
 * Component-to-tag mapping is a PER-COMPONENT TEMPLATE REGISTRY (the catalog still defines WHICH
 * components exist; this registry defines HOW each lowers to inert markup). Distinct catalog
 * components lower to distinct, semantically appropriate inert HTML — a `Button` becomes an
 * `<button>` hook point, a `Hero` a `<header>` with an `<h1>`, a `Card` an `<article>`, a `List`/`Nav`
 * a `<ul>`/`<nav>` whose item children become `<li>`, etc. Every template still emits the SAME inert
 * carriage the generic lowering did — the `data-ever-component` / `data-ever-node` identity, every
 * scalar prop as an escaped `data-prop-*` attribute, the island `data-ever-*` hook attributes for
 * marked nodes, and escaped text / {@link safeHref}-gated links — so per-component shape is purely
 * additive: still inert, still escaped, still island-hookable, never an iframe. Components without a
 * registered template fall back to the GENERIC `<section data-ever-component="Name">` lowering, so the
 * renderer stays catalog-portable (an unknown component never breaks the render). Authors can extend
 * or override the registry via {@link RenderHtmlOptions.templates} without forking the renderer.
 *
 * Hardening (this revision): href selection is deterministic (a fixed priority order rather than
 * object-key insertion order); the `<style>` injection neutralizes the closing tag case/whitespace
 * insensitively (`</ style >`); and {@link RenderHtmlOptions} adds a configurable href/text prop
 * vocabulary, a per-component template overlay, plus a defensive max-depth guard — all default to the
 * prior behavior (omitting them renders exactly as before for any unregistered component).
 */

import type { UINode, UIPlan } from "../ir/ir-types.js";
import { hasInteractivity } from "../ir/ir-types.js";
import { escapeAttr, escapeHtml, safeHref } from "./escape.js";
import type { KitAssets } from "./kit-assets.js";
import {
  renderGeneratingIndicator,
  renderSimplifiedIndicator,
  type GeneratingIndicatorConfig,
  type SimplifiedIndicatorConfig,
} from "./indicators.js";

/** The result of lowering: the inert HTML + the island hook ids that need hydration (FR-011). */
export interface RenderHtmlResult {
  readonly html: string;
  /** Stable ids of nodes marked interactive — the ONLY nodes a hydration runtime touches. */
  readonly hydrate: readonly string[];
}

/** Props conventionally treated as hrefs (rendered via {@link safeHref}, never active schemes). */
const DEFAULT_HREF_PROPS: readonly string[] = ["href", "url", "to", "link"];
/** Props conventionally treated as the node's visible text. */
const DEFAULT_TEXT_PROPS: readonly string[] = ["title", "heading", "label", "text", "subtitle", "name"];

/**
 * The largest node depth the renderer will descend before it stops recursing (a defensive bound on a
 * pathologically deep plan). The default is generous; reaching it truncates deeper children rather
 * than overflowing the stack. A well-formed plan never approaches it, so the default is unobservable.
 */
const DEFAULT_MAX_DEPTH = 1000;

/** Optional rendering knobs. All default to the prior behavior — omitting them changes nothing. */
export interface RenderHtmlOptions {
  /** Prop names treated as hrefs, in PRIORITY order (first present wins). Default: href/url/to/link. */
  readonly hrefProps?: readonly string[];
  /** Prop names treated as visible text, in priority order. Default: title/heading/label/text/subtitle/name. */
  readonly textProps?: readonly string[];
  /** Defensive maximum recursion depth (default {@link DEFAULT_MAX_DEPTH}). */
  readonly maxDepth?: number;
  /**
   * Per-component template OVERLAY merged over (and able to override) {@link DEFAULT_TEMPLATES}.
   * Keyed by catalog component name. A component with no entry here AND none in the built-in registry
   * falls back to the generic `<section>` lowering. Use this to teach the renderer a host catalog's
   * components without forking it. Additive: omitting it uses the built-in registry alone.
   */
  readonly templates?: Readonly<Record<string, ComponentTemplate>>;
  /**
   * Shadow-DOM ENCAPSULATION of the generated markup + styles (016 FR-014, Acceptance-9). DEFAULT
   * `"none"` → BYTE-IDENTICAL to the prior output (no shadow root) so crawlability + every golden
   * snapshot are preserved. When `"shadow"`, the root + the kit `<style>` are wrapped in a DECLARATIVE
   * shadow DOM — `<div data-ever-root><template shadowrootmode="open">…style+body…</template>…inert
   * light-DOM body…</div>` — so the generated styles are SCOPED to the component subtree (no leak in or
   * out) while an inert light-DOM copy of the body is ALSO emitted OUTSIDE the template so a no-DSD
   * browser AND a search crawler still see indexable content (NFR-006). Still inert, still escaped,
   * NEVER an `<iframe>` (Constitution P6). Default-on-vs-opt-in is the hardening-config decision
   * the mechanism ships default-off and a policy/`ever.yml` toggle selects it.
   */
  readonly encapsulate?: EncapsulationMode;
  /**
   * OPTIONAL crawlable structured data (schema.org JSON-LD) to emit on the CANONICAL render
   * (033-jobs-site-example FR-019, NFR-007, §24.5). One or more JSON-LD objects (each a plain
   * `@type`-bearing record built from GROUNDED fields — e.g. a `JobPosting`) are serialized into a
   * single inert `<script type="application/ld+json">` inside the render root, deterministically
   * (object insertion order preserved). The serialized JSON is hardened so a `<`/`</script>` (or a
   * `<!--`/U+2028/U+2029) in any string value can never break out of the script element. This is the
   * crawler/anon canonical-render surface ONLY — a personalized render MUST omit it (NFR-007); the
   * caller decides whether to pass it. Additive: omitting it emits no script and renders as before.
   */
  readonly structuredData?: StructuredData | readonly StructuredData[];
  /**
   * Config for the SUBTLE "simplified view" indicator (029 budget-out).
   * The indicator appears ONLY when the served plan is FLAGGED degraded (`plan.meta.degraded` truthy —
   * the runtime stamps `"simplified"` on a budget-exhausted Tier-2 fallback) AND this is enabled
   * (DEFAULT on). Set `{ enabled: false }` to suppress it entirely (silent). Replace the default badge
   * via `markup`, or relabel via `label`. Inert (no script, no iframe). Omit ⇒ default badge when
   * degraded, nothing when not — so a non-degraded render is byte-identical to before.
   */
  readonly simplifiedIndicator?: SimplifiedIndicatorConfig;
  /**
   * Config for the OPTIONAL "incomplete / still-generating" indicator (030 partial-fail) rendered on a block FLAGGED `_generating`. DEFAULT ON, rendering a tiny ANIMATED `0`
   * (the Ever Zero brand mark) — REPLACEABLE via `markup`, relabel via `label`. Set `{ enabled: false }` to
   * suppress it entirely (silent — the prior skeleton-only behavior). Inert CSS/SVG only (no script, no
   * iframe). Omit ⇒ the animated `0` on a flagged block, nothing on an unflagged one — so a plan with no
   * `_generating` node is byte-identical to before.
   */
  readonly generatingIndicator?: GeneratingIndicatorConfig;
}

/**
 * A single schema.org JSON-LD record. A plain JSON object that MUST carry an `@type` (e.g.
 * `"JobPosting"`); the remaining fields are the grounded values (never fabricated — the caller
 * builds it from the record it grounded). Values are serialized verbatim (then breakout-hardened).
 */
export interface StructuredData {
  readonly "@type": string;
  readonly [key: string]: unknown;
}

/** Whether to wrap the render in a declarative shadow root (`"shadow"`) or not (`"none"`, default). */
export type EncapsulationMode = "none" | "shadow";

interface ResolvedOptions {
  readonly hrefProps: readonly string[];
  readonly textProps: readonly string[];
  readonly maxDepth: number;
  readonly templates: Readonly<Record<string, ComponentTemplate>>;
  readonly encapsulate: EncapsulationMode;
  readonly structuredData: readonly StructuredData[];
  /** Config for the budget-out "simplified view" indicator (029, Decision A). Undefined ⇒ defaults. */
  readonly simplifiedIndicator?: SimplifiedIndicatorConfig;
  /** Config for the partial-fail "still generating" indicator (030, Decision B). Undefined ⇒ defaults. */
  readonly generatingIndicator?: GeneratingIndicatorConfig;
}

function resolveOptions(options?: RenderHtmlOptions): ResolvedOptions {
  // The caller's overlay wins over the built-ins; the built-ins win over the generic fallback (which
  // is applied at lookup time for any name in neither map). Spread order keeps it deterministic.
  const templates = options?.templates
    ? { ...DEFAULT_TEMPLATES, ...options.templates }
    : DEFAULT_TEMPLATES;
  // Normalize the optional structured data to an array (a single object or a list, or none).
  const sd = options?.structuredData;
  const structuredData: readonly StructuredData[] =
    sd === undefined ? [] : Array.isArray(sd) ? sd : [sd as StructuredData];
  return {
    hrefProps: options?.hrefProps ?? DEFAULT_HREF_PROPS,
    textProps: options?.textProps ?? DEFAULT_TEXT_PROPS,
    maxDepth: options?.maxDepth ?? DEFAULT_MAX_DEPTH,
    templates,
    encapsulate: options?.encapsulate ?? "none",
    structuredData,
    simplifiedIndicator: options?.simplifiedIndicator,
    generatingIndicator: options?.generatingIndicator,
  };
}

/** Lower a whole plan to inert HTML + the list of island hook ids (FR-011, FR-013). */
export function renderHtml(
  plan: UIPlan,
  assets?: KitAssets,
  options?: RenderHtmlOptions,
): RenderHtmlResult {
  const opts = resolveOptions(options);
  const hydrate: string[] = [];
  const body = renderNode(plan.root, [0], hydrate, opts, 0);
  // Consume the FULL kit-asset surface (kit-assets.ts:14-20), not just `styles` (gap #5):
  //   - theme  → CSS custom properties in the inert <style> (the renderer "consumes theme + styles");
  //   - styles → inlined as inert <style> (no external fetch);
  //   - snippets → injected as inert markup the kit themes around the plan body;
  //   - effects → surfaced as INERT, policy-gated hydration HOOKS (never an executing <script>).
  const styleBlock = renderStyles(assets);
  const snippetsBlock = renderSnippets(assets);
  const effectsBlock = renderEffects(assets);
  // Crawlable JSON-LD (033 FR-019): an inert <script type="application/ld+json"> (or "" when none).
  const structuredDataBlock = renderStructuredData(opts.structuredData);
  // 029 budget-out (Decision A): the SUBTLE "simplified view" indicator — present ONLY when the served
  // plan is FLAGGED degraded (`meta.degraded`, the runtime stamps `"simplified"` on a budget-exhausted
  // Tier-2 fallback) AND the indicator is enabled (default on). Inert (no script, no iframe); "" otherwise
  // so a non-degraded render is byte-identical to before.
  const simplifiedBlock = renderSimplifiedIndicator(plan.meta?.degraded, opts.simplifiedIndicator);
  const rootAttrs = `data-ever-root data-catalog="${escapeAttr(
    plan.catalogId,
  )}" data-catalog-version="${escapeAttr(plan.catalogVersion)}"`;
  // The inert inner carriage (degraded-indicator → snippets → body → effects). The simplified-view
  // marker leads as a subtle top status; with no degradation it is "" so the order is unchanged.
  const inner = `${simplifiedBlock}${snippetsBlock}${body}${effectsBlock}`;

  if (opts.encapsulate === "shadow") {
    // DECLARATIVE shadow DOM (016 FR-014): the kit `<style>` + the inner carriage are SCOPED inside a
    // `<template shadowrootmode="open">` so generated styles cannot leak in or out. The browser attaches
    // the shadow root at parse time and the template content is NOT in the light DOM — so we ALSO emit an
    // inert light-DOM copy of the BODY (snippets/body/effects, sans the scoped <style>) outside the
    // template, marked `data-ever-light-dom`, so a no-DSD browser AND a search crawler still see indexable
    // content (NFR-006). The body is fully escaped, so a literal `</template>` from model text is already
    // `&lt;/template&gt;` and cannot break out of the shadow template (defense-in-depth: the <style>/
    // snippet/effect carriages already neutralize their own close sequences).
    const shadow = `<template shadowrootmode="open">${styleBlock}${inner}</template>`;
    const lightDom = `<div data-ever-light-dom hidden>${inner}</div>`;
    // The JSON-LD rides in the LIGHT DOM, OUTSIDE the shadow template, so a crawler still indexes it
    // even though the styled body is encapsulated (033 NFR-007 + 016 NFR-006 together). "" when absent.
    const html = `<div ${rootAttrs} data-ever-encapsulated="shadow">${shadow}${lightDom}${structuredDataBlock}</div>`;
    return { html, hydrate };
  }

  // DEFAULT ("none"): byte-identical to the prior output — the <style> precedes the root <div>, no
  // shadow root, no light-DOM copy. With no structuredData the block is "", so every existing golden
  // snapshot is unchanged; with it, the inert JSON-LD <script> trails the body inside the root.
  const html = `${styleBlock}<div ${rootAttrs}>${inner}${structuredDataBlock}</div>`;
  return { html, hydrate };
}

/** Render one node (and its subtree) to inert markup. `path` yields a stable node id. */
function renderNode(
  node: UINode,
  path: number[],
  hydrate: string[],
  opts: ResolvedOptions,
  depth: number,
): string {
  const nodeId = path.join("-");
  const interactive = !!node.interactivity && node.interactivity.length > 0;
  if (interactive) hydrate.push(nodeId);

  // --- Shared inert carriage (identical for EVERY component, registered or generic) ---------------
  // The per-component template chooses the wrapper element + how content is presented, but it never
  // owns the identity/island/prop attributes or the child markup: those are computed here so the
  // inert contract (data-ever-* identity, island hook points, escaped data-prop-*, escaped children)
  // holds uniformly across templates and the generic fallback.
  const attrs: string[] = [
    `data-ever-component="${escapeAttr(node.component)}"`,
    `data-ever-node="${escapeAttr(nodeId)}"`,
  ];
  if (node._partial) attrs.push(`data-ever-partial="true"`);
  // 030 partial-fail (Decision B): mark a block whose generation has not yet COMPLETED (still being
  // retried in the background) so the optional inert "still-generating" indicator can attach. Pure data
  // attribute — inert; unset ⇒ never added (byte-identical to before).
  if (node._generating) attrs.push(`data-ever-generating="true"`);
  if (interactive) {
    // Island HOOK POINT — declarative, inert. A policy-gated runtime hydrates these; the markup
    // itself never executes and is NEVER an iframe (Constitution P6).
    const kinds = (node.interactivity ?? []).map((m) => m.kind).join(" ");
    attrs.push(`data-ever-island`);
    attrs.push(`data-ever-hydrate="${escapeAttr(kinds)}"`);
    const action = (node.interactivity ?? []).find((m) => m.action)?.action;
    if (action) attrs.push(`data-ever-action="${escapeAttr(action)}"`);
  }

  // Inert prop carriage: every scalar prop is exposed as an escaped data-* attribute for hydration
  // to read (the wrapper carries these regardless of the chosen template).
  for (const [key, value] of Object.entries(node.props).sort(([a], [b]) => a.localeCompare(b))) {
    if (isScalar(value)) {
      attrs.push(`data-prop-${escapeAttr(toKebab(key))}="${escapeAttr(String(value))}"`);
    }
  }

  // The recognized visible text + safe link, pre-escaped/-gated. Templates compose these into their
  // own semantic shape (a heading, a label, a list item …) but never bypass the escaping/safeHref.
  const text = pickText(node.props, opts.textProps);
  const href = pickHref(node.props, opts.hrefProps);
  const children: string[] = [];
  if (depth < opts.maxDepth) {
    for (const [i, child] of (node.children ?? []).entries()) {
      children.push(renderNode(child, [...path, i], hydrate, opts, depth + 1));
    }
  }

  const ctx: TemplateContext = {
    component: node.component,
    attrs,
    interactive,
    partial: !!node._partial,
    generating: !!node._generating,
    text,
    safeText: text === undefined ? undefined : escapeHtml(text),
    href,
    safeHrefValue: href === undefined ? undefined : safeHref(href),
    children,
  };

  // OWN-property lookup only: a component named like an inherited Object key ("constructor",
  // "toString", "__proto__") can never resolve to a prototype member and be invoked as a template —
  // it falls through to the generic lowering (belt-and-suspenders; the catalog already bounds names).
  const registered = Object.prototype.hasOwnProperty.call(opts.templates, node.component)
    ? opts.templates[node.component]
    : undefined;
  const template = registered ?? genericTemplate;
  const rendered = template(ctx);

  // 030 partial-fail (Decision B): when this block is flagged still-generating, append the OPTIONAL
  // inert indicator (default a tiny animated `0`) as a SIBLING right after the block's element — so it
  // never disturbs the component's own semantic content (a list's `<li>`s, a button's label) and is
  // uniform across every template. "" when unflagged or disabled, so the output is unchanged in that
  // case. Inert CSS/SVG only — never a script, never an iframe.
  const generatingBlock = renderGeneratingIndicator(node._generating, opts.generatingIndicator);
  return generatingBlock === "" ? rendered : `${rendered}${generatingBlock}`;
}

// ---------------------------------------------------------------------------
// Per-component template registry (H1) — distinct components → distinct inert markup
// ---------------------------------------------------------------------------

/**
 * The pre-computed, already-inert pieces a {@link ComponentTemplate} composes. A template chooses the
 * wrapper element and how the recognized content is laid out; it MUST NOT re-derive or unescape these
 * values (they are the single sanitization choke point's output), and the wrapper element MUST carry
 * `attrs` so the node keeps its `data-ever-*` identity + island hook points. Templates are pure and
 * deterministic for a fixed context (golden-snapshot determinism, NFR-001) and never emit `<iframe>`
 * or executable `<script>`.
 */
export interface TemplateContext {
  /** The catalog component name (already validated against the catalog upstream). */
  readonly component: string;
  /** The shared wrapper attributes (identity + island + data-prop-*). Join with a space. */
  readonly attrs: readonly string[];
  /** True iff the node is a hydration island hook point. */
  readonly interactive: boolean;
  /** True iff the node is a streaming partial. */
  readonly partial: boolean;
  /**
   * True iff the node is flagged INCOMPLETE / still-generating (030 partial-fail) — a block whose
   * background generation has not yet completed and is being retried. Provided for symmetry with
   * {@link partial}; the renderer attaches the optional inert "still-generating" indicator as a sibling
   * after the block, so a template need not act on this itself.
   */
  readonly generating: boolean;
  /** The recognized visible text, RAW (use {@link safeText} for markup). */
  readonly text?: string;
  /** The recognized visible text, already HTML-escaped — safe to inline into element bodies. */
  readonly safeText?: string;
  /** The recognized href, RAW (use {@link safeHrefValue} for an attribute). */
  readonly href?: string;
  /** The recognized href, already passed through {@link safeHref} — safe for a double-quoted attr. */
  readonly safeHrefValue?: string;
  /** The already-rendered inert markup of each child node, in order. */
  readonly children: readonly string[];
}

/** Lowers one node to inert HTML given its pre-escaped {@link TemplateContext}. */
export type ComponentTemplate = (ctx: TemplateContext) => string;

/** `attrs` joined for splicing into the opening tag (always non-empty: identity attrs exist). */
function openAttrs(ctx: TemplateContext): string {
  return ctx.attrs.join(" ");
}

/** The conventional inert text span — the same `<span data-ever-text>` the generic lowering emits. */
function textSpan(ctx: TemplateContext): string {
  return ctx.safeText !== undefined ? `<span data-ever-text>${ctx.safeText}</span>` : "";
}

/** The conventional inert, safeHref-gated link — the same `<a data-ever-link>` the generic emits. */
function linkAnchor(ctx: TemplateContext): string {
  return ctx.safeHrefValue !== undefined
    ? `<a data-ever-link href="${ctx.safeHrefValue}">${escapeHtml(ctx.href)}</a>`
    : "";
}

/** Text + link + children, in the generic order — the default inner-content composition. */
function genericInner(ctx: TemplateContext): string {
  return textSpan(ctx) + linkAnchor(ctx) + ctx.children.join("");
}

/**
 * The catalog-portable fallback: the historical `<section data-ever-component="Name">` lowering,
 * byte-identical to the pre-registry behavior for any component lacking a registered template.
 */
const genericTemplate: ComponentTemplate = (ctx) =>
  `<section ${openAttrs(ctx)}>${genericInner(ctx)}</section>`;

/** Build a template that wraps {@link genericInner} (text→span, link→anchor, children) in `tag`. */
function semanticWrapper(tag: string): ComponentTemplate {
  return (ctx) => `<${tag} ${openAttrs(ctx)}>${genericInner(ctx)}</${tag}>`;
}

/** A heading-led template: visible text becomes a real heading element, then link + children. */
function headingTemplate(wrapperTag: string, headingTag: string): ComponentTemplate {
  return (ctx) => {
    const heading = ctx.safeText !== undefined
      ? `<${headingTag} data-ever-text>${ctx.safeText}</${headingTag}>`
      : "";
    return `<${wrapperTag} ${openAttrs(ctx)}>${heading}${linkAnchor(ctx)}${ctx.children.join("")}</${wrapperTag}>`;
  };
}

/**
 * A list template: the wrapper is a list element and EACH child is wrapped in an `<li>` so the list
 * renders as a real semantic list. The node's own text/link (if any) lead as a caption-like item.
 */
function listTemplate(listTag: string): ComponentTemplate {
  return (ctx) => {
    const lead = ctx.safeText !== undefined ? `<li data-ever-text>${ctx.safeText}</li>` : "";
    const items = ctx.children.map((c) => `<li data-ever-item>${c}</li>`).join("");
    return `<${listTag} ${openAttrs(ctx)}>${lead}${linkAnchor(ctx)}${items}</${listTag}>`;
  };
}

/**
 * A button/control template: emits a real, INERT `<button type="button">` carrying the island hook
 * attributes. `type="button"` keeps it inert (never a form submitter); hydration wires behavior. A
 * recognized href is exposed as inert carriage only (a `<button>` has no live href), preserving the
 * never-active-scheme guarantee.
 */
const buttonTemplate: ComponentTemplate = (ctx) =>
  `<button type="button" ${openAttrs(ctx)}>${textSpan(ctx)}${ctx.children.join("")}</button>`;

/**
 * A link/anchor template: when a safe href is present the wrapper itself is the `<a>` (the text is its
 * label); otherwise it degrades to a non-navigating span carrying the same inert carriage. The href
 * still flows through {@link safeHref}, so an active scheme can never reach a live `href`.
 */
const linkTemplate: ComponentTemplate = (ctx) => {
  const label = ctx.safeText ?? "";
  if (ctx.safeHrefValue !== undefined) {
    return `<a data-ever-link href="${ctx.safeHrefValue}" ${openAttrs(ctx)}>${label}${ctx.children.join("")}</a>`;
  }
  return `<span data-ever-link ${openAttrs(ctx)}>${label}${ctx.children.join("")}</span>`;
};

/** An image/media template: a real `<figure>` with the text as a `<figcaption>`; link + children. */
const figureTemplate: ComponentTemplate = (ctx) => {
  const caption = ctx.safeText !== undefined ? `<figcaption data-ever-text>${ctx.safeText}</figcaption>` : "";
  return `<figure ${openAttrs(ctx)}>${caption}${linkAnchor(ctx)}${ctx.children.join("")}</figure>`;
};

/**
 * The built-in registry: the common catalog vocabulary mapped to semantically appropriate inert
 * elements. Names a host catalog does not use are simply unused; names it DOES use lower distinctly.
 * Unknown components fall back to {@link genericTemplate}. Authors extend/override via
 * {@link RenderHtmlOptions.templates}. Frozen so the shared default cannot be mutated.
 */
export const DEFAULT_TEMPLATES: Readonly<Record<string, ComponentTemplate>> = Object.freeze({
  // Banner / page header — heading-led <header><h1>.
  Hero: headingTemplate("header", "h1"),
  Banner: headingTemplate("header", "h1"),
  // Sectioned content with a heading.
  Section: headingTemplate("section", "h2"),
  Card: headingTemplate("article", "h3"),
  JobCard: headingTemplate("article", "h3"),
  Article: headingTemplate("article", "h2"),
  Panel: headingTemplate("section", "h3"),
  // Controls — real inert <button>.
  Button: buttonTemplate,
  // Anchors / calls-to-action — real <a> when a safe href is present.
  Link: linkTemplate,
  CTA: linkTemplate,
  NavLink: linkTemplate,
  // Lists — real <ul>/<ol> whose children become <li>.
  List: listTemplate("ul"),
  ItemList: listTemplate("ul"),
  OrderedList: listTemplate("ol"),
  JobsBoard: listTemplate("ul"),
  // Navigation region.
  Nav: semanticWrapper("nav"),
  Navbar: semanticWrapper("nav"),
  // Media.
  Image: figureTemplate,
  Figure: figureTemplate,
  // Text blocks.
  Paragraph: semanticWrapper("p"),
  Text: semanticWrapper("p"),
  Heading: headingTemplate("header", "h2"),
  // Layout regions.
  Footer: semanticWrapper("footer"),
  Header: headingTemplate("header", "h2"),
  Aside: semanticWrapper("aside"),
  Main: semanticWrapper("main"),
});

/** Case/whitespace-insensitive `</style>` neutralizer so inlined CSS cannot close the style element. */
const STYLE_CLOSE_RE = /<\s*\/\s*style/gi;
/** Neutralizes a `</template>` (any case/spacing) inside an inlined snippet/effect carriage. */
const TEMPLATE_CLOSE_RE = /<\s*\/\s*template/gi;

/** Strip the `</style>`/`</template>` close sequences so inlined content cannot break out (CSS choke). */
function neutralizeStyleClose(css: string): string {
  return css.replace(STYLE_CLOSE_RE, "<\\/style");
}

/**
 * Inline the kit's `theme` tokens + `styles` as a single inert `<style>` (gap #5). The renderer
 * "consumes theme + styles + snippets" (kit-assets.ts:5-8): `theme.json` tokens become CSS CUSTOM
 * PROPERTIES on `:root` (`--token: value;`) so component CSS can reference them, then the raw
 * stylesheets follow. No external fetch on the default path; any `</style>` (in any case/spacing) is
 * neutralized so token values or author CSS cannot break out of the element.
 */
function renderStyles(assets?: KitAssets): string {
  const themeCss = renderThemeTokens(assets?.theme);
  const stylesCss =
    assets?.styles && assets.styles.length > 0 ? assets.styles.join("\n") : "";
  if (themeCss === "" && stylesCss === "") return "";
  const css = neutralizeStyleClose([themeCss, stylesCss].filter((s) => s !== "").join("\n"));
  return `<style data-ever-kit-style>${css}</style>`;
}

/**
 * Flatten `theme.json` design tokens to a deterministic `:root{ --token: value; }` block. Nested
 * objects flatten with a `-` join (`{ color: { brand: "#09f" } }` → `--color-brand: #09f`); arrays
 * and scalars stringify. Keys/values are sanitized so a token cannot inject CSS syntax or close the
 * `<style>` element (the inert/escaping contract extends to theme tokens). Deterministic: keys are
 * sorted, so a fixed theme always yields byte-identical CSS (NFR-001). Empty/absent theme → "".
 */
function renderThemeTokens(theme?: Record<string, unknown>): string {
  if (!theme) return "";
  const decls: string[] = [];
  flattenTheme(theme, [], decls);
  if (decls.length === 0) return "";
  decls.sort();
  return `:root{${decls.join("")}}`;
}

function flattenTheme(value: unknown, path: string[], out: string[]): void {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      flattenTheme(v, [...path, k], out);
    }
    return;
  }
  if (path.length === 0) return;
  const name = cssCustomPropName(path.join("-"));
  if (name === "") return;
  const raw = Array.isArray(value) ? value.join(" ") : String(value);
  out.push(`--${name}:${cssTokenValue(raw)};`);
}

/** Sanitize a CSS custom-property NAME to the safe `[a-z0-9-]` alphabet (never injects CSS syntax). */
function cssCustomPropName(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Sanitize a CSS custom-property VALUE: no `;`/`{`/`}`/`<`/`>` so it cannot escape the declaration. */
function cssTokenValue(value: string): string {
  return value.replace(/[;{}<>]/g, " ").trim();
}

/**
 * Inject the kit's markup `snippets` (kit-assets.ts:20) into the render (gap #5). Each snippet is
 * wrapped in an INERT, NON-RENDERING `<template data-ever-snippet="name">…</template>` keyed by its
 * name: a `<template>`'s contents are inert/parked by spec (the browser never executes or displays
 * them until cloned), so model/author snippet markup can carry pre-built fragments the kit themes
 * around the plan WITHOUT executing on the inert path. The snippet NAME is escaped into the attribute;
 * any `</template>`/`</style>` close sequence inside the body is neutralized so a snippet cannot break
 * out of its carriage. Deterministic: snippet keys are sorted (NFR-001). Absent/empty → "".
 */
function renderSnippets(assets?: KitAssets): string {
  const snippets = assets?.snippets;
  if (!snippets) return "";
  const names = Object.keys(snippets).sort();
  if (names.length === 0) return "";
  const parts = names.map((name) => {
    const body = neutralizeStyleClose(String(snippets[name] ?? "")).replace(
      TEMPLATE_CLOSE_RE,
      "<\\/template",
    );
    return `<template data-ever-snippet="${escapeAttr(name)}">${body}</template>`;
  });
  return `<div data-ever-kit-snippets>${parts.join("")}</div>`;
}

/**
 * Surface the kit's `effects` (kit-assets.ts:17) as INERT hydration HOOKS — never an executing
 * `<script>` (gap #5). The contract is explicit: `effects.js` runs SANDBOXED, no ambient authority,
 * gated by the policy gate before any execution, and is "surfaced as hydration hooks only" on the
 * inert default path. So the renderer emits a declarative hook carriage —
 * `<div data-ever-kit-effects data-ever-effect-count="N">` containing one
 * `<template data-ever-effect data-ever-effect-index="i">…source…</template>` per effect — that a
 * separately-loaded, policy-gated runtime can pick up and run sandboxed. The source rides INSIDE an
 * inert `<template>` (parked, non-executing) with its `</template>`/`</style>` close sequences
 * neutralized, so the markup itself NEVER executes and is never an `<iframe>`. Absent/empty → "".
 */
function renderEffects(assets?: KitAssets): string {
  const effects = assets?.effects;
  if (!effects || effects.length === 0) return "";
  const parts = effects.map((src, i) => {
    const body = neutralizeStyleClose(String(src)).replace(TEMPLATE_CLOSE_RE, "<\\/template");
    return `<template data-ever-effect data-ever-effect-index="${i}">${body}</template>`;
  });
  return `<div data-ever-kit-effects data-ever-effect-count="${effects.length}">${parts.join("")}</div>`;
}

/**
 * The characters in a JSON string that could break OUT of a `<script type="application/ld+json">`
 * element (or confuse an HTML parser) — `<` (opens `</script>` / `<!--`) and the U+2028/U+2029 line
 * separators. They are replaced with their `\uXXXX` JSON escapes, which is byte-for-byte equivalent
 * JSON (the parsed value is identical) but inert inside markup. `&`/`>` need no escaping inside a
 * script element, but neutralizing `<` alone is sufficient and necessary to prevent the close-tag
 * breakout (the standard JSON-LD hardening).
 */
// eslint-disable-next-line no-misleading-character-class
const JSONLD_BREAKOUT: Readonly<Record<string, string>> = Object.freeze({
  "<": "\\u003c",
  [String.fromCharCode(0x2028)]: "\\u2028",
  [String.fromCharCode(0x2029)]: "\\u2029",
});
const JSONLD_BREAKOUT_RE = new RegExp("[<  ]", "g");

/** Harden a `JSON.stringify` result so no string value can break out of the script element. */
function hardenJsonLd(json: string): string {
  return json.replace(JSONLD_BREAKOUT_RE, (ch) => JSONLD_BREAKOUT[ch] ?? ch);
}

/**
 * Emit the canonical crawlable structured data (schema.org JSON-LD) as a single INERT
 * `<script type="application/ld+json">` (033 FR-019). A `ld+json` script carries DATA, not code —
 * browsers never execute it — so it is the one legitimate `<script>` on the inert surface; it stays
 * crawler-readable for search engines + agents. The payload is `JSON.stringify`'d (object key order
 * preserved → deterministic, NFR-001) and breakout-hardened so a `</script>` (or `<!--`) inside any
 * grounded string value cannot escape the element. One object → a JSON object; many → a JSON array.
 * Absent/empty → "" (no script), so the default render is unchanged.
 */
function renderStructuredData(items: readonly StructuredData[]): string {
  if (items.length === 0) return "";
  const payload = items.length === 1 ? items[0] : items;
  const json = hardenJsonLd(JSON.stringify(payload));
  return `<script type="application/ld+json" data-ever-structured-data>${json}</script>`;
}

function pickText(props: Record<string, unknown>, textProps: readonly string[]): string | undefined {
  for (const key of textProps) {
    const v = props[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}

function pickHref(props: Record<string, unknown>, hrefProps: readonly string[]): string | undefined {
  // Deterministic: check the conventional href props in PRIORITY order (not object-key order), so a
  // plan with several href-like props always resolves the same visible link.
  for (const key of hrefProps) {
    const v = props[key];
    if (typeof v === "string") return v;
  }
  return undefined;
}

function isScalar(value: unknown): value is string | number | boolean {
  const t = typeof value;
  return t === "string" || t === "number" || t === "boolean";
}

function toKebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** True iff the plan contains any island hook point (drives whether a hydration runtime loads). */
export function planNeedsHydration(plan: UIPlan): boolean {
  return hasInteractivity(plan.root);
}
