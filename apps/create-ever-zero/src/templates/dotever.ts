/**
 * create-ever-zero — the `.ever/` skeleton emitter (FR-019; §13.1, Figure 6).
 *
 * `.ever/` is the framework-managed, committed, reviewable folder beside the content: the agent's
 * `instructions.md`, `state.json`, a curated `kit/`, the teaching `journal/`, and `evals/`. It is
 * clearly NOT the user's data. This module produces the FOLDER SKELETON only — it authors no kit
 * code (Constitution Principle 1: data repo stays code-free; `.ever/kit/` holds build inputs that
 * are populated downstream, not here).
 *
 * This module returns an in-memory description of files to write; the writer (scaffold/init-in-place)
 * performs the actual create-only I/O so the non-destructiveness discipline lives in one place.
 *
 * DONE(M2): the skeleton planner is PURE (it builds in-memory `PlannedFile[]`, no IO), so it moved
 * to `@ever-zero/core/onramp` (the plan's single source of truth, D10) and this file re-exports it — no
 * duplicate logic across the three on-ramps (T032). The names/shapes (`PlannedFile`,
 * `planDotEverSkeleton`, `planDotEverSkeletonInPlace`, `STATE_VERSION`, `IN_PLACE_INSTRUCTIONS_NOTE`)
 * are byte-identical; only their home moved. The IO-bound writer that consumes these planned files
 * stays in `apps/create-ever-zero/src/onramp/scaffold.ts` because `@ever-zero/core` is IO-free by design.
 */

export type { PlannedFile } from "@ever-zero/core/onramp";
export {
  STATE_VERSION,
  IN_PLACE_INSTRUCTIONS_NOTE,
  planDotEverSkeleton,
  planDotEverSkeletonInPlace,
} from "@ever-zero/core/onramp";
