/**
 * The plain-JSON, framework-agnostic Intermediate Representation (IR) the Agent emits into.
 *
 * Feature 004-render-ir. The IR is plain JSON — the same plan can be handed to any renderer
 * (§58 "the IR is plain JSON"; FR-003, FR-007). Shapes mirror
 * docs/specs/004-render-ir/contracts/render-engine.contract.ts and data-model.md exactly.
 *
 * These are Ever Zero-side IR types. They relate to @ever-zero/core's abstract `PlanNode`/`Output`
 * (the catalog-agnostic planning unit, §75.3) — see ./from-core.ts for the bridge — but carry
 * the richer kit-level structure (interactivity marks, data bindings, streaming partials) that
 * the default HTML renderer lowers.
 */

/** Marks which nodes the renderer must hydrate (islands model — FR-011, §61). */
export interface InteractivityMark {
  readonly kind: "signal" | "event" | "state";
  /** References an {@link ActionDef} name when `kind === 'event'`. */
  readonly action?: string;
}

/** Binds a node prop to grounded data — a reference, never a raw model assertion (P5). */
export interface DataBinding {
  readonly prop: string;
  /** A reference into grounded data, e.g. `content/jobs/staff-eng.md#title`. */
  readonly source: string;
}

/** One node of the typed component tree. `component` MUST be a Catalog component name (FR-004). */
export interface UINode {
  readonly component: string;
  readonly props: Record<string, unknown>;
  readonly children?: readonly UINode[];
  /** Only marked nodes hydrate (FR-011). */
  readonly interactivity?: readonly InteractivityMark[];
  readonly bindings?: readonly DataBinding[];
  /** Streaming incompleteness: known fields still render, never blocking siblings (FR-006, R4). */
  readonly _partial?: boolean;
  /**
   * INCOMPLETE / still-generating: this block belongs to a background-generated route that PARTIALLY
   * FAILED, so the runtime served the skeleton + silently retries (030 partial-fail). Distinct from `_partial` (a STREAMING partial whose known fields render now): a
   * `_generating` block is one whose generation has not yet COMPLETED and is being retried in the
   * background. Additive metadata — a node without it renders byte-identically; when set, the renderer
   * MAY surface an OPTIONAL, config-gated, inert "still-generating" indicator (default a tiny animated
   * `0`) on the block (see ./indicators.ts). Set by whoever marks the partially-failed block (e.g.
   * `@ever-zero/plugin-self-building`'s `markStillGenerating`); off ⇒ nothing rendered (the old behavior).
   */
  readonly _generating?: boolean;
}

/**
 * The IR root: the single planning artifact projected to every audience (FR-003, FR-007).
 * `meta` is the determinism key — fixed (intent, dataVersion, seed) ⇒ reproducible output
 * (NFR-001).
 */
export interface UIPlan {
  readonly root: UINode;
  readonly catalogId: string;
  readonly catalogVersion: string;
  readonly meta?: {
    readonly intent?: string;
    readonly dataVersion?: string;
    readonly seed?: string;
    /**
     * RENDER-DEGRADATION marker the runtime stamps on the SERVED plan when it served a SAFE, cheaper
     * render in place of the full synthesis (029 budget-out). `"simplified"`
     * means this is the budget-exhausted Tier-2 fallback (the safe template the runtime already serves
     * when the synthesis budget is spent before any heal attempt completes). Additive + inert — it
     * changes NOTHING about the content; it only lets THIS kit surface a SUBTLE "simplified view"
     * indicator on the render (config-gated + disable-able; see ./renderer/indicators.ts). Mirrors the
     * runtime's `RenderDegradation` (@ever-zero/runtime budget.ts → `simplifiedViewMeta()`). Absent ⇒ no
     * degradation, no indicator (the default render is byte-identical).
     */
    readonly degraded?: "simplified" | (string & {});
  };
}

/** The per-format target a single plan is projected to (FR-012, §75.2, Constitution P7). */
export type Audience = "human-html" | "agent-json" | "agent-markdown";

/** One projected lowering of a plan to a single audience format. */
export interface AudienceProjection {
  readonly audience: Audience;
  /** Inert HTML | JSON | Markdown. */
  readonly body: string;
}

/** Structural guard: a plausible {@link UINode} (has a string `component` + a `props` object). */
export function isUINode(value: unknown): value is UINode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { component?: unknown }).component === "string" &&
    typeof (value as { props?: unknown }).props === "object"
  );
}

/** Structural guard: a plausible {@link UIPlan} (has a root node + catalog coordinates). */
export function isUIPlan(value: unknown): value is UIPlan {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { catalogId?: unknown }).catalogId === "string" &&
    typeof (value as { catalogVersion?: unknown }).catalogVersion === "string" &&
    isUINode((value as { root?: unknown }).root)
  );
}

/** Depth-first walk over a plan's node tree (root first). Used by validate/project/lower. */
export function* walk(node: UINode): Generator<UINode> {
  yield node;
  for (const child of node.children ?? []) {
    yield* walk(child);
  }
}

/** True iff any node in the subtree carries an interactivity mark (drives hydration — FR-011). */
export function hasInteractivity(node: UINode): boolean {
  for (const n of walk(node)) {
    if (n.interactivity && n.interactivity.length > 0) return true;
  }
  return false;
}
