/**
 * compliance-ops — the testable core of the `0 compliance` verb (039-risk-tiers; T041 / T045).
 * FR-012, FR-015, Principle 1 (data, never code), Principle 8/9.
 *
 * `0 compliance` is the operator face of the ALWAYS-ON native risk-tier governance ENGINE. It is a
 * THIN host surface: it READS the `GovernancePosture` the kernel resolved ONCE at boot
 * (`ResolvedRuntime.posture`, 039 U3) — it NEVER re-implements the engine — and it engages/clears the
 * critical-tier kill-switch as a DECLARATIVE DATA DIFF on `ever.yml` (`compliance.kill_switch.engaged`),
 * never a code change (Principle 1, FR-012). Engaging/resuming additionally drives the runtime
 * kill-switch (`@ever-zero/runtime` `createKillSwitch`) so the ACTIVE gate flips to deny-everything WITHOUT a
 * redeploy (the engaged flag is read LIVE through the kill-switch's `activeGate()`); the flip is itself
 * an attributable `GovernanceEvent` written through the swappable `AuditSink` (the in-memory default in
 * dev/test — creds-free).
 *
 * This module carries NO oclif/IO surface (the command file owns that + the ever.yml write); it stays a
 * pure, deterministic transform over the config + the resolved posture so it is unit-testable offline.
 * ever-zero-cli double-quote house style (mirrors `status-ops.ts`/`agents.ts`). Native-generic phrasing —
 * NO product/regulator names. Additive — no existing export removed/renamed.
 */

import { TIER_POSTURE, type AuditSink, type GovernancePosture } from "@ever-zero/core/governance";
import {
  applyPosture,
  createKillSwitch,
  InMemoryAuditSink,
  type RuntimeKillSwitch,
} from "@ever-zero/runtime";
import type { EverYml, ComplianceConfig } from "./ever-yml.js";

/** Narrow the open ever.yml record to its optional `compliance:` block (never mutates the input). */
function complianceBlock(config: EverYml): ComplianceConfig | undefined {
  const raw = (config as { compliance?: unknown }).compliance;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  return raw as ComplianceConfig;
}

/**
 * A GENERIC, host-local disclosure PRESENCE finding surfaced by `0 compliance show` (047 FR-007). Mirrors
 * the SEC package's `DisclosureFinding` STRUCTURALLY so no SEC type crosses the host seam (NFR-006) — the
 * `0 compliance` surface stays framework-agnostic (native-generic phrasing). Present/missing per required
 * disclosure key; the operator's declared-present set drives which are `present`.
 */
export interface DisclosureFindingView {
  readonly key: string;
  readonly rule: string;
  readonly status: "present" | "missing";
  readonly severity: "required" | "advisory";
}

/** Inputs to {@link describePosture} — the boot-resolved posture (when bound) + the engaged flag. */
export interface ComplianceShowInput {
  /** The posture the kernel resolved ONCE at boot (`ResolvedRuntime.posture`); absent ⇒ the default. */
  posture: GovernancePosture | undefined;
  /** Whether the declarative kill-switch is engaged (read from `compliance.kill_switch.engaged`). */
  killSwitchEngaged: boolean;
  /**
   * The boot-time OPT-IN framework disclosure findings (047 FR-007), when an opt-in compliance framework
   * (e.g. SEC) is selected — one present/missing result per required disclosure. ABSENT/empty ⇒ no
   * framework selected (the bare 039 posture — additive; no findings reported).
   */
  disclosures?: readonly DisclosureFindingView[];
}

/** The machine-readable `0 compliance` (bare) result — the resolved tier + posture + switch state. */
export interface ComplianceShowResult {
  tier: GovernancePosture["tier"];
  posture: GovernancePosture;
  killSwitchEngaged: boolean;
  /** `"boot"` when the kernel attached a posture; `"default"` when it fell back to `standard`. */
  source: "boot" | "default";
  /**
   * The boot-time disclosure present/missing findings (047 FR-007) — surfaced so a missing REQUIRED
   * disclosure is REPORTED, never silently assumed present (Acceptance #8). Empty when no opt-in
   * framework is selected.
   */
  disclosures: readonly DisclosureFindingView[];
  /** The count of REQUIRED disclosures still MISSING at boot (a quick attributable red-flag, FR-007). */
  missingRequiredDisclosures: number;
}

/**
 * Describe the resolved governance posture for `0 compliance` (bare). READS the boot result verbatim —
 * the engine already decided ONCE at boot (FR-015), so this never re-decides. When the kernel bound no
 * posture (no boot / pre-039), it falls back to the safe default tier `standard` (FR-002) — the engine
 * is always-on, so absence is reported as the default posture, never "no governance".
 *
 * 047 FR-007: when an opt-in compliance framework is selected, the boot-time disclosure findings are
 * surfaced here (present/missing per required disclosure) so `0 compliance show` REPORTS a missing
 * required disclosure at boot, never silently assuming it present. Empty when no framework is selected.
 */
