/**
 * @ever-zero/plugin-self-building — the tunable policy thresholds (synthesis-gate.policy.md).
 *
 * These are the operational knobs the synthesis pipeline reads: the faithfulness floor (the
 * anti-thin-content guardrail, §8.1/FR-017), the anomaly/rate-gating parameters (FR-016), and the
 * autonomy tiers (route CREATION stricter than prebake/IA tweak, FR-011). They are DATA the loop
 * reads, never a *.config.ts the loop executes (Principle 1; the policy is "data about a policy").
 *
 * The exact thresholds/classifier are a [NEEDS CLARIFICATION] flagged for the security pass
 * (§24/§56) — the values here are conservative, documented defaults, deliberately overridable. Every
 * default is exported as a NAMED constant so a downstream policy can reference (not re-derive) it, and
 * {@link resolveConfig} VALIDATES the merged result so a typo in a policy override fails loudly at
 * construction rather than silently mis-gating a synthesis pass.
 */

import type { ShapeDimension } from './contracts.js';

/* ------------------------------------------------------------------ named default constants */

/** The default faithfulness floor a proposal must clear (§8.1, FR-017). */
export const DEFAULT_FAITHFULNESS_FLOOR = 0.7;
/** The default STRICTER faithfulness bar route CREATION must clear (FR-011). */
export const DEFAULT_ROUTE_CREATION_FAITHFULNESS_BAR = 0.8;
/** The default minimum organic demand a cluster needs before it may drive creation (FR-016). */
export const DEFAULT_MIN_DEMAND = 5;
/** The default minimum distinct exemplars below which a cluster is treated as one source (FR-016). */
export const DEFAULT_MIN_DISTINCT_EXEMPLARS = 3;
/** The default factor a manufactured-looking weight is damped by (FR-016). */
export const DEFAULT_SPIKE_DAMPING_FACTOR = 0.25;
/**
 * The default fraction-of-weight-in-one-recency-window above which a cluster is treated as a burst.
 * Previously hard-coded as `> 0.8` in the anomaly gate; surfaced here as overridable policy.
 */
export const DEFAULT_BURST_FRACTION_THRESHOLD = 0.8;
/**
 * The default minimum NORMALIZED Shannon source-diversity entropy a cluster's exemplar-source
 * distribution must hold to look organic. In [0,1]: 1.0 = the weight is spread evenly across many
 * distinct sources (organic); ~0 = it is concentrated in one source (a single manufactured origin).
 * Below this floor the cluster's weight is damped (a low-diversity spike cannot clear `minDemand` on
 * its own). Default 0.5 — a cluster needs at least half the entropy of a uniform distribution over
 * its sources. OPTIONAL with a back-compatible default so existing callers see NO behavior change
 * (the entropy gate only ever damps demand the burst/few-exemplar gates would already scrutinize, and
 * a healthy multi-source cluster sits well above 0.5).
 */
export const DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY = 0.5;

/* ------------------------------------------------------------ route-creation autonomy modes */

/**
 * How the autonomous route-CREATION gate treats a brand-new public URL (synthesis-gate.policy.md §3,
 * FR-011). Creating a new route is higher-stakes than tweaking
 * an existing one, so there is a configurable 3-way choice — DEFAULT
 * {@link DEFAULT_ROUTE_CREATION_MODE} (`'probation'`):
 *
 *   - `'higher-bar'`    — the PRIOR behavior, kept reachable by config: a new route must clear the
 *     STRICTER {@link SelfBuildingConfig.routeCreationFaithfulnessBar} AND lands reviewed-PR-first
 *     (autonomous only after {@link SelfBuildingConfig.routeCreationAutonomyEarned}).
 *   - `'probation'`     — the DEFAULT: a newly auto-created route SERVES sooner (autonomously, no
 *     reviewed-PR wait) but in a `noindex`, MONITORED "probation" state — held out of the sitemap
 *     until it clears the probation window/criteria (the indexing/promotion seam, FR-008/§14). It
 *     still clears the stricter faithfulness bar to be ADMITTED; probation gates EXPOSURE, not truth.
 *   - `'same-as-edits'` — a new route clears the SAME bar as an edit of an existing route (the plain
 *     {@link SelfBuildingConfig.faithfulnessFloor}) and follows the edit autonomy path — the fastest
 *     autonomy, the least guarding.
 *
 * Editing an EXISTING route (any non-`route-set` shape dimension) is UNAFFECTED by this knob.
 */
