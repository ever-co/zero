/**
 * The REAL Tier-3 codegen LOWERING: turn a validated json-render IR (`PlanNode`) into a compilable
 * React component SOURCE (TS/TSX), deterministically and creds-free (029-self-healing-codegen, §9.3 /
 * §004-render-ir / §58).
 *
 * WHY this exists. The §9.3 self-healing loop transpiles → §58-gates → sandbox-loads the model's
 * emitted code. For that loop to be REAL, the first-attempt input must be GENUINE component code, not a
 * JSON serialization of the IR. This module is that lowering: it walks the plan node tree and emits a
 * `react/jsx-runtime` component (`jsx`/`jsxs` calls) whose element tags + text/link placement mirror
 * the kit's inert HTML lowering shape (@ever-zero/plugin-kit-html render-html.ts — the per-component template
 * registry: a `Hero` → `<header>`+`<h1>`, a `Card` → `<article>`+`<h3>`, a `List` → `<ul>`/`<li>`, etc.)
 * so the SAME catalog vocabulary lowers consistently across the HTML and the codegen surfaces. The
 * output is real TS/TSX that the default transpile seam compiles to CJS, the §58 gate analyzes, and the
 * bounded sandbox loads — operating on genuine code, not a paper artifact.
 *
 * WHAT makes it honest. The lowering is TOTAL on a well-formed plan and THROWS a typed
 * {@link CodegenLoweringError} on a MALFORMED one (a non-object IR, a missing/empty/non-string `type`, a
 * `type` that is not a usable component identifier, or a non-serializable prop value). The caller
 * ({@link import('./codegen.js').codegenSourceFor}) turns that into source that GENUINELY fails
 * transpile — so the heal loop re-runs on a REAL compile failure, never a synthetic marker. The §58
 * gate's banned-pattern floor + import/host allowlist still apply to whatever this emits, so a plan that
 * lowers to ambient-authority-reaching or off-allowlist code is rejected for real (FR-014).
 *
 * DETERMINISM (Principle 3 / NFR-001): a fixed plan lowers to byte-identical source — prop keys are
 * sorted, every scalar is a stable JS literal, and the element/text/link selection is a fixed priority
 * order (identical to the HTML renderer's). No clock, randomness, or I/O.
 */

import type { PlanNode } from "@ever-zero/core";

/**
 * A typed lowering failure: the IR was MALFORMED in a way the codegen cannot turn into valid component
 * source. The caller catches this and emits source that genuinely fails transpile (the real first-pass
 * failure the heal loop re-runs on — not a synthetic marker). Carries the offending path so the message
 * is repromptable.
 */
export class CodegenLoweringError extends Error {
  /** Dotted IR path to the offending node, e.g. `root` or `children.0.children.2`. */
  readonly path: string;
  constructor(message: string, path: string) {
    super(message);
    this.name = "CodegenLoweringError";
    this.path = path;
  }
}

/** Options for {@link lowerPlanToTsx} — all OPTIONAL; defaults mirror the kit HTML lowering. */
export interface LowerOptions {
  /** Prop names treated as the node's visible text, in PRIORITY order (first present wins). */
  readonly textProps?: readonly string[];
  /** Prop names treated as hrefs, in priority order. */
  readonly hrefProps?: readonly string[];
  /** Defensive maximum recursion depth (a deeper plan is a malformed input → lowering error). */
  readonly maxDepth?: number;
  /**
   * The exported component name. Defaults to `Component` — the name the transpile/gate/sandbox seams
   * and the heal-loop fixtures expect (`export const Component = ...`).
   */
  readonly componentName?: string;
}

/** Props conventionally treated as the node's visible text (mirrors the HTML renderer's default). */
const DEFAULT_TEXT_PROPS: readonly string[] = ["title", "heading", "label", "text", "subtitle", "name"];
/** Props conventionally treated as hrefs (mirrors the HTML renderer's default). */
const DEFAULT_HREF_PROPS: readonly string[] = ["href", "url", "to", "link"];
/** A generous default depth bound; a well-formed plan never approaches it. */
const DEFAULT_MAX_DEPTH = 1000;

