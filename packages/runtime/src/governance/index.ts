/**
 * @ever-zero/runtime · governance/index.ts — the runtime side of the native risk-tier governance ENGINE
 * (039-risk-tiers; native, generic phrasing — NO product/regulator names).
 *
 * The runtime APPLIES the posture the kernel resolved ONCE at boot over the EXISTING controls — it
 * SELECTS-and-TIGHTENS, never forks:
 *   - apply-posture.ts — select the EXISTING gate's disposition (allow/ask/deny-by-default) over
 *     `clearGate`, surface the permission-mode default + scope/audit flags (the absolute floor: the
 *     gate always exists, NFR-001);
 *   - tool-scope.ts    — tier-conditional least-privilege over the EXISTING `agentMayUse` scope
 *     semantics (`isToolInScope` alias) at high/critical;
 *   - audit.ts         — emit a GovernanceEvent for every gate decision/tool/skill/memory at
 *     high/critical via the swappable AuditSink (in-memory default), fail-closed on a missing/erroring
 *     mandated sink (NFR-002); off the path at low/standard (NFR-007);
 *   - kill-switch.ts   — flip the active gate to the EXISTING `denyAllGate` for the env, audited, no
 *     redeploy (critical).
 *
 * The seam contract + the fixed mapping live in @ever-zero/core/governance; this engine consumes them and
 * reaches every external capability through the resolved seams (gate + sink) only (CON-001 — no
 * vendor). @ever-zero/runtime double-quote house style.
 */

// --- apply the posture over the EXISTING gate (disposition selection) -------
export { applyPosture } from "./apply-posture.js";
export type { ApplyPostureOptions, AppliedPosture } from "./apply-posture.js";

// --- tier-conditional least-privilege tool scope (high/critical) ------------
export { agentMayUse, isToolInScope, enforceToolScope } from "./tool-scope.js";
export type { ScopedAgent } from "./tool-scope.js";

// --- governance-event audit (high/critical), fail-closed -------------------
export {
  createAuditor,
  primitiveToCapability,
  clearGateAudited,
  MandatedAuditError,
  InMemoryAuditSink,
} from "./audit.js";
export type { Auditor, AuditorOptions, Clock } from "./audit.js";

// --- the critical-tier kill-switch over the EXISTING denyAllGate ------------
export { createKillSwitch } from "./kill-switch.js";
export type { RuntimeKillSwitch, KillSwitchOptions } from "./kill-switch.js";