export type RouteCreationMode = 'higher-bar' | 'probation' | 'same-as-edits';

/**
 * The DEFAULT route-creation mode: `'probation'` — a new route serves
 * sooner but `noindex`-monitored until it proves out. The prior `'higher-bar'` behavior stays
 * reachable by config (Constitution P10 — self-improvement reviewable + reversible; P3 deterministic).
 */
export const DEFAULT_ROUTE_CREATION_MODE: RouteCreationMode = 'probation';

/** The valid {@link RouteCreationMode} values, for the {@link validateConfig} membership check. */
export const ROUTE_CREATION_MODES: readonly RouteCreationMode[] = [
  'higher-bar',
  'probation',
  'same-as-edits',
];

/**
 * The default organic engagement a probationary route must accrue before it is PROMOTED out of
 * probation (`noindex → index`, into the sitemap). Mirrors the engagement-promotion floor the
 * indexing seam already uses (seams.ts `DEFAULT_PROMOTION_ENGAGEMENT`) so a probation route graduates
 * on the SAME proven-demand signal — the probation "window/criteria" is this accrued, monitored demand.
 */
export const DEFAULT_PROBATION_MIN_ENGAGEMENT = 10;

/** Anomaly/rate-gating parameters against manufactured demand (FR-016). */
export interface AnomalyConfig {
  /** A cluster below this organic demand never drives creation (kills singleton-probe noise). */
  minDemand: number;
  /** A cluster with fewer distinct exemplars than this is treated as a single manufactured source. */
  minDistinctExemplars: number;
  /**
   * If a cluster's weight is concentrated in a burst (most counts share the same lastSeen window),
   * its effective weight is damped by this factor — a spike alone cannot push it over `minDemand`.
   * In [0,1]: 0 fully zeroes a manufactured spike, 1 disables damping (NOT recommended).
   */
  spikeDampingFactor: number;
  /**
   * The fraction of a cluster's weight that must sit in its single busiest recency window for the
   * cluster to be treated as a burst (then damped). In (0,1]; default {@link DEFAULT_BURST_FRACTION_THRESHOLD}
   * (0.8). OPTIONAL with a back-compatible default so existing callers see no behavior change.
   */
  burstFractionThreshold?: number;
  /**
   * The minimum NORMALIZED Shannon entropy of a cluster's exemplar-SOURCE distribution below which the
   * cluster is treated as manufactured (a few sources astroturfing demand) and its weight is damped by
   * {@link spikeDampingFactor}. In [0,1]; default {@link DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY} (0.5).
   * This is the deterministic "source-diversity entropy" detector the security pass calls for (FR-016,
   * §24/§56): real organic demand comes from MANY distinct sources (high entropy); a fabricated spike
   * concentrates in one/few (low entropy). OPTIONAL with a back-compatible default — a multi-source
   * organic cluster sits well above the floor, so existing callers see no behavior change.
   */
  minSourceDiversityEntropy?: number;
}

/**
 * The autonomy policy for SHAPE changes — specifically how route CREATION is gated relative to an
 * edit of an existing route (synthesis-gate.policy.md §3, FR-011). Additive + OPTIONAL: every field
 * has a back-compatible default so an existing caller that passes no `autonomy` block sees the
default (`routeCreation: 'probation'`).
 */
export interface AutonomyConfig {
  /**
   * The route-CREATION gate mode. DEFAULT
   * {@link DEFAULT_ROUTE_CREATION_MODE} (`'probation'`). See {@link RouteCreationMode} for the three
   * modes. The prior `'higher-bar'` behavior stays reachable by setting this explicitly.
   */
  routeCreation?: RouteCreationMode;
  /**
   * Under `routeCreation: 'probation'`, the minimum accrued organic engagement a freshly-created
   * route must earn before it is PROMOTED out of probation into the sitemap (`noindex → index`).
   * DEFAULT {@link DEFAULT_PROBATION_MIN_ENGAGEMENT} (10). OPTIONAL with a back-compatible default;
   * ignored under the other two modes. This is the configurable probation WINDOW/criteria (FR-008/§14).
   */
  probationMinEngagement?: number;
}

