/**
 * Resolve-once-at-boot of the always-on native risk-tier governance ENGINE (039-risk-tiers;
 * T033/T035/T046, U3).
 *
 * Runs at the kernel `resolve` phase, AFTER providers/runtime/materialize resolve (mirroring
 * `resolve-runtime.ts` / `resolve-materialize.ts`) BUT modelled on the 036 always-on layout
 * resolver: there is NO `providers:`/`compliance:`-as-selection entry that picks it — the engine is
 * ALWAYS-ON. A fixed default `GovernanceProvider` (the `TIER_POSTURE` mapping) binds with no plugin
 * required; the declared `risk_tier` (default `standard`, FR-002) resolves ONCE into a coordinated
 * `GovernancePosture` that the EXISTING gate + five-mode model + tool-scope CONSUME (the per-request
 * gate path is unchanged — no new hot-path decision, NFR-007). A 047 framework later contributes
 * BEHIND this seam; it never WINS the token.
 *
 * This unit:
 *   1. reads the host-parsed `compliance:` block from the selection (T032) — `risk_tier` already
 *      validated at `Selection` construction (FR-016);
 *   2. resolves the tier through the default (or an injected) `GovernanceProvider` ONCE (FR-015) and
 *      FREEZES the posture for the process lifetime;
 *   3. FAILS CLOSED if a mandated-audit tier (high/critical) has no resolvable `AuditSink`
 *      (refuse-to-boot, Acceptance #9 / NFR-002 — `TODO: [NEEDS CLARIFICATION]` refuse-to-boot vs
 *      degrade-to-deny);
 *   4. runs the framework minimum-tier HANDSHAKE (T035, FR-018): a stand-in 047 framework declaring
 *      a `minTier` above the active tier is a CONFIG ERROR; one whose minimum is met TIGHTENS the
 *      floor through `floorGuard` (a loosening framework is rejected);
 *   5. logs the tier + postures + source once (FR-015).
 *
 * NOT-YET-BUILT DEP (047 framework registry): handled additively WITHOUT any 047 package. The
 * framework contribution is a MINIMAL local placeholder ({ name, minTier?, tighten? }) driven by
 * SCRIPTED FAKES in tests — no real registry, no regulator named. Audit/kill-switch transport
 * secrets are resolved BY NAME through the injected secrets boundary (FR-020, Principle 9) — never
 * inlined.
 *
 * Vendor-free: imports only the structural governance seam types + the pure mapping/orderings from
 * `@ever-zero/core`, plus the kernel's own selection + floor-guard. No model, no network. NATIVE spec =>
 * GENERIC phrasing (no product/regulator names). @ever-zero/kernel SINGLE-quote house style.
 *
 * @ever-zero/kernel · packages/kernel/src/lifecycle/governance-resolve.ts
 */

import {
  TIER_POSTURE,
  DEFAULT_RISK_TIER,
  compareRiskTier,
} from '@ever-zero/core';
import type {
  GovernancePosture,
  GovernanceProvider,
  GovernanceContext,
  AuditSink,
  RiskTier,
} from '@ever-zero/core';
import { Selection } from '../config/select.js';
import { floorGuard, type PostureContribution } from './floor-guard.js';

/**
 * The `ever.yml` LAYER key the governance block lives under (`compliance:`). Unlike a provider
 * `providers:` layer this is NOT a winner-take-all selection — the engine is always-on; the key only
 * carries WHAT posture resolves. Exported for diagnostics / `0 why`-style lookups.
 */
export const GOVERNANCE_SELECTION_LAYER = 'compliance';

/** The plugin-name-style source label for the always-on default governance resolver. */
const DEFAULT_GOVERNANCE_SOURCE = 'native';

/**
 * A MINIMAL local placeholder for a 047-style framework contribution (no real registry, no 047
 * package). `minTier` is the framework's declared minimum required tier (FR-018); `tighten` is its
 * tier-conditional posture contribution, applied through `floorGuard` (tighten-only). Driven by
 * scripted fakes in tests. 047 owns the real registry/shape later.
 */
export interface FrameworkContribution {
  /** The opaque framework token (a neutral stand-in in tests; 047 owns the real values). */
  name: string;
  /** The minimum required tier; selecting it under a lower active tier is a config error (FR-018). */
  minTier?: RiskTier;
  /** The tier-conditional posture contribution (tighten-only — folded through `floorGuard`). */
  tighten?: PostureContribution['tighten'];
}

/** Inputs the kernel hands {@link resolveGovernance} once at boot. */
export interface ResolveGovernanceInit {
  /** The normalized ever.yml selection surface (reads the `compliance:` block here). */
  readonly selection: Selection;
  /**
   * The governance seam impl. Absent ⇒ the always-on default (the fixed `TIER_POSTURE` mapping), so
   * the engine resolves with NO plugin (FR-019, the 036-style always-on pattern). A 047 framework
   * later contributes BEHIND this seam via {@link ResolveGovernanceInit.frameworks}, not by winning
   * the token.
   */
  readonly provider?: GovernanceProvider;
  /**
   * The active audit sink (the 047/host-provided destination for `GovernanceEvent`s). A
   * mandated-audit tier (high/critical) with NO resolvable sink FAILS CLOSED (Acceptance #9).
   */
  readonly auditSink?: AuditSink;
  /**
   * Named-secret resolver for any audit/kill-switch transport secret (FR-020, Principle 9 — by NAME
   * only). Threaded onto the {@link GovernanceContext}; the engine never reads a secret value from
   * `ever.yml`. The kernel passes the existing secrets boundary here.
   */
  readonly resolveSecret?: (name: string) => Promise<string | undefined>;
  /**
   * Stand-in 047 framework contributions (SCRIPTED FAKES in tests; the real registry is 047). Each
   * is run through the minimum-tier handshake (FR-018) + `floorGuard` (tighten-only, FR-014).
   */
  readonly frameworks?: readonly FrameworkContribution[];
  /** Boot-time log sink for the tier + postures + source line (FR-015). Default: no-op. */
  readonly log?: (message: string) => void;
}

