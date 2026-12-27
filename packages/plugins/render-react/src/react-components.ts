/**
 * The React component map for the ONE IR (UIPlan) — the SAME catalog vocabulary as the inert
 * kit-html default (`DEFAULT_TEMPLATES` in @ever-zero/kit-html's render-html.ts), lowered to React.
 *
 * Feature 004-render-ir + 018-output-modes (FR-009, FR-011, FR-013; §58/§61). This is the React
 * analogue of kit-html's per-component template registry: each catalog component (Hero/Card/Button/
 * List/Nav/Link/…) maps to a React element built with the framework-agnostic `createElement` factory
 * (so NO JSX transform and NO static `import "react"` is needed — React is loaded lazily, install-
 * safe; see ./react-loader.ts). Distinct components lower to distinct, semantically appropriate
 * elements — a `Hero` → `<header><h1>`, a `Card` → `<article><h3>`, a `Button` → an inert
 * `<button type="button">`, a `List` → a `<ul>` whose children become `<li>` — exactly the element
 * choices the inert kit-html templates make, so the React projection is a structural PARITY of the
 * default site lowering (the parity test asserts identical `data-ever-*` identity).
 *
 * Every node carries the SAME inert carriage the kit-html renderer computes (the {@link nodeIdentityProps}
 * shared helper): `data-ever-component` / `data-ever-node` identity, `data-ever-island` + island hook
 * attributes for plan-marked interactive nodes (NFR-006/NFR-007), `data-ever-partial` /
 * `data-ever-generating` flags, and every scalar prop as an escaped `data-prop-*` attribute (React
 * escapes attribute values itself — the single sanitization choke point). Hrefs flow through
 * @ever-zero/kit-html's {@link safeHref} so a model can never inject an active scheme (`javascript:`),
 * preserving the never-active-scheme guarantee on the React surface too.
 *
 * Determinism (NFR-001): the walk is a pure `(UINode, path) -> ReactElement`; scalar props are
 * emitted in sorted order; href/text selection uses a fixed priority order; React keys are positional
 * and never affect the serialized markup. `react-dom/server` `renderToStaticMarkup` is then a
 * deterministic, hydration-marker-free HTML string.
 *
 * The shared theme — the @ever-zero/plugin-ui CVA token catalog + the portable `cn()` helper — is
 * available to host overlays (a custom React component map can spell `className: cn(buttonVariants())`
 * exactly as the Solid/HTML surfaces do), so a React-lowered render is theme-consistent with the
 * Platform. The built-in registry stays class-free for byte-stable identity parity with kit-html.
 */

import type { IslandRef, UINode, UIPlan } from "@ever-zero/kit-html";
import { safeHref } from "@ever-zero/kit-html";
import { synthesizeIslandModuleId } from "@ever-zero/kit-html";
import type { ReactLike } from "./react-loader.js";

/** A React element (kept opaque — `unknown`-shaped so no static `react` types leak into load). */
export type ReactNodeLike = unknown;

/** The pre-computed inert pieces a {@link ReactTemplate} composes (the React analogue of TemplateContext). */
export interface ReactTemplateContext {
  /** The React runtime (its `createElement`) — passed so templates never import react statically. */
  readonly h: ReactLike["createElement"];
  /** The catalog component name. */
  readonly component: string;
  /** The shared inert wrapper props (identity + island + data-prop-*); spread onto the wrapper. */
  readonly identity: Record<string, unknown>;
  /** True iff the node is a hydration island hook point. */
  readonly interactive: boolean;
  /** The recognized visible text (raw — React escapes it on render). Undefined when none. */
  readonly text?: string;
  /** The recognized href, already passed through {@link safeHref} (safe, never an active scheme). */
  readonly href?: string;
  /** The already-rendered React children, in order (each a keyed element). */
  readonly children: readonly ReactNodeLike[];
}

/** Lowers one node to a React element given its pre-computed {@link ReactTemplateContext}. */
export type ReactTemplate = (ctx: ReactTemplateContext) => ReactNodeLike;

/** A map of catalog component name → its React template (the React DEFAULT_TEMPLATES analogue). */
export type ReactComponentMap = Readonly<Record<string, ReactTemplate>>;

/** Props conventionally treated as hrefs, in PRIORITY order — mirrors kit-html DEFAULT_HREF_PROPS. */
const DEFAULT_HREF_PROPS: readonly string[] = ["href", "url", "to", "link"];
/** Props conventionally treated as visible text — mirrors kit-html DEFAULT_TEXT_PROPS. */
const DEFAULT_TEXT_PROPS: readonly string[] = [
  "title",
  "heading",
  "label",
  "text",
  "subtitle",
  "name",
];
/** Defensive recursion bound (mirrors kit-html DEFAULT_MAX_DEPTH); a well-formed plan never nears it. */
const DEFAULT_MAX_DEPTH = 1000;