/** The full self-building policy the pipeline is constructed with. */
export interface SelfBuildingConfig {
  /**
   * The faithfulness floor a proposal MUST clear. At/above ⇒ may proceed; below ⇒ degrade to a
   * content gap, never ship a thin page (§8.1, FR-017, synthesis-gate.policy.md §2). In [0,1].
   */
  faithfulnessFloor: number;
  /**
   * The STRICTER faithfulness bar route CREATION must clear at the gate (a new public URL is
   * higher-stakes than a prebake/IA tweak — FR-011, synthesis-gate.policy.md §3). In [0,1], >= floor.
   */
  routeCreationFaithfulnessBar: number;
  anomaly: AnomalyConfig;
  /**
   * Which shape dimensions MAY commit autonomously once their evals are trusted. Route CREATION
   * (`route-set`) is deliberately ABSENT by default — human-reviewed at first (FR-011).
   */
  autonomousDimensions: readonly ShapeDimension[];
  /** Whether route CREATION may EVER go autonomous (after the higher bar is consistently met). */
  routeCreationAutonomyEarned: boolean;
  /**
   * The autonomy policy for shape changes — the route-CREATION gate mode + its probation window
   * (synthesis-gate.policy.md §3, FR-011). OPTIONAL with a
   * back-compatible default ({@link DEFAULT_CONFIG}'s `autonomy`, `routeCreation: 'probation'`).
   */
  autonomy?: AutonomyConfig;
}

/**
 * Resolve the EFFECTIVE route-creation mode from a (possibly partial) config: the configured
 * `autonomy.routeCreation` if present, else the default {@link DEFAULT_ROUTE_CREATION_MODE}
 * (`'probation'`). One reader so the gate (autonomy.ts) + the indexing seam selection never
 * re-derive the default independently.
 */
export function routeCreationMode(config: SelfBuildingConfig): RouteCreationMode {
  return config.autonomy?.routeCreation ?? DEFAULT_ROUTE_CREATION_MODE;
}

/**
 * The EFFECTIVE probation engagement window for a config: the configured `autonomy.probationMinEngagement`
 * if a finite, non-negative number, else {@link DEFAULT_PROBATION_MIN_ENGAGEMENT}. The criteria a
 * probationary route clears to graduate `noindex → index` (FR-008/§14).
 */
export function probationMinEngagement(config: SelfBuildingConfig): number {
  const v = config.autonomy?.probationMinEngagement;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_PROBATION_MIN_ENGAGEMENT;
}

/**
 * Conservative, documented defaults. Route CREATION is reviewed-PR-only and held to a strictly
 * higher faithfulness bar; prebake/IA/rendering tweaks of existing routes may earn autonomy.
 *
 * TODO(M2): the exact anomaly threshold + detection method and the faithfulness bars are owned by
 *   the security/eval passes (§24/§56, 017-eval-harnesses) — these are placeholders until those land.
 */
export const DEFAULT_CONFIG: SelfBuildingConfig = {
  faithfulnessFloor: DEFAULT_FAITHFULNESS_FLOOR,
  routeCreationFaithfulnessBar: DEFAULT_ROUTE_CREATION_FAITHFULNESS_BAR,
  anomaly: {
    minDemand: DEFAULT_MIN_DEMAND,
    minDistinctExemplars: DEFAULT_MIN_DISTINCT_EXEMPLARS,
    spikeDampingFactor: DEFAULT_SPIKE_DAMPING_FACTOR,
    burstFractionThreshold: DEFAULT_BURST_FRACTION_THRESHOLD,
    minSourceDiversityEntropy: DEFAULT_MIN_SOURCE_DIVERSITY_ENTROPY,
  },
  // route-set (route CREATION) is intentionally NOT autonomous by default (FR-011).
  autonomousDimensions: ['rendering'],
  routeCreationAutonomyEarned: false,
  // The default: a new route serves sooner but `noindex`-monitored on
  // probation until it proves out (RouteCreationMode). `'higher-bar'` stays reachable by config.
  autonomy: {
    routeCreation: DEFAULT_ROUTE_CREATION_MODE,
    probationMinEngagement: DEFAULT_PROBATION_MIN_ENGAGEMENT,
  },
};

/* ------------------------------------------------------------------------------- validation */