/**
 * The component → host-element + heading mapping, mirroring the kit HTML renderer's per-component
 * template registry (@ever-zero/plugin-kit-html DEFAULT_TEMPLATES) so the codegen surface lowers the SAME
 * catalog vocabulary to the SAME semantic elements. A component absent here lowers to the generic
 * `<section>` carriage (the renderer's generic fallback) — so an unknown component never breaks codegen.
 *
 * Each entry is `[wrapperTag, headingTag?]`: a heading tag lifts the node's visible text into a real
 * heading element (a `Hero`'s text becomes an `<h1>`); without one the text becomes an inert text span.
 */
const ELEMENT_REGISTRY: Readonly<Record<string, readonly [string, string?]>> = Object.freeze({
  // Banner / page header — heading-led <header><h1>.
  Hero: ["header", "h1"],
  Banner: ["header", "h1"],
  Page: ["main", "h1"],
  // Sectioned content with a heading.
  Section: ["section", "h2"],
  Card: ["article", "h3"],
  JobCard: ["article", "h3"],
  Article: ["article", "h2"],
  Panel: ["section", "h3"],
  Heading: ["header", "h2"],
  Header: ["header", "h2"],
  // Controls + anchors.
  Button: ["button"],
  Link: ["a"],
  CTA: ["a"],
  NavLink: ["a"],
  // Lists — children become <li> (handled specially below).
  List: ["ul"],
  ItemList: ["ul"],
  OrderedList: ["ol"],
  JobsBoard: ["ul"],
  // Navigation + layout regions.
  Nav: ["nav"],
  Navbar: ["nav"],
  Footer: ["footer"],
  Aside: ["aside"],
  Main: ["main"],
  // Media + text blocks.
  Image: ["figure", "figcaption"],
  Figure: ["figure", "figcaption"],
  Paragraph: ["p"],
  Text: ["p"],
});

/** The list components whose children each render inside an `<li>` (the HTML renderer's list shape). */
const LIST_COMPONENTS: ReadonlySet<string> = new Set([
  "List",
  "ItemList",
  "OrderedList",
  "JobsBoard",
]);

/** Components rendered as an anchor — a recognized href becomes the element's `href` prop. */
const ANCHOR_COMPONENTS: ReadonlySet<string> = new Set(["Link", "CTA", "NavLink"]);

interface ResolvedLowerOptions {
  readonly textProps: readonly string[];
  readonly hrefProps: readonly string[];
  readonly maxDepth: number;
  readonly componentName: string;
}

function resolveOptions(options?: LowerOptions): ResolvedLowerOptions {
  return {
    textProps: options?.textProps ?? DEFAULT_TEXT_PROPS,
    hrefProps: options?.hrefProps ?? DEFAULT_HREF_PROPS,
    maxDepth: options?.maxDepth ?? DEFAULT_MAX_DEPTH,
    componentName: options?.componentName ?? "Component",
  };
}

/**
 * Lower a validated json-render IR node into a compilable React/TSX component SOURCE STRING.
 *
 * The emitted module imports `jsx`/`jsxs` from `react/jsx-runtime` (the §58 strict allowlist permits
 * exactly that) and exports a single zero-arg function component that returns the lowered element tree —
 * real component code the transpile → §58-gate → sandbox seams operate on. THROWS a
 * {@link CodegenLoweringError} when the node is malformed (so the caller can emit genuinely-failing
 * source). Deterministic for a fixed node.
 *
 * @param root the IR root node the streamed synthesis produced (or the Agent regenerated)
 * @param options OPTIONAL text/href vocab + depth bound + component name (default to the kit shape)
 */
export function lowerPlanToTsx(root: unknown, options?: LowerOptions): string {
  const opts = resolveOptions(options);
  const node = assertPlanNode(root, "root");
  const element = lowerNode(node, "root", opts, 0);
  // A real component module: import the runtime jsx factory (strict-allowlisted), export a function
  // component that returns the lowered tree. This compiles under the default transpile seam and clears
  // the §58 gate for a well-formed, allowlist-clean plan.
  return [
    `import { jsx, jsxs } from "react/jsx-runtime";`,
    ``,
    `export const ${opts.componentName} = () => (`,
    indent(element, 1),
    `);`,
    ``,
    `export default ${opts.componentName};`,
    ``,
  ].join("\n");
}