/**
 * The empty-string VALUE for a boolean MARKER attribute. kit-html emits these as BARE attributes
 * (`data-ever-text`, `data-ever-island`, …). React has no bare-attribute serialization — `={true}`
 * serializes to `data-x="true"`, which would BREAK identity parity with the inert renderer. An empty
 * string serializes to `data-x=""` instead, which is the byte-closest equivalent of a bare attribute
 * (a present attribute with no value) and keeps the React `renderToStaticMarkup` deterministic.
 */
const MARKER = "" as const;

/** The conventional inert text span — the React analogue of kit-html's `<span data-ever-text>`. */
function textSpan(ctx: ReactTemplateContext): ReactNodeLike | undefined {
  return ctx.text !== undefined
    ? ctx.h("span", { "data-ever-text": MARKER }, ctx.text)
    : undefined;
}

/** A heading element carrying the visible text — analogue of kit-html's heading templates. */
function heading(ctx: ReactTemplateContext, tag: string): ReactNodeLike | undefined {
  return ctx.text !== undefined ? ctx.h(tag, { "data-ever-text": MARKER }, ctx.text) : undefined;
}

/** The conventional inert, safeHref-gated link — analogue of kit-html's `<a data-ever-link>`. */
function linkAnchor(ctx: ReactTemplateContext): ReactNodeLike | undefined {
  return ctx.href !== undefined
    ? ctx.h("a", { "data-ever-link": MARKER, href: ctx.href }, ctx.href)
    : undefined;
}

/** Text + link + children, in the generic order — the default inner-content composition. */
function genericInner(ctx: ReactTemplateContext): ReactNodeLike[] {
  return [textSpan(ctx), linkAnchor(ctx), ...ctx.children].filter((c) => c !== undefined);
}

/** The catalog-portable fallback: a `<section>` wrapper (mirrors kit-html's genericTemplate). */
const genericTemplate: ReactTemplate = (ctx) =>
  ctx.h("section", ctx.identity, ...genericInner(ctx));

/** A plain semantic wrapper around {@link genericInner}. */
function semanticWrapper(tag: string): ReactTemplate {
  return (ctx) => ctx.h(tag, ctx.identity, ...genericInner(ctx));
}

/** A heading-led template: text becomes a real heading element, then link + children. */
function headingTemplate(wrapperTag: string, headingTag: string): ReactTemplate {
  return (ctx) =>
    ctx.h(
      wrapperTag,
      ctx.identity,
      ...[heading(ctx, headingTag), linkAnchor(ctx), ...ctx.children].filter(
        (c) => c !== undefined,
      ),
    );
}

/** A list template: each child is wrapped in an `<li>`; the node's own text leads as a caption item. */
function listTemplate(listTag: string): ReactTemplate {
  return (ctx) => {
    const lead =
      ctx.text !== undefined ? ctx.h("li", { "data-ever-text": MARKER }, ctx.text) : undefined;
    const items = ctx.children.map((c, i) => ctx.h("li", { "data-ever-item": MARKER, key: i }, c));
    return ctx.h(
      listTag,
      ctx.identity,
      ...[lead, linkAnchor(ctx), ...items].filter((c) => c !== undefined),
    );
  };
}

/** A button/control template: a real INERT `<button type="button">` carrying the island hook props. */
const buttonTemplate: ReactTemplate = (ctx) =>
  ctx.h(
    "button",
    { type: "button", ...ctx.identity },
    ...[textSpan(ctx), ...ctx.children].filter((c) => c !== undefined),
  );

/** A link/anchor template: the wrapper IS the `<a>` when a safe href exists, else a span. */
const linkTemplate: ReactTemplate = (ctx) => {
  const inner = [ctx.text, ...ctx.children].filter((c) => c !== undefined && c !== "");
  if (ctx.href !== undefined) {
    return ctx.h("a", { "data-ever-link": MARKER, href: ctx.href, ...ctx.identity }, ...inner);
  }
  return ctx.h("span", { "data-ever-link": MARKER, ...ctx.identity }, ...inner);
};

/** An image/media template: a `<figure>` with the text as a `<figcaption>`; link + children. */
const figureTemplate: ReactTemplate = (ctx) => {
  const caption =
    ctx.text !== undefined
      ? ctx.h("figcaption", { "data-ever-text": MARKER }, ctx.text)
      : undefined;
  return ctx.h(
    "figure",
    ctx.identity,
    ...[caption, linkAnchor(ctx), ...ctx.children].filter((c) => c !== undefined),
  );
};

