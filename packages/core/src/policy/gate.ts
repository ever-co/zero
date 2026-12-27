/**
 * PolicyGate — the pre-compile, pre-execution checkpoint (the §58 seam).
 * @ever-zero/core · packages/core/src/policy/gate.ts
 *
 * Feature 016-policy-gate (the authoritative owner). Design anchors: §9.3 (Tier-3 code compiled by
 * Oxc), §58 (policy gate before compile/execution), §76.5 (budgets), Appendix F (threat model).
 * Constitution Principle 6: regardless of tier OR placement, NOTHING executes until `gate(...)`
 * returns a Pass — there is no path around it.
 *
 * Interface-only, vendor-free SEAM (lives in @ever-zero/core): no Oxc, no Zod-as-hard-
 * dependency — only the interface shapes. The default implementation is the stricter gate in `@ever-zero/kit-html`.
 *
 * NOTE (ownership): the FULL gate surface — banned-pattern sets, module/network allowlists,
 * budgets, SRI manifests, `GateEvent`s — is owned by feature 016 and lands in this same
 * `src/policy/` tree when 016 is implemented. This file declares the MINIMAL, stable subset the
 * client-execution-tier placement axis (026) builds on: `Host`, `Sri`, `SafetyProfile`,
 * `GateResult`/`GatePass`/`GateReject`. 026 EXTENDS these; it does not fork them (CON-001).
 */

import type { Untrusted } from "../untrusted.js";

// ---- brands ----------------------------------------------------------------

/** A subresource-integrity digest, e.g. "sha384-<base64>" (FR-008/009). */
export type Sri = string & { readonly __sri: unique symbol };
/** A network host, e.g. "api.example.com" (FR-006). */
export type Host = string & { readonly __host: unique symbol };

/**
 * Brand a string as an {@link Sri} digest. The single sanctioned way to mint the brand, so the
 * cast lives in ONE place instead of scattered `as Sri` assertions. Validation of the digest's
 * algorithm/format is the gate impl's job (016); this only attaches the compile-time brand.
 */
export function makeSri(digest: string): Sri {
  return digest as Sri;
}

/**
 * Brand a string as a network {@link Host}. The single sanctioned way to mint the brand, so the
 * cast lives in ONE place instead of scattered `as Host` assertions. Validation of the host's
 * shape is the gate impl's job (016); this only attaches the compile-time brand.
 */
export function makeHost(host: string): Host {
  return host as Host;
}

// ---- generated code --------------------------------------------------------

/** A unit of model-authored code the gate clears BEFORE compile/execution (§9.3, §58.1). */
export interface GeneratedCode {
  /** TS/JSX the Agent emitted on the rare Tier-3 path (§9.3). */
  readonly source: string;
  /** §9.3 codegen, or the §58.1 `.ever/kit/effects.js` escape-hatch asset (still gated). */
  readonly origin: "tier-3" | "kit-escape-hatch";
}

// ---- profiles --------------------------------------------------------------

/** Ordered by strictness: strict ⊇ balanced ⊇ trusted (016 FR-003). */
export type ProfileName = "strict" | "balanced" | "trusted";

/**
 * A named safety profile (016, §58). The full banned/allowlist/budget/SRI membership is owned by
 * 016; here it carries `name` + the `floor` no profile may drop below. Feature 026 EXTENDS this
 * with the placement axis (`clientExecution` + `allowedExecutionProfiles` + `placementFloor`) in
 * `./profile.ts` — an extension, NOT a redefinition (CON-001).
 */
export interface SafetyProfile {
  readonly name: ProfileName;
  /** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002). Owned by 016. */
  readonly floor: AbsoluteFloor;
}

/**
 * The floor no profile may drop below (016, Constitution P6). 026 adds a placement floor on top
 * (no iframe ever, gate-before-execution, no client exec of un-cleared output) in `./placement.ts`.
 */
export interface AbsoluteFloor {
  readonly noIframeEver: true;
  readonly inertHtmlDefault: true;
  readonly sriPinningRequired: true;
}

// ---- result ----------------------------------------------------------------

export type GateResult = GatePass | GateReject;

/**
 * The gate cleared the input. This branded PASS is the ONLY value a downstream stage (the Oxc
 * compile, or feature 026's placement decision) may be constructed over — proof the gate ran
 * first (§9.3, §58; 026 FR-002/NFR-002). There is no constructor over a {@link GateReject} or raw
 * output.
 */
export interface GatePass {
  readonly ok: true;
  /** The frozen deps; input to the post-gate Oxc compile. The ONLY entry to the Transformer. */
  readonly manifest: SriManifest;
}

export interface GateReject {
  readonly ok: false;
  readonly reason: RejectReason;
  readonly ruleId?: string;
}

export type RejectReason =
  | "banned-pattern"
  | "module-not-allowed"
  | "network-not-allowed"
  | "budget-exceeded"
  | "sri-mismatch"
  | "spend-cap-exceeded";

// ---- supply chain ----------------------------------------------------------

/** Reviewable, frozen dependency record. Lives in the OUT-OF-REPO code cache (Principle 1). */
export interface SriManifest {
  readonly generatedAt: string; // ISO
  readonly deps: readonly PinnedDep[];
}

export interface PinnedDep {
  readonly name: string;
  readonly version: string;
  readonly integrity: Sri;
}

// ---- the seam --------------------------------------------------------------

/** Context the gate evaluates under — per-route / per-client budget caps (§76.5). Owned by 016. */
export interface GateContext {
  readonly routeId: string;
  readonly clientId: string;
}

/**
 * The §58 gate seam. MUST be total: a reject yields no partial compile/execution. The full
 * signature (banned-pattern analysis, allowlists, budgets, SRI) is owned by 016; declared here so
 * the placement axis (026) and the agentic gate hook (027) can reference the same §58 principle.
 */
export interface PolicyGate {
  gate(
    code: Untrusted<GeneratedCode>,
    profile: SafetyProfile,
    ctx: GateContext,
  ): Promise<GateResult>;
}

/** Narrow a {@link GateResult} to the cleared {@link GatePass} — the only placeable value (026). */
export function isGatePass(result: GateResult): result is GatePass {
  return result.ok === true;
}

/**
 * Narrow a {@link GateResult} to a {@link GateReject} — the exact complement of {@link isGatePass},
 * so a call site can read `.reason`/`.ruleId` without a manual `!isGatePass(...)` negation. A
 * reject is NEVER placeable (no downstream stage may be constructed over it).
 */
export function isGateReject(result: GateResult): result is GateReject {
  return result.ok === false;
}