/**
 * Lower one node to a `jsx`/`jsxs(tag, props)` expression string. `jsxs` is used when the element has
 * more than one child (the React runtime's static-children form); `jsx` otherwise. `path` is threaded
 * for precise lowering-error locations.
 */
function lowerNode(node: PlanNode, path: string, opts: ResolvedLowerOptions, depth: number): string {
  if (depth > opts.maxDepth) {
    throw new CodegenLoweringError(
      `plan exceeds the maximum lowering depth (${opts.maxDepth})`,
      path,
    );
  }

  const tag = elementTag(node.type);
  const headingTag = headingFor(node.type);
  const props = isPropsRecord(node.props) ? node.props : {};

  // The recognized visible text + href, by the same priority order the HTML renderer uses.
  const text = pickString(props, opts.textProps);
  const href = pickString(props, opts.hrefProps);

  // The element prop bag: every scalar prop becomes a `data-prop-*` attribute (inert carriage, exactly
  // as the HTML renderer exposes them) plus the recognized href on an anchor element.
  const propEntries: string[] = [];
  for (const [key, value] of sortedEntries(props)) {
    if (isScalar(value)) {
      propEntries.push(`${quoteKey(`data-prop-${toKebab(key)}`)}: ${scalarLiteral(value)}`);
    } else if (value !== undefined && value !== null) {
      // A non-scalar, non-null prop value that cannot be a safe attribute is a malformed plan — a
      // model is expected to emit scalar/serializable leaf props (the kit schema bounds this upstream).
      throw new CodegenLoweringError(
        `prop ${JSON.stringify(key)} has a non-scalar value the codegen cannot lower`,
        path,
      );
    }
  }
  // The anchor href rides as a real `href` attribute (an `<a>` with a live href); other components
  // expose the href only as inert carriage (already covered by the data-prop pass above).
  if (href !== undefined && ANCHOR_COMPONENTS.has(node.type)) {
    propEntries.push(`href: ${scalarLiteral(href)}`);
  }

  // The element children: the recognized heading/text first, then each lowered child node.
  const childExprs: string[] = [];
  if (text !== undefined) {
    childExprs.push(headingTag ? wrapText(headingTag, text) : textLiteral(text));
  }

  const children = node.children ?? [];
  if (!Array.isArray(children)) {
    throw new CodegenLoweringError(`node \`children\` is not an array`, path);
  }
  const isList = LIST_COMPONENTS.has(node.type);
  for (let i = 0; i < children.length; i++) {
    const childNode = assertPlanNode(children[i], `${path}.children.${i}`);
    const childExpr = lowerNode(childNode, `${path}.children.${i}`, opts, depth + 1);
    childExprs.push(isList ? wrapElement("li", childExpr) : childExpr);
  }

  return buildElement(tag, propEntries, childExprs);
}

/** Assemble a `jsx(tag, { ...props, children })` expression from the resolved pieces. */
function buildElement(tag: string, propEntries: string[], childExprs: string[]): string {
  const entries = [...propEntries];
  if (childExprs.length === 1) {
    entries.push(`children: ${childExprs[0]}`);
  } else if (childExprs.length > 1) {
    entries.push(`children: [${childExprs.join(", ")}]`);
  }
  // `jsxs` is the static-children form (>1 child); `jsx` otherwise — matches the React runtime contract.
  const factory = childExprs.length > 1 ? "jsxs" : "jsx";
  const propsObject = entries.length > 0 ? `{ ${entries.join(", ")} }` : `{}`;
  return `${factory}(${JSON.stringify(tag)}, ${propsObject})`;
}

/** Wrap a child element-expression in a fixed `<tag>` (the list `<li>` / inert wrappers). */
function wrapElement(tag: string, childExpr: string): string {
  return `jsx(${JSON.stringify(tag)}, { children: ${childExpr} })`;
}

