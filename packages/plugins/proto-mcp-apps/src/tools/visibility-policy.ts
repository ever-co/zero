/**
 * @ever-zero/proto-mcp-apps — the deterministic tool visibility policy (FR-008, §36).
 *
 * Maps a tool's nature (read vs. mutate vs. model-only) to its `_meta.ui.visibility` array and the
 * host-approval requirement:
 *
 *   modelOnly         -> { visibility: ["model"],        requiresHostApproval: false }  // NOT app-callable
 *   read  (mutates=0) -> { visibility: ["model","app"],  requiresHostApproval: false }
 *   mutate(mutates=1) -> { visibility: ["model","app"],  requiresHostApproval: true  }  // "app" gated by approval
 *
 * Invariants: a tool lacking `"app"` MUST NOT be callable from the app surface (enforced at the
 * boundary by `bridge/app-callback.ts`); a mutating tool that IS app-callable carries `"app"` ONLY
 * together with `requiresHostApproval: true` (§36 "mutating tools require 'app' plus host approval").
 *
 * D8 / research Open Question 2 (whether Ever Zero adds its OWN confirmation beyond host approval for
 *   app-initiated mutations) is resolved-by-default to the stricter `host+ever` and REALIZED in
 *   `bridge/app-callback.ts`: this policy records `requiresHostApproval` (the host gate), and the
 *   callback boundary adds Ever Zero's second gate for mutating calls per `ever.schema.json#mutationApproval`
 *   (a mutating call under `host+ever` requires `everApproved`). See docs/specs/025-mcp-apps-projection/.
 *
 * Spec: FR-008, acceptance #5, edge case, quickstart §5.
 */

import type { ToolNature, Visibility, VisibilityDecision, VisibilityPolicy } from '../types.js';

/** The visibility token that makes a tool callable from the app surface. */
const APP_TOKEN = 'app' as const;
/** Read/mutate default — both model and app may call (subject to approval for mutate). */
const MODEL_AND_APP: Visibility = ['model', 'app'];
/** Model-only — explicitly excluded from the app surface. */
const MODEL_ONLY: Visibility = ['model'];

/**
 * The deterministic visibility policy. `modelOnly` wins over `mutates` (an author who marks a tool
 * model-only keeps it off the app surface regardless of mutation).
 */
export const decideVisibility: VisibilityPolicy = (nature: ToolNature): VisibilityDecision => {
  if (nature.modelOnly) {
    return { visibility: MODEL_ONLY, requiresHostApproval: false };
  }
  if (nature.mutates) {
    // "app" is present, but a UI-initiated call MUST be host-approved (FR-008).
    return { visibility: MODEL_AND_APP, requiresHostApproval: true };
  }
  return { visibility: MODEL_AND_APP, requiresHostApproval: false };
};

/** True iff a tool with this visibility may be called from the app surface (contains "app"). */
export function isAppCallable(visibility: Visibility): boolean {
  // `Visibility` is a tuple of the literal 'model' | 'app'; `.some` over it needs no cast.
  return visibility.some((token) => token === APP_TOKEN);
}
