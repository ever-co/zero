/**
 * Contract: Placement — the post-gate decision of WHERE cleared output runs.
 *
 * Feature 026-client-execution-tier. Spec ../spec.md · Plan ../plan.md · Data model ../data-model.md.
 * Design anchors: §58 (the gate also decides PLACEMENT; clientExecution +
 * allowedExecutionProfiles), §58.2 (the three policy-selected places), §9.4
 * (the Worker → QuickJS-WASM/SES client boundary; no iframe; Trusted Types is defense-in-depth),
 * §12.1 (capability detection; server-fallback), §60 ("the client can be a
 * tier"). Constitution P6 (no iframes), P3 (deterministic output), P8 (swappable seams).
 *
 * This contract EXTENDS feature 016-policy-gate. It imports that gate's result/profile types and
 * adds a placement axis; it does NOT fork the gate (CON-001). The decision is made ONLY over a
 * gate-cleared value (a `GatePass`) — there is no path that places un-cleared output (FR-002,
 * NFR-002). Placement is a SWAPPABLE-SEAM concern living in @ever-zero/core; the concrete client and
 * server sandbox hosts are plugins (NFR-005). The seam carries no vendor (no @vercel/sandbox, no
 * quickjs-emscripten, no ses) — only interface shapes.
 *
 * The rule this contract encodes (NFR-002, Constitution P6): regardless of tier OR placement,
 * nothing executes until policy clears, and nothing client-side runs that the gate did not clear.
 *
 * IMPLEMENTATION MAP (as shipped, 2026-06): this contract is realized in `@ever-zero/core`
 * (`packages/core/src/policy/{placement,profile,runtime-capabilities,sandbox}.ts`, re-exported from
 * `@ever-zero/core/policy`); the decision LOGIC ships in `@ever-zero/runtime`
 * (`packages/runtime/src/placement/*`, decision fn exported package-root as `decidePlacement`, plus
 * `createPlacementDecider`); and a third conforming surface ships in `@ever-zero/kit-html`
 * (`packages/plugins/kit-html/src/policy/placement.ts`) — see spec NFR-008 / research D10. The
 * `trusted-types-unenforceable` server-fallback (FR-021) is wired as a seam everywhere but its
 * DEFAULT is not yet flipped in code (kit-html gates it behind an opt-in flag defaulting to PROCEED;
 * `@ever-zero/runtime` `decide()` does not yet read `caps.trustedTypesEnforced`) — research.md "Known gaps".
 */

import type {
  GatePass,
  SafetyProfile,
  Host,
} from '../../016-policy-gate/contracts/policy-gate';

// ---- the three policy-selected places (§58.2) ------------------------------

/** WHERE cleared output runs. Ordered most-trusted-boundary-first as a ladder (§58.2). */
export type ExecutionPlacement =
  | 'server-edge' // DEFAULT: trusted server (Nitro/Oxc) → inert HTML + Solid islands (FR-004)
  | 'server-sandbox' // Vercel Sandbox Firecracker microVM — heavy/untrusted server runs (FR-005)
  | 'client'; // governed client tier — Worker → QuickJS-WASM/SES, opt-in + detected (FR-006)

/** The concrete client boundary chosen when placement === 'client' (§9.4). NEVER an iframe (FR-017). */
export type ClientBoundary =
  | 'worker' // capability-stripped Web Worker — default for allow-worker (FR-008)
  | 'worker-quickjs' // QuickJS-in-WASM inside the Worker; ZERO host capabilities (FR-009)
  | 'worker-ses'; // SES Compartment / lockdown() in-realm OCap (FR-009)

// ---- profile extension (§58) ------------------------------

/** Whether and how far the client tier may be used. Default profiles: 'deny' (FR-010). */
export type ClientExecution = 'deny' | 'allow-worker' | 'allow-worker-quickjs';