/** Lift recognized text into a heading element expression (`jsx("h1", { children: "..." })`). */
function wrapText(headingTag: string, text: string): string {
  return `jsx(${JSON.stringify(headingTag)}, { children: ${textLiteral(text)} })`;
}

/** A text child is a plain JS string literal (the JSX runtime renders it as a text node). */
function textLiteral(text: string): string {
  return JSON.stringify(text);
}

// ---------------------------------------------------------------------------
// Element + prop helpers
// ---------------------------------------------------------------------------

/** The host element tag for a component `type` — the registry mapping, else the generic `<section>`. */
function elementTag(type: string): string {
  const entry = ELEMENT_REGISTRY[type];
  return entry ? entry[0] : "section";
}

/** The heading tag for a component `type`, when its registry entry lifts text into a heading. */
function headingFor(type: string): string | undefined {
  return ELEMENT_REGISTRY[type]?.[1];
}

/** The first present, non-empty STRING prop among `keys`, in priority order (else undefined). */
function pickString(props: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const v = props[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}

/** Deterministic, locale-stable property iteration (sorted keys) — byte-stable output (NFR-001). */
function sortedEntries(props: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(props).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function isScalar(value: unknown): value is string | number | boolean {
  const t = typeof value;
  return t === "string" || t === "number" || t === "boolean";
}

/** A stable JS literal for a scalar prop value (a finite number, a boolean, or a quoted string). */
function scalarLiteral(value: string | number | boolean): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  // A non-finite number cannot be a JS numeric literal — emit its (finite) value or reject NaN/∞.
  if (!Number.isFinite(value)) {
    throw new CodegenLoweringError(`non-finite numeric prop value ${String(value)}`, "root");
  }
  return JSON.stringify(value);
}

/** Quote an object key only when it is not a bare identifier (so `data-prop-*` keys are valid). */
function quoteKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
}

function toKebab(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function isPropsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Indent every line of a multi-line expression by `level` two-space steps (readable, deterministic). */
function indent(text: string, level: number): string {
  const pad = "  ".repeat(level);
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? pad + line : line))
    .join("\n");
}

// ---------------------------------------------------------------------------
// Malformed-plan detection — the REAL first-pass failure source
// ---------------------------------------------------------------------------

/**
 * Assert `value` is a well-formed {@link PlanNode} (a `type` that is a non-empty string usable as a
 * component identifier, a `props` object). THROWS a {@link CodegenLoweringError} otherwise — the honest
 * signal a malformed plan cannot be lowered to valid component code. A `type` carrying characters that
 * could break out of the emitted source is rejected here (defense-in-depth; the gate is the floor).
 */
function assertPlanNode(value: unknown, path: string): PlanNode {
  if (typeof value !== "object" || value === null) {
    throw new CodegenLoweringError(`expected a plan node object, got ${describe(value)}`, path);
  }
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string") {
    throw new CodegenLoweringError(`plan node \`type\` must be a string, got ${describe(type)}`, path);
  }
  if (type.length === 0) {
    throw new CodegenLoweringError(`plan node \`type\` must be a non-empty string`, path);
  }
  // The component name only flows into the element registry lookup + the generic `<section>` fallback;
  // it never reaches the emitted source as a tag (tags come from the registry). But a wildly malformed
  // type signals a non-conforming plan the kit schema would reject — fail closed so heal re-runs.
  if (!/^[A-Za-z][\w.-]*$/.test(type)) {
    throw new CodegenLoweringError(
      `plan node \`type\` ${JSON.stringify(type)} is not a valid component identifier`,
      path,
    );
  }
  if (!("props" in (value as object))) {
    throw new CodegenLoweringError(`plan node is missing \`props\``, path);
  }
  return value as PlanNode;
}

/** A short, safe description of an arbitrary value for a lowering-error message. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  const t = typeof value;
  if (t === "string") return `the string ${JSON.stringify(truncate(value as string))}`;
  if (t === "object") return "a non-node object";
  return `a ${t}`;
}

function truncate(s: string, max = 32): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
