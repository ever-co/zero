/**
 * @ever-zero/proto-mcp-apps — route an app-initiated `tools/call` through Ever Zero's grounding stack (FR-011).
 *
 * When the projected app calls back over the live `ui/*` bridge with `"app"` visibility, the call
 * MUST route through Ever Zero's NORMAL grounding/provenance/permission stack — the SAME path a human or
 * MCP request takes (FR-011, §27/§31). Host-side approval is ADDITIVE, not a replacement: a
 * `hostApproved: true` flag alone does NOT skip Ever Zero's grounding gate (FR-014, §4 "never trust
 * returned UI"; "no ambient authority").
 *
 * A call to a tool LACKING `"app"` visibility is rejected at THIS boundary, never silently executed
 * (FR-008, edge case).
 *
 * The `mutationApproval` option (`ever.schema.json`, default the stricter `host+ever`) selects the
 * SECOND gate (D8 / research Open Question 2 — resolved-by-default to `host+ever` pending Governance):
 *   - `host`      — host approval suffices for a mutating call; Ever Zero still grounds via `policy.run`.
 *   - `host+ever` — a MUTATING call additionally requires Ever Zero's OWN confirmation (`call.everApproved`)
 *                   BEFORE it routes; absent it, the boundary rejects with {@link EverApprovalRequiredError}.
 * Either way `policy.run` ALWAYS runs once admitted — the grounding gate is never skipped, and neither
 * approval flag is ever used to BYPASS it (FR-014, §4 "no ambient authority"). A read (non-mutating)
 * call is unaffected by `mutationApproval`. The tool's mutation nature is resolved via `mutatesOf`.
 *
 * Spec: FR-008, FR-011, FR-014, FR-024, acceptance #10, quickstart §7. Design: §4, §27/§31, §36.
 */

import type {
  AppToolCall,
  PolicyRunner,
  ToolResult,
  Visibility,
} from '../types.js';
import { isAppCallable } from '../tools/visibility-policy.js';

/** Thrown when the app surface calls a tool that is not app-callable (lacks "app" visibility). */
export class AppVisibilityError extends Error {
  constructor(tool: string) {
    super(
      `app-initiated call to "${tool}" rejected at the boundary: the tool lacks "app" visibility ` +
        `and MUST NOT be callable from the app surface (FR-008).`,
    );
    this.name = 'AppVisibilityError';
  }
}

/**
 * Thrown when `mutationApproval: 'host+ever'` is in force, the call MUTATES, and Ever Zero's own
 * confirmation (`call.everApproved`) was not obtained — the SECOND gate beyond host approval (FR-024).
 * The call is rejected at the boundary, never routed to `policy.run` (no ambient authority, §4).
 */
export class EverApprovalRequiredError extends Error {
  constructor(tool: string) {
    super(
      `app-initiated mutating call to "${tool}" rejected at the boundary: mutationApproval is ` +
        `"host+ever" and Ever Zero's own confirmation (everApproved) was not obtained — host approval ` +
        `alone does not suffice for a mutation under this policy (FR-024).`,
    );
    this.name = 'EverApprovalRequiredError';
  }
}

/** Resolves a tool name to its wired visibility (so the boundary can enforce app-callability). */
export type VisibilityLookup = (tool: string) => Visibility | undefined;

/**
 * Resolves a tool name to whether it MUTATES state (so the boundary can apply the `host+ever` gate to
 * mutating calls only). `undefined` (unknown tool) is treated as non-mutating for the gate — an
 * unknown/non-app-callable tool is already rejected by the visibility check ahead of it.
 */
export type MutatesLookup = (tool: string) => boolean | undefined;

/** Options for the callback router: the visibility + mutation lookups + the mutation-approval knob. */
export interface AppCallbackOptions {
  /** Resolve a tool's wired visibility; a tool unknown/lacking "app" is rejected at the boundary. */
  visibilityOf?: VisibilityLookup;
  /** Resolve whether a tool mutates; the `host+ever` second gate applies to mutating calls only. */
  mutatesOf?: MutatesLookup;
  /**
   * Mutation-approval policy (mirrors `ever.schema.json#mutationApproval`). `host` = host approval
   * suffices (Ever Zero still grounds); `host+ever` = Ever Zero adds its OWN gate for a mutating call (it must
   * carry `everApproved`). Default `host+ever` (stricter) pending Governance. Either way `policy.run`
   * always runs once admitted.
   */
  mutationApproval?: 'host' | 'host+ever';
}

/** The default mutation-approval policy (the stricter `host+ever`, fail-safe pending Governance). */
const DEFAULT_MUTATION_APPROVAL = 'host+ever' as const;

/**
 * Build the app-callback handler bound to Ever Zero's grounding/permission stack (`policy`). The returned
 * `handleAppCall` enforces app-callability at the boundary, applies the `mutationApproval` second
 * gate to MUTATING calls, then routes EVERY admitted call through `policy.run` — the same
 * grounding/provenance/permission path a human/MCP request takes (FR-011). Neither `hostApproved` nor
 * `everApproved` is ever used to BYPASS `policy.run`; they are additive gates ahead of it (FR-014).
 */
export function createAppCallbackHandler(
  policy: PolicyRunner,
  options: AppCallbackOptions = {},
): (call: AppToolCall) => Promise<ToolResult> {
  const visibilityOf = options.visibilityOf;
  const mutatesOf = options.mutatesOf;
  const mutationApproval = options.mutationApproval ?? DEFAULT_MUTATION_APPROVAL;

  return async function handleAppCall(call: AppToolCall): Promise<ToolResult> {
    // Boundary check: a tool lacking "app" visibility is rejected, never silently executed (FR-008).
    if (visibilityOf) {
      const visibility = visibilityOf(call.tool);
      if (!visibility || !isAppCallable(visibility)) {
        throw new AppVisibilityError(call.tool);
      }
    }

    // SECOND gate (FR-024): under `host+ever`, a MUTATING call requires Ever Zero's OWN confirmation in
    // addition to host approval. We can only apply it when the tool's nature is resolvable (mutatesOf);
    // a read call, or `host` mode, passes straight through to grounding. This gate runs BEFORE
    // `policy.run` and rejects — it never bypasses the grounding gate (the call below still always runs).
    if (mutationApproval === 'host+ever' && mutatesOf?.(call.tool) === true && call.everApproved !== true) {
      throw new EverApprovalRequiredError(call.tool);
    }

    // Route through Ever Zero's NORMAL grounding/provenance/permission stack (FR-011). host/ever approval
    // is additive: it travels on the call but never short-circuits this gate (FR-014, §4).
    return policy.run(call);
  };
}
