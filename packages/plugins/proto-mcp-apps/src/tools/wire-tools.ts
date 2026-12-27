/**
 * @ever-zero/proto-mcp-apps — wire existing tools to a projected `ui://` resource (FR-007, FR-008).
 *
 * For each tool defined by a day-0 protocol surface (@ever-zero/mcp / 009 — this plugin defines NO new
 * tools, it only WIRES existing ones), emit the per-tool metadata that associates it with the app:
 *
 *   _meta.ui = { resourceUri: <the resource's ui:// URI>, visibility: <from the policy> }
 *
 * Uses the CURRENT SEP-1865 form `_meta.ui.resourceUri`. The deprecated `_meta["ui/resourceUri"]`
 * form (removed pre-GA) MUST NEVER be emitted (FR-007) — `wireTools` returns only the current shape,
 * and the no-deprecated-form invariant is asserted by `wire-tools.test.ts`.
 *
 * Spec: FR-007, FR-008, FR-010 (additive — wires existing tools), acceptance #4/#6, quickstart §5.
 */

import type { Tool, ToolUiWiring, UiResource } from '../types.js';
import { decideVisibility } from './visibility-policy.js';

/**
 * Wire each tool to the resource. Returns one `ToolUiWiring` per tool, in input order, each carrying
 * the resource's `ui://` URI (current form) and the policy-derived visibility. The returned objects
 * are exactly what is attached to a tool as `_meta.ui` — never the deprecated `ui/resourceUri` key.
 */
export function wireTools(resource: UiResource, tools: readonly Tool[]): ToolUiWiring[] {
  return tools.map((tool) => {
    const { visibility } = decideVisibility(tool.nature);
    return {
      resourceUri: resource.uri, // CURRENT form: _meta.ui.resourceUri (never _meta["ui/resourceUri"])
      visibility,
    };
  });
}

/**
 * Attach the wiring onto a tool's `_meta` as the SEP-1865 `_meta.ui` block. Helper for the
 * contribution / integration path that mutates a tool descriptor in place is avoided — we return a
 * fresh `_meta` so callers stay immutable. Only the current `ui` key is written; the deprecated
 * `ui/resourceUri` key is never present on the returned object (FR-007).
 */
export function toToolMeta(wiring: ToolUiWiring): { ui: ToolUiWiring } {
  return { ui: { resourceUri: wiring.resourceUri, visibility: wiring.visibility } };
}