/** The resolved governance binding — the frozen posture + the source that produced it. */
export interface GovernanceResolution {
  /** The coordinated posture resolved ONCE at boot, frozen for the process lifetime (FR-015). */
  readonly posture: GovernancePosture;
  /** The source plugin name (`'native'` for the always-on default) — for diagnostics + `0 why`. */
  readonly source: string;
}

/**
 * The always-on default `GovernanceProvider`: maps the declared tier straight through the fixed
 * `TIER_POSTURE` mapping (FR-005/006/007/008). Deterministic + pure; binds with no plugin (FR-019).
 */
const DEFAULT_GOVERNANCE_PROVIDER: GovernanceProvider = {
  resolve(tier: RiskTier): GovernancePosture {
    return TIER_POSTURE[tier];
  },
};

/**
 * Resolve the always-on governance posture ONCE at boot. Returns the frozen
 * {@link GovernanceResolution} (the posture + the source). Throws when a mandated-audit tier has no
 * resolvable sink (fail-closed, Acceptance #9) or when a framework's minimum tier is unmet / a
 * contribution would loosen the floor (FR-018/FR-014). The per-request gate path never re-resolves
 * (NFR-007) — this runs exactly once.
 */
export async function resolveGovernance(
  init: ResolveGovernanceInit,
): Promise<GovernanceResolution> {
  const policy = init.selection.compliance();
  // `risk_tier` is validated at `Selection` construction (FR-016); absent ⇒ the safe default (FR-002).
  const tier: RiskTier = policy?.risk_tier ?? DEFAULT_RISK_TIER;

  const provider = init.provider ?? DEFAULT_GOVERNANCE_PROVIDER;
  const source = init.provider !== undefined ? 'selected' : DEFAULT_GOVERNANCE_SOURCE;

  const ctx: GovernanceContext = {};
  if (init.auditSink !== undefined) ctx.auditSink = init.auditSink;
  if (init.resolveSecret !== undefined) ctx.resolveSecret = init.resolveSecret;

  // (2) Resolve the tier through the seam ONCE (FR-015).
  let posture: GovernancePosture = await provider.resolve(tier, ctx);

  // (4) Framework minimum-tier handshake (T035, FR-018) + tighten-only floor (FR-014). Run BEFORE the
  // audit-sink check so a framework that RAISES the floor into a mandated-audit tier is still subject
  // to the fail-closed sink requirement below.
  posture = applyFrameworks(posture, init.frameworks ?? []);

  // (3) Fail closed: a mandated-audit tier with no resolvable sink refuses to boot (Acceptance #9,
  // NFR-002). TODO: [NEEDS CLARIFICATION] refuse-to-boot vs degrade-to-deny on a missing mandated
  // sink — the proposed default (and the one implemented here) is refuse-to-boot.
  if (posture.auditMandated && init.auditSink === undefined) {
    throw new Error(
      `governance: tier '${posture.tier}' mandates an audit trail but no AuditSink is resolvable ` +
        `(fail-closed, Acceptance #9 / NFR-002 — provide an audit sink or lower the tier)`,
    );
  }

  const frozen = Object.freeze({ ...posture });
  const resolution: GovernanceResolution = Object.freeze({ posture: frozen, source });

  // (5) Log the tier + postures + source ONCE (FR-015).
  emitResolveLog(init.log, resolution);

  return resolution;
}

/**
 * Run each stand-in framework's minimum-tier handshake (FR-018) then fold its tighten-only
 * contribution through {@link floorGuard} (FR-014). A framework whose `minTier` exceeds the active
 * tier is a CONFIG ERROR (never a silent enable); a contribution that loosens any axis is rejected by
 * the floor-guard. 047 owns the real registry — this is the ENGINE-SIDE handshake only.
 */
function applyFrameworks(
  active: GovernancePosture,
  frameworks: readonly FrameworkContribution[],
): GovernancePosture {
  let posture = active;
  for (const fw of frameworks) {
    if (fw.minTier !== undefined && compareRiskTier(fw.minTier, posture.tier) > 0) {
      throw new Error(
        `governance: framework '${fw.name}' requires a minimum tier of '${fw.minTier}', ` +
          `but the active tier is '${posture.tier}' (FR-018 — raise risk_tier or remove the framework)`,
      );
    }
    const contribution: PostureContribution = {};
    if (fw.minTier !== undefined) contribution.minTier = fw.minTier;
    if (fw.tighten !== undefined) contribution.tighten = fw.tighten;
    posture = floorGuard(posture, contribution);
  }
  return posture;
}

/** Emit the boot-time tier + postures + source line on the (optional) log sink (FR-015). */
function emitResolveLog(
  log: ((message: string) => void) | undefined,
  resolution: GovernanceResolution,
): void {
  if (log === undefined) return;
  const p = resolution.posture;
  log(
    `governance resolved once at boot: tier='${p.tier}' source='${resolution.source}' ` +
      `posture={ permissionModeDefault='${p.permissionModeDefault}', gateDisposition='${p.gateDisposition}', ` +
      `auditMandated=${p.auditMandated}, toolScopeEnforced=${p.toolScopeEnforced}, ` +
      `killSwitchEnabled=${p.killSwitchEnabled} }`,
  );
}