/**
 * The built-in React registry: the SAME catalog vocabulary and the SAME semantic element choices as
 * kit-html's `DEFAULT_TEMPLATES`, so a fixed plan lowers to the same shape on both surfaces. Unknown
 * components fall back to {@link genericTemplate}. Frozen so the shared default cannot be mutated.
 */
export const DEFAULT_REACT_COMPONENTS: ReactComponentMap = Object.freeze({
  Hero: headingTemplate("header", "h1"),
  Banner: headingTemplate("header", "h1"),
  Section: headingTemplate("section", "h2"),
  Card: headingTemplate("article", "h3"),
  JobCard: headingTemplate("article", "h3"),
  Article: headingTemplate("article", "h2"),
  Panel: headingTemplate("section", "h3"),
  Button: buttonTemplate,
  Link: linkTemplate,
  CTA: linkTemplate,
  NavLink: linkTemplate,
  List: listTemplate("ul"),
  ItemList: listTemplate("ul"),
  OrderedList: listTemplate("ol"),
  JobsBoard: listTemplate("ul"),
  Nav: semanticWrapper("nav"),
  Navbar: semanticWrapper("nav"),
  Image: figureTemplate,
  Figure: figureTemplate,
  Paragraph: semanticWrapper("p"),
  Text: semanticWrapper("p"),
  Heading: headingTemplate("header", "h2"),
  Footer: semanticWrapper("footer"),
  Header: headingTemplate("header", "h2"),
  Aside: semanticWrapper("aside"),
  Main: semanticWrapper("main"),
});

/** Options for {@link renderPlanToReact} (the href/text vocab + depth bound; all default to kit-html). */
export interface ReactWalkOptions {
  readonly hrefProps?: readonly string[];
  readonly textProps?: readonly string[];
  readonly maxDepth?: number;
  /** Per-component template OVERLAY merged over {@link DEFAULT_REACT_COMPONENTS} (additive). */
  readonly components?: ReactComponentMap;
}

/** The result of the React walk: the root React element + the island refs for interactive nodes. */
export interface ReactWalkResult {
  readonly element: ReactNodeLike;
  /** Empty for `site`; for `app:rsc` only plan-marked nodes (NFR-006). */
  readonly islands: readonly IslandRef[];
}

/** True iff a value is a JSON scalar (mirrors kit-html's `isScalar`). */
function isScalar(value: unknown): value is string | number | boolean {
  const t = typeof value;
  return t === "string" || t === "number" || t === "boolean";
}

