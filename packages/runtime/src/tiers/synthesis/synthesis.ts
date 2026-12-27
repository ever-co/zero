/**
 * Tier-3 synthesis entry — now drives the self-healing compile loop (029, §9.3 / §75.3).
 *
 * The Tier-3 escape hatch sits on the COLD MISS PATH ONLY, behind the cache probe and the cheap
 * tiers (FR-013, NFR-002). For STREAMED renders the existing `synthesize()` (../tier3-synthesis.ts)
 * remains the TTFB path. For the CODEGEN path — where the model emits TS/TSX that must transpile,
 * clear the §58 gate, and load in the sandbox — this entry runs `controller.heal(...)` instead of a
 * single pass, handing the passing artifact to the cache + promotion loop (§8). On exhaustion it
 * returns a safe fallback (Tier-2 template / constrained DSL), never broken code (§9).
 *
 * This entry only SCHEDULES the heal loop; it re-implements nothing — the loop orchestrates the
 * Transformer / PolicyGate / Sandbox / AgentProvider / budget / cache seams (no vendor, NFR-007).
 *
 * Grounding: §9.3 (the heal loop on the Tier-3 path), §75.3 (the miss path), §8 (cache + promotion).
 */

import type {
  HealContext,
  HealController,
  HealOutcome,
  Tier3Intent,
} from './contracts.js';

/**
 * Run the Tier-3 CODEGEN path through the heal loop. Called only on a Tier-3 miss that emits novel
 * code (FR-013). The controller never throws on a generation failure — it returns a `fallback`
 * outcome the caller projects as a valid-by-construction render (FR-007).
 *
 * TODO(NEEDS-CLARIFICATION, 029 spec Clarification #4): partial-failure UX for a BACKGROUND route
 *   (030 tail) — a `fallback` outcome on a background build surfaces as `{ state: 'fell-back' }`
 *   (030 BuildOutcome) and must not block the rest of the tail. Routed to Governance.
 */
export async function synthesizeWithHeal(
  controller: HealController,
  intent: Tier3Intent,
  ctx: HealContext,
): Promise<HealOutcome> {
  return controller.heal(intent, ctx);
}
