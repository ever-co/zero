/**
 * Project ONE validated plan to an audience surface without re-planning (FR-012, NFR-002, P7).
 *
 * Feature 004-render-ir. The same validated `UIPlan` is projectable to all three audiences (R7):
 *   - human-html      → inert HTML (delegated to the HTML renderer, ./renderer)
 *   - agent-json      → canonical JSON of the plan
 *   - agent-markdown  → a Markdown outline of the component tree
 *
 * Deterministic for fixed input (golden-snapshot determinism, NFR-001): JSON keys are emitted in a
 * stable order and the Markdown walk is depth-first in document order.
 */

import type { Audience, AudienceProjection, UINode, UIPlan } from "../ir/ir-types.js";
import { renderHtml, type RenderHtmlOptions } from "../renderer/render-html.js";

/**
 * Project a plan to a single audience format.
 *
 * @param options OPTIONAL {@link RenderHtmlOptions} forwarded to the HTML renderer on the `human-html`
 *   path — e.g. `{ encapsulate: "shadow" }` to wrap the render in a declarative shadow DOM (016 FR-014)
 *   or a custom href/text vocab. Ignored for the JSON/Markdown audiences. Omitting it reproduces the
 *   prior behaviour exactly (byte-identical), so every existing `project(plan, audience)` call is
 *   unaffected (additive).
 */
export function project(
  plan: UIPlan,
  audience: Audience,
  options?: RenderHtmlOptions,
): AudienceProjection {
  switch (audience) {
    case "human-html":
      return { audience, body: renderHtml(plan, undefined, options).html };
    case "agent-json":
      return { audience, body: projectJson(plan) };
    case "agent-markdown":
      return { audience, body: projectMarkdown(plan) };
    default: {
      // Exhaustiveness: a new Audience must be handled here.
      const _never: never = audience;
      throw new Error(`unsupported audience: ${String(_never)}`);
    }
  }
}

/**
 * Build a `project`-shaped function pre-bound to the given renderer {@link RenderHtmlOptions} (e.g.
 * `{ encapsulate: "shadow" }`). A deployment whose profile/`ever.yml` selects Shadow-DOM encapsulation
 * (016 FR-014) constructs its RenderEngine projector via this factory so EVERY `human-html` projection
 * is encapsulated, WITHOUT changing the bare {@link project} default. Additive: not calling it leaves
 * the byte-identical default in place.
 */
export function createProjector(
  options?: RenderHtmlOptions,
): (plan: UIPlan, audience: Audience) => AudienceProjection {
  return (plan, audience) => project(plan, audience, options);
}

/** Canonical JSON projection (stable key order ⇒ deterministic — NFR-001). */
export function projectJson(plan: UIPlan): string {
  return JSON.stringify(plan, canonicalKeyOrder, 2);
}

/** Markdown-outline projection of the component tree (FR-012). */
export function projectMarkdown(plan: UIPlan): string {
  const lines: string[] = [];
  lines.push(`# ${plan.catalogId} @ ${plan.catalogVersion}`);
  if (plan.meta?.intent) lines.push(`> intent: ${plan.meta.intent}`);
  lines.push("");
  walkMarkdown(plan.root, 0, lines);
  return lines.join("\n");
}

function walkMarkdown(node: UINode, depth: number, out: string[]): void {
  const indent = "  ".repeat(depth);
  const partial = node._partial ? " _(partial)_" : "";
  const propSummary = summarizeProps(node.props);
  out.push(`${indent}- **${node.component}**${propSummary}${partial}`);
  for (const child of node.children ?? []) {
    walkMarkdown(child, depth + 1, out);
  }
}

function summarizeProps(props: Record<string, unknown>): string {
  const keys = Object.keys(props).sort();
  if (keys.length === 0) return "";
  const pairs = keys.map((k) => `${k}=${JSON.stringify(props[k])}`);
  return ` (${pairs.join(", ")})`;
}

/**
 * A `JSON.stringify` replacer that emits object keys in sorted order for stable, byte-identical
 * output across runs (determinism gate). Arrays keep their index order.
 */
function canonicalKeyOrder(_key: string, value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = (value as Record<string, unknown>)[k];
    }
    return sorted;
  }
  return value;
}