/**
 * The permitted execution profiles. `sandbox-iframe` is intentionally
 * OMITTED — the no-iframe rule (§9.4, Constitution P6, FR-017) forbids it as a boundary.
 */
export type ExecutionProfileName =
  | 'standard'
  | 'sandbox-worker'
  | 'sandbox-shadowrealm'
  | 'isolated-vm';

/**
 * The placement axis added to feature 016's SafetyProfile. An EXTENSION, not a redefinition:
 * the banned-pattern / allowlist / budget / SRI fields of `SafetyProfile` are reused as-is
 * (CON-001). Default/built-in profiles MUST set clientExecution: 'deny' (FR-010).
 */
export interface PlacementProfile extends SafetyProfile {
  clientExecution: ClientExecution; // §58, default 'deny'
  allowedExecutionProfiles: ExecutionProfileName[]; // §58 (FR-011)
  /** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
  placementFloor: PlacementFloor;
}

export interface PlacementFloor {
  noIframeEver: true; // §9.4 / P6 / FR-017
  gateBeforeExecution: true; // §58 / NFR-002 — any tier, any placement
  noClientExecOfUnclearedOutput: true; // §58.2 / FR-012 — client never the fallback-of-record
  ladderNeverDowngradesIsolation: true; // FR-015
}

// ---- per-request capability detection (§12.1, §34, §60) --------------------

/** The detected per-request signal that marks a request client-eligible. Re-detected per render. */
export interface ClientRuntimeCapabilities {
  worker: boolean; // execution boundary (FR-007/008)
  webgpu: boolean; // client model path (§12.1, §34 Table 4)
  webllm: boolean; // client model path (§12.1, §34)
  promptApi: boolean; // browser built-in Prompt API / Gemini Nano (§12.1)
  trustedTypesEnforced: boolean; // require-trusted-types-for enforced (Chromium) — hardening (FR-013)
  /**
   * (Optional, shipped in @ever-zero/kit-html, FR-024) whether the device can instantiate the
   * QuickJS-WASM module. When `false`, `allow-worker-quickjs` falls back per the ladder (FR-015);
   * when omitted, WASM is assumed available and the plugin's instantiation is the run-time check.
   */
  wasm?: boolean;
}

/** Detect a request's client runtime. The detector is a swappable seam (NFR-005). */
export interface ClientRuntimeDetector {
  detect(req: PlacementRequest): ClientRuntimeCapabilities;
}

// ---- the decision -----------------------------------------------------------

/** The route/output-mode opt-in + context the decision is made under (FR-006, FR-020). */
export interface PlacementRequest {
  routeId: string;
  clientId: string;
  /** the route/output-mode opt-in, read from ever.yml (declarative, FR-020). */
  optIn: PlacementOptIn;
  /** the kind of work, when it is a server-side execution (selects server-sandbox). */
  job?: ServerSandboxJob;
  /**
   * (Optional, shipped in @ever-zero/kit-html, FR-023) the execution profile the cleared output
   * REQUIRES; absent ⇒ `'standard'`; refused the client tier if not allowlisted
   * (FR-011). NOTE: `@ever-zero/runtime` instead brands this on the `GatePass` as `requiredProfile`
   * (read by `decide()`), set via `asGatePass(cleared, requiredProfile)` — same seam, two locations.
   */
  requiredExecutionProfile?: ExecutionProfileName;
}

/** The declarative opt-in surface (ever.yml). [NEEDS CLARIFICATION: exact key shape, FR-020]. */
export interface PlacementOptIn {
  placement: ExecutionPlacement | 'auto'; // 'auto' = let the decision pick; default behaves as server
  profile: string; // the named SafetyProfile to apply (e.g. 'strict')
}

export type ServerSandboxJob = 'build-step' | 'data-transform' | 'eval-harness';

/** Why a placement / boundary was chosen or downgraded (drives PlacementEvent, FR-016). */
export type PlacementReason =
  | 'default-server' // FR-004, acceptance #1
  | 'heavy-server-run' // FR-005, acceptance #2
  | 'client-eligible' // FR-006, acceptance #3
  | 'denied-by-profile' // FR-010/012, acceptance #6
  | 'profile-not-allowlisted' // FR-011, acceptance #7
  | 'no-runtime-detected' // FR-006, acceptance #4
  | 'capability-unavailable' // FR-015, edge case
  | 'trusted-types-unenforceable'; // FR-013/FR-021, acceptance #8 — default = server-fallback

/**
 * The post-gate decision. Constructed ONLY from a `GatePass` (proof the gate ran first) — there is
 * no overload over a GateReject or raw output (FR-002, NFR-002). Placement changes WHERE projection
 * runs, never WHAT it produces (determinism preserved across placement, FR-019, P3).
 */
export interface PlacementDecision {
  placement: ExecutionPlacement;
  /** present iff placement === 'client' (FR-008). */
  boundary?: ClientBoundary;
  reason: PlacementReason;
  /** the gate-cleared input this decision was made over. */
  cleared: GatePass;
}

// ---- the seam ---------------------------------------------------------------

export interface PlacementDecider {
  /**
   * Decide WHERE the cleared output runs (FR-001). MUST:
   *  - accept only a GatePass (FR-002, NFR-002);
   *  - default to 'server-edge' (FR-004);
   *  - select 'client' ONLY when the profile's clientExecution !== 'deny', the required
   *    execution profile is in allowedExecutionProfiles, AND caps report a runtime (FR-006/010/11);
   *  - escalate the client boundary up the ladder only — never downgrade isolation; on a missing
   *    boundary fall back to 'server-edge' (FR-015);
   *  - emit a PlacementEvent on any refusal/downgrade and resolve to 'server-edge' (FR-012/16).
   */
  decide(
    cleared: GatePass,
    profile: PlacementProfile,
    caps: ClientRuntimeCapabilities,
    req: PlacementRequest,
  ): PlacementDecision;
}

// ---- the sandbox host seams (concrete backends are plugins, NFR-005) -------

/** The ephemeral Firecracker microVM for heavy/untrusted server runs (§58.2). Swappable. */
export interface ServerSandbox {
  /** default backend is Vercel Sandbox. [NEEDS CLARIFICATION: SandboxProvider seam, NFR-005] */
  readonly backend: 'vercel-sandbox';
  /**
   * Run cleared code in an ephemeral microVM with the egress firewall locked to `egressAllow`
   * (the profile network allowlist) and a hard timeout, torn down after the run (FR-005).
   */
  run(
    cleared: GatePass,
    opts: { egressAllow: Host[]; hardTimeoutMs: number },
  ): Promise<ServerSandboxResult>;
}

export interface ServerSandboxResult {
  ok: boolean;
  /** true iff the run hit the hard timeout or the egress firewall — reported, never trusted. */
  terminated: boolean;
}

/**
 * The client execution boundary (§9.4). Worker is the default; QuickJS-WASM and SES are the
 * untrusted-code escalations. The QuickJS guest gets ZERO injected host capabilities (no host
 * fetch) (FR-009). An iframe MUST NOT appear here under any circumstance (FR-017, P6).
 */
export interface ClientSandbox {
  readonly boundary: ClientBoundary;
  /** Worker invariants (FR-008). */
  readonly worker: {
    readonly noDom: true;
    readonly noCookies: true;
    readonly connectSrc: readonly string[];
    readonly postMessageAllow: readonly string[];
  };
  /** QuickJS-WASM invariants (FR-009): nothing is injected; no host fetch. */
  readonly quickjs?: { readonly injectedCapabilities: readonly never[]; readonly hostFetch: false };
  /** SES invariant (FR-009): lockdown() applied before any guest runs. */
  readonly ses?: { readonly lockdownApplied: true };
  /** portable defense-in-depth on top — NOT the sandbox (FR-013). */
  readonly hardening: {
    readonly cspNonce: true;
    readonly trustedTypes: 'chromium-enforced-only';
    readonly shadowDom: true;
  };
  /** Execute cleared, already-compiled/declarative output in the boundary. NEVER transpiles
   *  in-browser, resolves runtime-npm, or hydrates Preact (FR-018, CON-002). */
  execute(cleared: GatePass): Promise<void>;
}

// ---- observability ----------------------------------------------------------

/** A traced downgrade/refusal of client execution — not a silent failure (FR-016, §12.1). */
export interface PlacementEvent {
  kind: 'placement-downgrade' | 'placement-refused';
  reason: PlacementReason;
  resolvedTo: ExecutionPlacement; // 'server-edge' for a downgrade (FR-012, NFR-004)
  routeId: string;
  clientId: string;
  at: string; // ISO
}

/** Receives placement downgrades / refusals for telemetry (FR-016, §12.1). */
export type PlacementEventSink = (event: PlacementEvent) => void;

// ---- factory wiring (shipped) ----------------------------------------------

/**
 * Options for the placement decider factory (shipped in @ever-zero/kit-html, FR-022). Vendor-free;
 * all fields optional.
 */
export interface PlacementOptions {
  /** Telemetry sink for downgrades / refusals (FR-016). */
  onEvent?: PlacementEventSink;
  /** Injectable clock for deterministic placement events (tests). */
  now?: () => Date;
  /**
   * FR-021 policy flag: when Trusted Types is unenforceable, fall back to the server (`true`) or
   * proceed on the Worker/WASM/SES boundary (`false`). SPEC TARGET = `true` (server-fallback default);
   * SHIPPED DEFAULT = `false` (PROCEED) — research.md "Known gaps". The Worker/WASM/SES boundary and
   * the gate-before-execution floor hold regardless.
   */
  fallbackWhenTrustedTypesUnenforceable?: boolean;
}

/**
 * The decider factory (FR-022): binds the detector seam + the event sink and returns a
 * `PlacementDecider`. `@ever-zero/runtime` also exports the bare decision fn as `decidePlacement`.
 */
export type CreatePlacementDecider = (options?: PlacementOptions) => PlacementDecider;

// ---- conformance constants & guards (shipped in @ever-zero/core, FR-025) --------

/** Exhaustive ladder-ordered placements (§58.2). */
export declare const EXECUTION_PLACEMENTS: readonly ExecutionPlacement[]; // ['server-edge','server-sandbox','client']
/** Exhaustive client boundaries (§9.4) — no iframe is representable (FR-017). */
export declare const CLIENT_BOUNDARIES: readonly ClientBoundary[]; // ['worker','worker-quickjs','worker-ses']
/** Exhaustive execution-profile names — `sandbox-iframe` intentionally omitted (FR-017). */
export declare const EXECUTION_PROFILE_NAMES: readonly ExecutionProfileName[];
/** The canonical, always-true placement floor (identical across strict/balanced/trusted). */
export declare const PLACEMENT_FLOOR: PlacementFloor;
/** Is this a CLIENT-tier placement (the only placement carrying a `ClientBoundary`)? */
export declare function isClientPlacement(d: PlacementDecision): boolean;
/** Structural invariant: a boundary is present IFF the placement is `'client'` (FR-008). */
export declare function isWellFormedPlacement(d: PlacementDecision): boolean;
/** Does this capability set support the client EXECUTION path (a Worker, FR-007/008)? */
export declare function supportsClientExecution(caps: ClientRuntimeCapabilities): boolean;
/** Does this capability set support the in-browser client MODEL path (FR-007/014)? */
export declare function supportsClientModel(caps: ClientRuntimeCapabilities): boolean;
/** Brand a gate-cleared value as a `GatePass` with its required profile (@ever-zero/runtime, FR-023). */
export declare function asGatePass(cleared: unknown, requiredProfile: ExecutionProfileName): GatePass;