/** camelCase/PascalCase → kebab-case (mirrors kit-html's `toKebab`). */
function toKebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** Pick the first non-empty text prop in priority order (mirrors kit-html's `pickText`). */
function pickText(props: Record<string, unknown>, textProps: readonly string[]): string | undefined {
  for (const key of textProps) {
    const v = props[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}

/** Pick the first href-like prop in priority order (mirrors kit-html's `pickHref`). */
function pickHref(props: Record<string, unknown>, hrefProps: readonly string[]): string | undefined {
  for (const key of hrefProps) {
    const v = props[key];
    if (typeof v === "string") return v;
  }
  return undefined;
}

/**
 * Compute the shared inert WRAPPER props for a node — the React analogue of kit-html renderNode's
 * `attrs[]`. Identical attribute set + identical computation (so the serialized identity matches):
 * `data-ever-component`, `data-ever-node`, optional `data-ever-partial`/`data-ever-generating`, the
 * island hook props (`data-ever-island` + `data-ever-hydrate` + optional `data-ever-action`) for
 * interactive nodes, and every scalar prop as `data-prop-<kebab>` in SORTED key order (NFR-001).
 * React escapes attribute values itself, so no manual escapeAttr is needed (parity choke point).
 */
function nodeIdentityProps(
  node: UINode,
  nodeId: string,
  interactive: boolean,
): Record<string, unknown> {
  const identity: Record<string, unknown> = {
    "data-ever-component": node.component,
    "data-ever-node": nodeId,
  };
  if (node._partial) identity["data-ever-partial"] = "true";
  if (node._generating) identity["data-ever-generating"] = "true";
  if (interactive) {
    const kinds = (node.interactivity ?? []).map((m) => m.kind).join(" ");
    identity["data-ever-island"] = MARKER;
    identity["data-ever-hydrate"] = kinds;
    const action = (node.interactivity ?? []).find((m) => m.action)?.action;
    if (action) identity["data-ever-action"] = action;
  }
  for (const [key, value] of Object.entries(node.props).sort(([a], [b]) => a.localeCompare(b))) {
    if (isScalar(value)) {
      identity[`data-prop-${toKebab(key)}`] = String(value);
    }
  }
  return identity;
}

/**
 * ASCII control characters browsers strip from a URL before scheme parsing (C0 range incl. TAB/LF/CR/
 * NUL, plus DEL) — mirrors @ever-zero/kit-html escape.ts URL_CONTROL_CHARS so the accepted, React-escaped
 * href matches the inert renderer's normalization exactly.
 */
// eslint-disable-next-line no-control-regex
const URL_CONTROL_CHARS = /[ -]/g;

/**
 * Apply the scheme guard of {@link safeHref} but return the RAW (un-HTML-escaped) safe URL for use as
 * a React prop value (React performs its own attribute escaping). `safeHref` HTML-escapes its result;
 * since the safe alphabet it allows (relative paths, `https:`, `mailto:` …) contains the escapable
 * char `&` in query strings, feeding the escaped form would DOUBLE-escape. The only correctness-
 * bearing behaviour is the REJECTION: a dangerous scheme yields `"#"`. We therefore detect rejection
 * via the escaped result and otherwise pass the ORIGINAL raw href through (after the same trim +
 * control-strip the escaper does), so the scheme guarantee holds while React owns the escaping.
 */
function gatedHref(raw: string): string {
  const escaped = safeHref(raw);
  // safeHref normalizes (trim + strip control chars) then returns "#" for a rejected scheme.
  if (escaped === "#") return "#";
  // Accepted: return the normalized raw value (trim + control-strip, matching the escaper's
  // normalization) so React escapes it once. Control chars are stripped to match safeHref exactly.
  return raw.trim().replace(URL_CONTROL_CHARS, "");
}

/** A minimal Fragment marker (React.Fragment symbol resolved at render via createElement). */
const Fragment = Symbol.for("react.fragment");

/** Clone a React element with a positional `key` (text/number children pass through unchanged). */
function withKey(h: ReactLike["createElement"], child: ReactNodeLike, index: number): ReactNodeLike {
  if (child !== null && typeof child === "object") {
    // A React element is an object; wrap it in a keyed Fragment so React has a stable list key.
    // Primitives (strings/numbers) are not objects and pass through unchanged.
    return h(Fragment, { key: index }, child);
  }
  return child;
}

/**
 * Walk a {@link UIPlan} into a React element tree + collect island refs — the React analogue of
 * kit-html's `renderHtml`. Pure + deterministic for a fixed plan. `safeHref` gates every href;
 * island refs reuse {@link synthesizeIslandModuleId} (the SAME `ever-island:` seam the inert renderer
 * + the runtime + tests key on), so the two surfaces agree node-for-node.
 */
export function renderPlanToReact(
  h: ReactLike["createElement"],
  plan: UIPlan,
  options?: ReactWalkOptions,
): ReactWalkResult {
  const hrefProps = options?.hrefProps ?? DEFAULT_HREF_PROPS;
  const textProps = options?.textProps ?? DEFAULT_TEXT_PROPS;
  const maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const components: ReactComponentMap = options?.components
    ? { ...DEFAULT_REACT_COMPONENTS, ...options.components }
    : DEFAULT_REACT_COMPONENTS;
  const islands: IslandRef[] = [];

  function renderNode(node: UINode, path: number[], depth: number): ReactNodeLike {
    const nodeId = path.join("-");
    const interactive = !!node.interactivity && node.interactivity.length > 0;
    if (interactive) {
      islands.push({ nodeId, moduleId: synthesizeIslandModuleId(plan, nodeId) });
    }
    const identity = nodeIdentityProps(node, nodeId, interactive);
    const text = pickText(node.props, textProps);
    const rawHref = pickHref(node.props, hrefProps);
    const href = rawHref === undefined ? undefined : gatedHref(rawHref);
    const children: ReactNodeLike[] = [];
    if (depth < maxDepth) {
      (node.children ?? []).forEach((child, i) => {
        children.push(renderNode(child, [...path, i], depth + 1));
      });
    }
    // React requires a stable key on each sibling rendered in an array; positional keys never affect
    // the serialized markup (parity preserved).
    const keyedChildren = children.map((c, i) => withKey(h, c, i));
    const ctx: ReactTemplateContext = {
      h,
      component: node.component,
      identity,
      interactive,
      ...(text !== undefined ? { text } : {}),
      ...(href !== undefined ? { href } : {}),
      children: keyedChildren,
    };
    // OWN-property lookup only: a component named like an inherited Object key never resolves to a
    // prototype member; it falls through to the generic lowering (belt-and-suspenders, mirrors kit-html).
    const template = Object.prototype.hasOwnProperty.call(components, node.component)
      ? components[node.component]
      : genericTemplate;
    return (template ?? genericTemplate)(ctx);
  }

  const element = renderNode(plan.root, [0], 0);
  return { element, islands };
}
