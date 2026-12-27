/**
 * @ever-zero/runtime · improve/loop — AutonomyPolicy.mayAutoMerge(): graduated per-route autonomy.
 *
 * A gated-PASS proposal does NOT auto-merge by default (FR-027, D9). Autonomy is EARNED per route and
 * only after a LONG, STABLE, HIGH-FAITHFULNESS history — and even then only when the operator has set
 * a bar (the exact value is OPEN in the design, §28; it is OPERATOR-SET, never hard-coded). So:
 *
 *   - {@link DefaultAutonomyPolicy.default} is `'human-approved'` everywhere (the safe floor).
 *   - A route may auto-merge ONLY when ALL hold:
 *       (a) the operator has explicitly dialled the route to `'auto-merge'` in {@link perRoute}; AND
 *       (b) an {@link autoBar} is set (an operator decision — no bar ⇒ NEVER auto-merge); AND
 *       (c) THIS gate cleared (`result === 'pass'`, no faithfulness/policy/golden regression); AND
 *       (d) the route's recorded faithfulness history meets the bar: ≥ `faithfulnessNonRegressionCycles`
 *           consecutive non-regressing cycles AND every recent golden score ≥ `goldenMin`.
 *
 * Any missing condition → `human-approved` (reviewed-PR). The policy HARD-CODES no threshold: the
 * bar arrives via {@link AutonomyPolicyInit.autoBar}, and the history is fed in via
 * {@link recordCycle}. With no operator configuration the policy is the safe default for every route.
 */

import type { AutonomyPolicy, EvalGateResult } from './contracts.js';

/** One recorded gate cycle for a route: its golden floor + whether it regressed (the history input). */
export interface AutonomyCycle {
  /** the minimum golden/faithfulness score observed this cycle. */
  goldenMin: number;
  /** true ⇒ a regression occurred this cycle (resets the consecutive non-regression streak). */
  regressed: boolean;
}

export interface AutonomyPolicyInit {
  /** per-route dial; a route absent here is `human-approved` (the default). Operator-set (D9). */
  perRoute?: Record<string, 'human-approved' | 'auto-merge'>;
  /**
   * the OPERATOR-SET bar (never hard-coded, §28/D9). When ABSENT, NO route may auto-merge (the
   * operator has not opted any route into autonomy). When present:
   *   - `goldenMin` — every recent cycle's golden floor must be ≥ this.
   *   - `faithfulnessNonRegressionCycles` — this many consecutive non-regressing cycles are required.
   */
  autoBar?: { goldenMin?: number; faithfulnessNonRegressionCycles?: number };
}

/**
 * The default graduated-autonomy policy (FR-027, D9). `mayAutoMerge` returns true ONLY when the route
 * is operator-dialled to auto-merge, an operator bar is set, THIS gate passed, AND the route's
 * recorded history meets the bar. Otherwise `human-approved`. No threshold is hard-coded.
 */
export class DefaultAutonomyPolicy implements AutonomyPolicy {
  readonly default = 'human-approved' as const;
  perRoute: Record<string, 'human-approved' | 'auto-merge'>;
  autoBar?: { goldenMin?: number; faithfulnessNonRegressionCycles?: number };
  /** per-route recorded gate-cycle history (oldest → newest) — the earned-autonomy evidence. */
  private readonly history = new Map<string, AutonomyCycle[]>();

  constructor(init: AutonomyPolicyInit = {}) {
    this.perRoute = { ...(init.perRoute ?? {}) };
    if (init.autoBar !== undefined) this.autoBar = { ...init.autoBar };
  }

  /** Record one gate cycle for a route (feeds the earned-autonomy history). Returns `this` to chain. */
  recordCycle(route: string, cycle: AutonomyCycle): this {
    const list = this.history.get(route) ?? [];
    list.push(cycle);
    this.history.set(route, list);
    return this;
  }

  /** The recorded cycles for a route (oldest → newest), for inspection/tests. */
  cyclesFor(route: string): readonly AutonomyCycle[] {
    return this.history.get(route) ?? [];
  }

  /**
   * Decide whether a gated-PASS proposal may auto-merge on `route` (FR-027). All of (a)–(d) above must
   * hold; otherwise the proposal stays human-approved (reviewed-PR). A gate that did not pass NEVER
   * auto-merges regardless of history.
   */
  mayAutoMerge(route: string, gate: EvalGateResult): boolean {
    // (c) this gate must have PASSED — a blocked proposal never auto-merges.
    if (gate.result !== 'pass') return false;
    // (a) the route must be explicitly operator-dialled to auto-merge.
    if (this.perRoute[route] !== 'auto-merge') return false;
    // (b) an operator bar must be set — no bar ⇒ no autonomy (the operator opted nothing in).
    const bar = this.autoBar;
    if (bar === undefined) return false;

    const cycles = this.history.get(route) ?? [];
    const required = bar.faithfulnessNonRegressionCycles ?? 0;
    // (d.i) a LONG history: at least `required` recorded cycles, and the last `required` of them are
    //       all non-regressing (a single recent regression breaks the streak).
    if (required > 0) {
      if (cycles.length < required) return false;
      const recent = cycles.slice(-required);
      if (recent.some((c) => c.regressed)) return false;
    }
    // (d.ii) HIGH faithfulness: every recent golden floor must be ≥ the operator's goldenMin.
    if (bar.goldenMin !== undefined) {
      const recent = required > 0 ? cycles.slice(-required) : cycles;
      if (recent.length === 0) return false; // no evidence ⇒ no autonomy
      if (recent.some((c) => c.goldenMin < bar.goldenMin!)) return false;
    }
    return true;
  }
}
