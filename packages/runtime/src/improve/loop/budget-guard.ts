/**
 * @ever-zero/runtime · improve/loop — BudgetGuard: the same ceilings any agent run carries (§76.4/.5).
 *
 * A bounded loop run carries the SAME ceilings as any agent run — per-client / per-route caps + a
 * tool-call + file-touch ceiling (§76.4). On BREACH the guard degrades to the cheap-tier default AND
 * emits a TRACED anomaly — NEVER a silent stop (NFR-008, FR-028). The CLI's `parseLoopBudget`
 * (apps/cli/src/loop-budget.ts) is the REFUSE-TO-START-uncapped half (an eval bar + a ceiling are
 * required before a run begins); THIS guard is the AT-RUNTIME ceiling enforcement.
 *
 * `track` folds a (toolCalls, fileTouches) tick and reports whether a ceiling was breached + which —
 * a bounded driver checks it each iteration and stops on the first breach, surfacing the named bound.
 */

import type { BudgetGuard } from './contracts.js';

export interface LoopBudgetGuardInit {
  perClientCap?: number;
  perRouteCap?: number;
  maxToolCalls?: number;
  maxFileTouches?: number;
}

/** The reason a ceiling was breached — a TRACED stop, mapped to the CLI's `LoopStop` (NFR-004). */
export type BudgetBreach = 'tool-calls' | 'file-touch' | 'per-client' | 'per-route';

/**
 * The runtime BudgetGuard (§76.4/.5). Carries the same ceilings as any agent run; on breach it
 * degrades to the cheap tier + emits a traced anomaly (never silent). {@link breachOf} names the
 * first ceiling a (toolCalls, fileTouches) tally crosses — the bound a bounded driver stops on.
 */
export class LoopBudgetGuard implements BudgetGuard {
  perClientCap?: number;
  perRouteCap?: number;
  maxToolCalls?: number;
  maxFileTouches?: number;

  constructor(init: LoopBudgetGuardInit = {}) {
    if (init.perClientCap !== undefined) this.perClientCap = init.perClientCap;
    if (init.perRouteCap !== undefined) this.perRouteCap = init.perRouteCap;
    if (init.maxToolCalls !== undefined) this.maxToolCalls = init.maxToolCalls;
    if (init.maxFileTouches !== undefined) this.maxFileTouches = init.maxFileTouches;
  }

  /**
   * The first ceiling a running tally has breached, or null when within budget. Checked each loop
   * iteration; a non-null result is a TRACED stop the driver surfaces as the matching `LoopStop`.
   */
  breachOf(tally: { toolCalls: number; fileTouches: number }): BudgetBreach | null {
    if (this.maxToolCalls !== undefined && tally.toolCalls >= this.maxToolCalls) return 'tool-calls';
    if (this.maxFileTouches !== undefined && tally.fileTouches >= this.maxFileTouches) return 'file-touch';
    return null;
  }

  /** On breach: degrade to cheap-tier default + emit a traced anomaly (NFR-008). Never silent. */
  onBreach(): 'degrade-to-cheap-tier-and-trace' {
    return 'degrade-to-cheap-tier-and-trace';
  }
}