export function describePosture(input: ComplianceShowInput): ComplianceShowResult {
  const posture = input.posture ?? TIER_POSTURE.standard;
  const disclosures = input.disclosures ?? [];
  const missingRequiredDisclosures = disclosures.filter(
    (d) => d.status === "missing" && d.severity === "required",
  ).length;
  return {
    tier: posture.tier,
    posture,
    killSwitchEngaged: input.killSwitchEngaged,
    source: input.posture ? "boot" : "default",
    disclosures,
    missingRequiredDisclosures,
  };
}

/** Whether the declarative kill-switch is engaged in this config (`compliance.kill_switch.engaged`). */
export function isKillSwitchEngaged(config: EverYml): boolean {
  return complianceBlock(config)?.kill_switch?.engaged === true;
}

/** Set `compliance.kill_switch.engaged` to `value`, returning a NEW doc (input never mutated, P1). */
function withKillSwitchEngaged(config: EverYml, value: boolean): EverYml {
  const block = complianceBlock(config) ?? {};
  const nextBlock: ComplianceConfig = {
    ...block,
    kill_switch: { ...(block.kill_switch ?? {}), engaged: value },
  };
  return { ...config, compliance: nextBlock };
}

/** Shared options for the kill-switch toggles — the config + the (swappable) audit sink. */
interface KillSwitchToggleOptions {
  config: EverYml;
  /** The swappable audit destination; defaults to the creds-free in-memory sink (dev/test). */
  sink?: AuditSink;
  /** The acting principal recorded on the engagement event (defaults to `"operator"`). */
  actor?: string;
}

/** The result of a kill-switch toggle — the new declarative doc + the live runtime control. */
export interface KillSwitchToggleResult {
  /** The new ever.yml doc carrying the flipped `compliance.kill_switch.engaged` flag (a data diff). */
  config: EverYml;
  /** The live runtime kill-switch whose `activeGate()` reflects the flip (no redeploy, T045). */
  runtime: RuntimeKillSwitch;
  /** Whether the switch is now engaged. */
  engaged: boolean;
}

/**
 * Build a runtime kill-switch over the critical-tier applied posture for the given config (T045). The
 * critical tier is the kill-switch-bearing posture; we apply it over the EXISTING (allow-all-baseline)
 * gate so the engaged switch flips the ACTIVE gate to deny-everything via the EXISTING `denyAllGate`.
 */
function runtimeKillSwitchFor(sink: AuditSink, actor: string): RuntimeKillSwitch {
  const applied = applyPosture(TIER_POSTURE.critical);
  return createKillSwitch({ applied, sink, actor });
}

/**
 * Engage the critical-tier kill-switch (`0 compliance kill --reason`). Writes
 * `compliance.kill_switch.engaged: true` as a reviewable DATA DIFF (Principle 1) AND engages the live
 * runtime kill-switch so the ACTIVE gate flips to deny-everything WITHOUT a redeploy (FR-012); the
 * engagement is an attributable `GovernanceEvent` through the audit sink. The input config is never
 * mutated (the new doc is returned for the caller to persist).
 */
export async function engageKillSwitch(
  options: KillSwitchToggleOptions & { reason: string },
): Promise<KillSwitchToggleResult> {
  const sink = options.sink ?? new InMemoryAuditSink();
  const actor = options.actor ?? "operator";
  const runtime = runtimeKillSwitchFor(sink, actor);
  await runtime.engage(options.reason);
  return {
    config: withKillSwitchEngaged(options.config, true),
    runtime,
    engaged: runtime.isEngaged(),
  };
}

/**
 * Resume from the kill-switch (`0 compliance resume`). Clears the declarative flag
 * (`compliance.kill_switch.engaged: false`) as a data diff AND resumes the live runtime control so the
 * ACTIVE gate restores the tier disposition WITHOUT a redeploy; the resume is audited (FR-012).
 */
export async function resumeKillSwitch(
  options: KillSwitchToggleOptions,
): Promise<KillSwitchToggleResult> {
  const sink = options.sink ?? new InMemoryAuditSink();
  const actor = options.actor ?? "operator";
  const runtime = runtimeKillSwitchFor(sink, actor);
  // Resume restores the tier disposition and emits exactly ONE attributable resume event — it never
  // synthesizes an engage (that would double-audit). After `resume`, the active gate is the tier
  // disposition and `isEngaged()` is false regardless of the prior on-disk flag (FR-012).
  await runtime.resume();
  return {
    config: withKillSwitchEngaged(options.config, false),
    runtime,
    engaged: runtime.isEngaged(),
  };
}