/** Thrown when a resolved {@link SelfBuildingConfig} is internally inconsistent or out of range. */
export class SelfBuildingConfigError extends Error {
  constructor(message: string) {
    super(`@ever-zero/plugin-self-building: invalid config — ${message}`);
    this.name = 'SelfBuildingConfigError';
  }
}

/** Assert a number is finite and within an inclusive range, else throw a {@link SelfBuildingConfigError}. */
function assertInRange(label: string, value: number, min: number, max: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SelfBuildingConfigError(`${label} must be a finite number (got ${String(value)}).`);
  }
  if (value < min || value > max) {
    throw new SelfBuildingConfigError(`${label} must be in [${min}, ${max}] (got ${value}).`);
  }
}

/**
 * Validate a fully-resolved config: faithfulness scores are probabilities in [0,1], the route bar is
 * never BELOW the floor (a stricter gate must be >= the floor, FR-011), and the anomaly knobs are in
 * range. Throws {@link SelfBuildingConfigError} on the first problem so a mis-typed policy override
 * fails loudly at pipeline construction rather than silently corrupting a synthesis pass.
 *
 * Exposed so a host that builds a config out-of-band can validate it explicitly before use.
 */
export function validateConfig(config: SelfBuildingConfig): SelfBuildingConfig {
  assertInRange('faithfulnessFloor', config.faithfulnessFloor, 0, 1);
  assertInRange('routeCreationFaithfulnessBar', config.routeCreationFaithfulnessBar, 0, 1);
  if (config.routeCreationFaithfulnessBar < config.faithfulnessFloor) {
    throw new SelfBuildingConfigError(
      `routeCreationFaithfulnessBar (${config.routeCreationFaithfulnessBar}) must be >= ` +
        `faithfulnessFloor (${config.faithfulnessFloor}) — route CREATION is a STRICTER gate (FR-011).`,
    );
  }
  assertInRange('anomaly.minDemand', config.anomaly.minDemand, 0, Number.MAX_SAFE_INTEGER);
  assertInRange(
    'anomaly.minDistinctExemplars',
    config.anomaly.minDistinctExemplars,
    0,
    Number.MAX_SAFE_INTEGER,
  );
  assertInRange('anomaly.spikeDampingFactor', config.anomaly.spikeDampingFactor, 0, 1);
  if (config.anomaly.burstFractionThreshold !== undefined) {
    assertInRange(
      'anomaly.burstFractionThreshold',
      config.anomaly.burstFractionThreshold,
      0,
      1,
    );
  }
  if (config.anomaly.minSourceDiversityEntropy !== undefined) {
    assertInRange(
      'anomaly.minSourceDiversityEntropy',
      config.anomaly.minSourceDiversityEntropy,
      0,
      1,
    );
  }
  if (config.autonomy?.routeCreation !== undefined) {
    if (!ROUTE_CREATION_MODES.includes(config.autonomy.routeCreation)) {
      throw new SelfBuildingConfigError(
        `autonomy.routeCreation must be one of ${ROUTE_CREATION_MODES.map((m) => `'${m}'`).join(', ')} ` +
          `(got ${JSON.stringify(config.autonomy.routeCreation)}).`,
      );
    }
  }
  if (config.autonomy?.probationMinEngagement !== undefined) {
    assertInRange(
      'autonomy.probationMinEngagement',
      config.autonomy.probationMinEngagement,
      0,
      Number.MAX_SAFE_INTEGER,
    );
  }
  return config;
}

/**
 * Merge a partial override over the defaults (shallow + nested anomaly merge) and VALIDATE the
 * result. Validation is additive: a well-formed override (the only kind existing callers pass) is
 * unaffected; a malformed one now throws {@link SelfBuildingConfigError} instead of mis-gating.
 */
export function resolveConfig(overrides?: Partial<SelfBuildingConfig>): SelfBuildingConfig {
  if (!overrides) return DEFAULT_CONFIG;
  const merged: SelfBuildingConfig = {
    ...DEFAULT_CONFIG,
    ...overrides,
    anomaly: { ...DEFAULT_CONFIG.anomaly, ...overrides.anomaly },
    // Nested merge so an override of just `routeCreation` keeps the default probation window (and
    // vice-versa) — mirrors the `anomaly` merge above (the default is the floor, additive).
    autonomy: { ...DEFAULT_CONFIG.autonomy, ...overrides.autonomy },
  };
  return validateConfig(merged);
}
