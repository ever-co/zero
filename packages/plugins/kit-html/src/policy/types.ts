/**
 * Policy-gate types: the pre-compile, pre-execution checkpoint (FR-001/002).
 *
 * Feature 016-policy-gate. Mirrors docs/specs/016-policy-gate/contracts/policy-gate.ts and
 * data-model.md exactly. The rule the seam encodes (NFR-002, Constitution P6): regardless of tier,
 * NOTHING reaches the Transformer (Oxc) until `gate(...)` returns a Pass — there is no path around
 * it.
 *
 * Brands: `Untrusted<T>` is REUSED from @ever-zero/core (model-authored code is hostile input,
 * Appendix F). `Sri` and `Host` are local branded strings (the gate's supply-chain + network
 * vocabulary). No vendor lives in these types — only shapes (feature-002 pattern).
 */

import type { Untrusted } from "@ever-zero/core";

export type { Untrusted };

/** A subresource-integrity digest, e.g. "sha384-<base64>" (FR-008/009). */
export type Sri = string & { readonly __sri: unique symbol };
/** A network host, e.g. "api.example.com" (FR-006). */
export type Host = string & { readonly __host: unique symbol };

/** Brand a raw string as an {@link Sri} (callers compute the digest; this only narrows the type). */
export function asSri(value: string): Sri {
  return value as Sri;
}
/** Brand a raw string as a {@link Host}. */
export function asHost(value: string): Host {
  return value as Host;
}

/** Model-authored code the gate inspects (the Tier-3 / escape-hatch input, §9.3 / §58.1). */
export interface GeneratedCode {
  /** TS/JSX the Agent emitted on the rare Tier-3 path, or the .ever/kit/effects.js asset. */
  readonly source: string;
  readonly origin: "tier-3" | "kit-escape-hatch";
}

/** Per-route / per-client budget signal from the runtime budget subsystem (FR-020). */
export interface SpendSignal {
  readonly clientOverCap: boolean;
  readonly routeOverCap: boolean;
}

/** Context for one gate call (budget caps keyed by route + client; §76.5). */
export interface GateContext {
  readonly routeId: string;
  readonly clientId: string;
  readonly spend: SpendSignal;
}

/** Ordered by strictness: strict ⊇ balanced ⊇ trusted (FR-003, Acceptance #7). */
export type ProfileName = "strict" | "balanced" | "trusted";

/** One extra (profile-added) banned rule. */
export interface BannedRule {
  readonly id: string;
  readonly description: string;
}

/**
 * The §58 minimum banned set — present in every profile, never removable. A profile MAY add rules
 * via `extra`; it MUST NOT remove the minimum.
 */
export interface BannedPatternSet {
  readonly eval: true;
  readonly newFunction: true;
  readonly rawFetch: true;
  readonly cookieAccess: true;
  readonly storageAccess: true;
  readonly processAccess: true;
  readonly extra?: readonly BannedRule[];
}

/** Only these import specifiers are permitted under the active profile (FR-005). */
export interface ModuleAllowlist {
  readonly allow: readonly string[];
}

/** Only these hosts may be connected to (FR-006), enforced statically + at runtime (CSP). */
export interface NetworkAllowlist {
  readonly allow: readonly Host[];
}

/** A spend cap over a rolling window (denial-of-wallet, §76.5). */
export interface SpendCap {
  readonly window: "minute" | "hour" | "day";
  readonly maxTier3: number;
}

/** Quantitative ceilings: code budgets enforced at the gate + spend budgets read from runtime. */
export interface Budget {
  readonly maxImports: number;
  readonly maxExecutionMs: number;
  readonly maxNodeCount: number;
  readonly perClientCap: SpendCap;
  readonly perRouteCap: SpendCap;
}

/** The invariant floor no profile — not even `trusted` — may drop below (NFR-001/002). */
export interface AbsoluteFloor {
  readonly noIframeEver: true;
  readonly inertHtmlDefault: true;
  readonly sriPinningRequired: true;
}

/** A named bundle of gate settings (FR-003). */
export interface SafetyProfile {
  readonly name: ProfileName;
  readonly banned: BannedPatternSet;
  readonly modules: ModuleAllowlist;
  readonly network: NetworkAllowlist;
  readonly budget: Budget;
  readonly floor: AbsoluteFloor;
}

/** A frozen, reviewable dependency record entry (FR-008/009, NFR-005). */
export interface PinnedDep {
  readonly name: string;
  readonly version: string;
  readonly integrity: Sri;
}

/** The reviewable, frozen dependency manifest (resolve-latest-then-freeze, §58). */
export interface SriManifest {
  readonly generatedAt: string;
  readonly deps: readonly PinnedDep[];
}

/** Why a gate rejected (drives the GateEvent + the SafeFallback). */
export type RejectReason =
  | "banned-pattern"
  | "module-not-allowed"
  | "network-not-allowed"
  | "budget-exceeded"
  | "sri-mismatch"
  | "spend-cap-exceeded";

/** A gate pass carries the frozen deps — the ONLY entry to the Transformer (§9.3). */
export interface GatePass {
  readonly ok: true;
  readonly manifest: SriManifest;
}

/** A gate reject carries the reason + the rule/entry/budget that tripped. */
export interface GateReject {
  readonly ok: false;
  readonly reason: RejectReason;
  readonly ruleId?: string;
}

export type GateResult = GatePass | GateReject;

/** A traced anomaly signal, not a silent failure (§76.5, FR-019, NFR-007). */
export interface GateEvent {
  readonly kind: "policy-reject" | "budget-cap-breach";
  readonly reason: RejectReason;
  readonly routeId: string;
  readonly clientId: string;
  readonly ruleId?: string;
  readonly at: string;
}

/** The swappable seam: gate one unit of generated code under a profile BEFORE compile (FR-001/002). */
export interface PolicyGate {
  gate(
    code: Untrusted<GeneratedCode>,
    profile: SafetyProfile,
    ctx: GateContext,
  ): Promise<GateResult>;
}
