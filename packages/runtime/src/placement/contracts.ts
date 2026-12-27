/**
 * Placement contracts — the post-gate "WHERE does cleared output run" axis (026, §58.2, §9.4).
 *
 * AUTHORITATIVE SHAPE: docs/specs/026-client-execution-tier/contracts/placement.ts. Those types belong
 * in `@ever-zero/core` (the policy/placement seam, owned by features 016/026's core change). Until
 * `@ever-zero/core` publishes `@ever-zero/core/policy`, the runtime mirrors the contract STRUCTURALLY here —
 * the same pattern `providers.ts` uses for CacheProvider/Transformer (the M0 seam). The placement
 * DECISION logic lives in this package; the concrete sandbox/detector BACKENDS are plugins
 * (packages/plugins/{sandbox-vercel,client-sandbox,client-detect}); the seam carries NO vendor
 * (no @vercel/sandbox, no quickjs-emscripten, no ses) — interface shapes only (NFR-005, CON-001).
 *
 * DIVERGENCE: `@ever-zero/core` NOW exports the placement contracts (via `@ever-zero/core/policy`), but
 *   they diverge structurally from this runtime mirror — core's `PlacementProfile extends
 *   SafetyProfile` (the runtime's is standalone), fields are `readonly`, and the runtime adds shapes
 *   core's placement module does not carry (`GatePass` with `__gatePass`/`requiredProfile`,
 *   `OnUnenforceableTrustedTypes` + its DEFAULT constant, `ClientRuntimeDetector`, a richer
 *   `ServerSandboxJob`, `asGatePass()`). A blind `export type { … } from "@ever-zero/core/policy"`
 *   collapse would break the runtime's exported public surface — NOT the behavior-neutral drop-in the
 *   original M0 note assumed. Making core's placement contract canonical-rich is the same deliberate
 *   design call as the capability contracts; it needs an alignment pass before collapsing.
 *
 * The rule this encodes (NFR-002, Constitution P6): regardless of tier OR placement, nothing
 * executes until policy clears, and nothing client-side runs that the gate did not clear.
 */

// ---- the gate seam edge (owned by 016; shown as the interface placement consumes) -----------

/**
 * A gate-cleared value — the ONLY input a placement decision is constructed from (FR-002,
 * NFR-002). Branded so a `GateReject` or raw output is not assignable. The full shape is owned by
 * 016-policy-gate; here it is the proof-the-gate-ran edge.
 */
export interface GatePass {
  readonly __gatePass: true;
  /** the cleared output the placement will run (opaque to placement). */
  readonly cleared: unknown;
  /** the execution profile the cleared output requires (mapped to allowedExecutionProfiles). */
  readonly requiredProfile: ExecutionProfileName;
}

/** A network host the egress firewall is locked to (mirrors 016's Host). */
export type Host = string;

// ---- the three policy-selected places (§58.2) ----------------------------------------------

/** WHERE cleared output runs. Most-trusted-boundary-first ladder (§58.2). */
export type ExecutionPlacement =
  | 'server-edge' // DEFAULT: trusted server (Nitro/Oxc) → inert HTML + Solid islands (FR-004)
  | 'server-sandbox' // Vercel Sandbox Firecracker microVM — heavy/untrusted server runs (FR-005)
  | 'client'; // governed client tier — Worker → QuickJS-WASM/SES, opt-in + detected (FR-006)

/** The client boundary chosen when placement === 'client' (§9.4). NEVER an iframe (FR-017). */
export type ClientBoundary =
  | 'worker' // capability-stripped Web Worker — default for allow-worker (FR-008)
  | 'worker-quickjs' // QuickJS-in-WASM inside the Worker; ZERO host capabilities (FR-009)
  | 'worker-ses'; // SES Compartment / lockdown() in-realm OCap (FR-009)

// ---- profile extension (§58) ----------------------------------------------

/** Whether and how far the client tier may be used. Default profiles: 'deny' (FR-010). */
export type ClientExecution = 'deny' | 'allow-worker' | 'allow-worker-quickjs';

/** The permitted execution profiles. `sandbox-iframe` is intentionally OMITTED (FR-017). */
export type ExecutionProfileName =
  | 'standard'
  | 'sandbox-worker'
  | 'sandbox-shadowrealm'
  | 'isolated-vm';

/** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
export interface PlacementFloor {
  readonly noIframeEver: true; // §9.4 / P6 / FR-017
  readonly gateBeforeExecution: true; // §58 / NFR-002 — any tier, any placement
  readonly noClientExecOfUnclearedOutput: true; // §58.2 / FR-012 — client never the fallback-of-record
  readonly ladderNeverDowngradesIsolation: true; // FR-015
}

/**
 * The placement axis added to 016's SafetyProfile. An EXTENSION, not a redefinition — the
 * banned-pattern/allowlist/budget/SRI fields of the base profile are reused (CON-001). Default
 * profiles MUST set clientExecution: 'deny' (FR-010).
 */
export interface PlacementProfile {
  /** the named base 016 profile this extends, e.g. 'strict'. */
  readonly name: string;
  clientExecution: ClientExecution; // §58, default 'deny'
  allowedExecutionProfiles: ExecutionProfileName[]; // §58 (FR-011)
  placementFloor: PlacementFloor;
}

// ---- per-request capability detection (§12.1, §34, §60) ------------------------------------

/** The detected per-request signal that marks a request client-eligible. Re-detected per render. */
export interface ClientRuntimeCapabilities {
  worker: boolean; // execution boundary (FR-007/008)
  webgpu: boolean; // client model path (§12.1, §34 Table 4)
  webllm: boolean; // client model path (§12.1, §34)
  promptApi: boolean; // browser built-in Prompt API / Gemini Nano (§12.1)
  trustedTypesEnforced: boolean; // require-trusted-types-for enforced (Chromium) — hardening (FR-013)
  /**
   * Whether the device can instantiate a WASM module (the QuickJS-in-WASM boundary, §9.4). OPTIONAL:
   * mirrors the kit's `ClientRuntimeCapabilities.wasm` (kit-html/src/policy/placement.ts) so the two
   * surfaces agree (FR-024, NFR-008). When a route requires `allow-worker-quickjs` and this is
   * explicitly `false` (memory pressure / blocked WASM) the ladder MUST fall to `server-edge` — never
   * to a plain Worker (FR-015, edge case). OMITTED ⇒ assumed available, so an existing caller that
   * does not set it is byte-for-byte unaffected (the plugin's instantiation is the authoritative
   * run-time check; a `false` here is a pre-flight short-circuit toward the server).
   */
  wasm?: boolean;
}

/** Detect a request's client runtime. The detector is a swappable seam (NFR-005); impl is a plugin. */
export interface ClientRuntimeDetector {
  detect(req: PlacementRequest): ClientRuntimeCapabilities;
}

// ---- the request / opt-in --------------------------------------------------------------------

/** The route/output-mode opt-in + context the decision is made under (FR-006, FR-020). */
export interface PlacementRequest {
  routeId: string;
  clientId: string;
  optIn: PlacementOptIn;
  /** the kind of work, when it is a server-side execution (selects server-sandbox). */
  job?: ServerSandboxJob;
}

/**
 * How a route reacts when the client is eligible but Trusted Types CANNOT be enforced
 * (non-Chromium runtimes today). The default is `'server-fallback'`: never run
 * governed client code without the Trusted-Types enforcement guarantee — resolve to the server
 * instead (FR-021). A route MAY explicitly opt into `'proceed'` to keep execution on the
 * Worker/WASM/SES boundary, since Trusted Types is defense-in-depth on top of that boundary (§9.4),
 * not the sandbox itself.
 */
export type OnUnenforceableTrustedTypes = 'server-fallback' | 'proceed';

/**
 * The default for {@link OnUnenforceableTrustedTypes}: `'server-fallback'`. When
 * Trusted Types is unenforceable, the safe direction is always toward the server (Constitution P6,
 * FR-021) — a route opts into `'proceed'` deliberately, it is never the implicit behavior.
 */
export const DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES: OnUnenforceableTrustedTypes = 'server-fallback';

/**
 * The declarative opt-in surface (ever.yml). The exact key shape is RESOLVED (FR-020): a per-route
 * `execution: { placement, profile, clientExecution?, allowedExecutionProfiles?, onUnenforceableTrustedTypes? }`
 * block, validated by `@ever-zero/kit-html`'s `loadRoutePlacement` against
 * docs/specs/026-client-execution-tier/contracts/placement-policy.schema.json and threaded into
 * {@link PlacementRequest.optIn} via {@link makeConfigPlacementPolicy} (pipeline/project.ts). This
 * interface is the `{ placement, profile, onUnenforceableTrustedTypes? }` slice the decision consumes;
 * the block's `clientExecution` + `allowedExecutionProfiles` raise the named {@link PlacementProfile}.
 */
export interface PlacementOptIn {
  placement: ExecutionPlacement | 'auto'; // 'auto' = let the decision pick; default behaves as server
  profile: string; // the named SafetyProfile to apply (e.g. 'strict')
  /**
   * Per-route policy for the Trusted-Types-unenforceable case, resolved from the route's ever.yml
   * `placement.onUnenforceableTrustedTypes`. OMITTED ⇒ {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES}
   * ('server-fallback'). A route sets `'proceed'` to run on the Worker/WASM/SES boundary anyway
   * (FR-013/021).
   */
  onUnenforceableTrustedTypes?: OnUnenforceableTrustedTypes;
}

export type ServerSandboxJob = 'build-step' | 'data-transform' | 'eval-harness';

// ---- the decision ----------------------------------------------------------------------------

/** Why a placement / boundary was chosen or downgraded (drives PlacementEvent, FR-016). */
export type PlacementReason =
  | 'default-server' // FR-004, acceptance #1
  | 'heavy-server-run' // FR-005, acceptance #2
  | 'client-eligible' // FR-006, acceptance #3
  | 'denied-by-profile' // FR-010/012, acceptance #6
  | 'profile-not-allowlisted' // FR-011, acceptance #7
  | 'no-runtime-detected' // FR-006, acceptance #4
  | 'capability-unavailable' // FR-015, edge case
  | 'trusted-types-unenforceable'; // FR-013/021, acceptance #8 — default server-fallback (per-route opt-in to proceed)

/**
 * The post-gate decision. Constructed ONLY from a `GatePass` (FR-002, NFR-002). Placement changes
 * WHERE projection runs, never WHAT it produces (determinism preserved across placement, FR-019).
 */
export interface PlacementDecision {
  placement: ExecutionPlacement;
  /** present iff placement === 'client' (FR-008). */
  boundary?: ClientBoundary;
  reason: PlacementReason;
  /** the gate-cleared input this decision was made over. */
  cleared: GatePass;
}

export interface PlacementDecider {
  decide(
    cleared: GatePass,
    profile: PlacementProfile,
    caps: ClientRuntimeCapabilities,
    req: PlacementRequest,
  ): PlacementDecision;
}

// ---- the sandbox host seams (concrete backends are plugins, NFR-005) -----------------------

/**
 * The set of named server-sandbox backends behind the {@link ServerSandbox} seam (NFR-005). MIRRORS
 * `@ever-zero/core`'s `ServerSandboxBackend` (packages/core/src/policy/sandbox.ts): the backend is
 * ABSTRACTED — not a fixed `@vercel/sandbox` dependency — so a deployment swaps in a heavier microVM
 * when provisioned. `'node:vm'` is the LOCKED creds-free OSS DEFAULT; the OTHER OSS backends
 * (QuickJS-WASM, SES) are OSS opt-ins; `'vercel-sandbox'` (Firecracker microVM) is COMMERCIAL and
 * OPT-IN ONLY. Open string union so a custom backend reports its real name without forking the
 * contract (Principle 8). OSS-ONLY-DEFAULTS rule (project rule): the OSS
 * backends may be a default; the commercial one is opt-in only (see {@link DEFAULT_SERVER_SANDBOX_BACKEND}).
 */
export type ServerSandboxBackend =
  | 'node:vm' // LOCKED OSS default — Node built-in, bounded in-process isolate, no creds, always available
  | 'quickjs-wasm' // OSS opt-in — QuickJS-in-WASM separate realm; zero injected capabilities
  | 'ses' // OSS opt-in — SES Compartment / lockdown() in-realm OCap
  | 'vercel-sandbox' // COMMERCIAL opt-in ONLY — Vercel Sandbox Firecracker microVM (heavier, provisioned); never a default
  | 'isolated-vm' // OSS opt-in — isolated-vm native isolate
  | 'e2b' // opt-in — E2B sandbox
  | (string & {});

/**
 * The LOCKED default server-sandbox backend (OSS-only-defaults rule): `'node:vm'` — matching
 * `@ever-zero/core`'s `DEFAULT_SERVER_SANDBOX_BACKEND` (the kit-html + core copies were already fixed; this
 * is the runtime placement MIRROR, brought into line). The prior `'vercel-sandbox'` default was a
 * COMMERCIAL default and violated the rule. Rationale: `node:vm` is the fully-OSS (Node built-in),
 * creds-free bounded isolate every deployment runs with ZERO provisioning (no native dep, no network,
 * no microVM host). The COMMERCIAL `@vercel/sandbox` Firecracker backend (and any heavier backend)
 * swaps in via the plugin seam ONLY when its dependency is installed + provisioned — OPT-IN ONLY,
 * NEVER auto-selected. Additive: `'vercel-sandbox'` stays a legal opt-in value of {@link ServerSandboxBackend}.
 */
export const DEFAULT_SERVER_SANDBOX_BACKEND: ServerSandboxBackend = 'node:vm';

/**
 * The backends that are OPT-IN ONLY because they are COMMERCIAL / non-OSS (OSS-only-defaults rule).
 * A backend in this set MUST NOT be auto-selected as a default — used ONLY when a deployment explicitly
 * installs + provisions it. Today this is `@vercel/sandbox` (Firecracker microVM, commercial). Surfaced
 * as data so a resolver/test can assert the default is NEVER a member. Mirrors `@ever-zero/core`.
 */
export const COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS: readonly ServerSandboxBackend[] = Object.freeze([
  'vercel-sandbox',
]);

/**
 * Whether `backend` is a COMMERCIAL opt-in-only backend (OSS-only-defaults rule). `true` ⇒ it may be
 * selected ONLY when explicitly installed + provisioned, NEVER as a default. The default
 * ({@link DEFAULT_SERVER_SANDBOX_BACKEND}, `node:vm`) is OSS, so this returns `false` for it.
 */
export function isCommercialOptInBackend(backend: ServerSandboxBackend): boolean {
  return COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS.includes(backend);
}

/**
 * The server-sandbox host for heavy/untrusted server runs (§58.2). Egress-firewalled, hard-timed-out,
 * torn down after the run. Swappable (NFR-005).
 *
 * GOVERNANCE DEFAULT (OSS-only-defaults rule): the default backend is the OSS
 * `node:vm` bounded isolate ({@link DEFAULT_SERVER_SANDBOX_BACKEND}) — matching `@ever-zero/core`'s default.
 * The `backend` field is the OPEN {@link ServerSandboxBackend} union (was the single literal
 * `'vercel-sandbox'`, a commercial default that violated the rule) so a swapped-in backend reports its
 * real name; the in-process default reports `'node:vm'`. `'vercel-sandbox'` remains a legal OPT-IN value
 * (additive widening, no value removed).
 */
export interface ServerSandbox {
  readonly backend: ServerSandboxBackend;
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
 * untrusted-code escalations. The QuickJS guest gets ZERO injected host capabilities (FR-009). An
 * iframe MUST NOT appear here under any circumstance (FR-017, P6).
 */
export interface ClientSandbox {
  readonly boundary: ClientBoundary;
  readonly worker: {
    readonly noDom: true;
    readonly noCookies: true;
    readonly connectSrc: readonly string[];
    readonly postMessageAllow: readonly string[];
  };
  readonly quickjs?: { readonly injectedCapabilities: readonly never[]; readonly hostFetch: false };
  readonly ses?: { readonly lockdownApplied: true };
  readonly hardening: {
    readonly cspNonce: true;
    readonly trustedTypes: 'chromium-enforced-only';
    readonly shadowDom: true;
  };
  execute(cleared: GatePass): Promise<void>;
}

// ---- observability ---------------------------------------------------------------------------

/** A traced downgrade/refusal of client execution — not a silent failure (FR-016, §12.1). */
export interface PlacementEvent {
  kind: 'placement-downgrade' | 'placement-refused';
  reason: PlacementReason;
  resolvedTo: ExecutionPlacement; // 'server-edge' for a downgrade (FR-012, NFR-004)
  routeId: string;
  clientId: string;
  at: string; // ISO
}

// ---- helpers ---------------------------------------------------------------------------------

/** The placement floor every profile (including `trusted`) carries — never weakened (FR-015/017). */
export const PLACEMENT_FLOOR: PlacementFloor = {
  noIframeEver: true,
  gateBeforeExecution: true,
  noClientExecOfUnclearedOutput: true,
  ladderNeverDowngradesIsolation: true,
};

/** Brand a gate-cleared value as a `GatePass`. Only the gate (016) should call this in production. */
export function asGatePass(cleared: unknown, requiredProfile: ExecutionProfileName): GatePass {
  return { __gatePass: true, cleared, requiredProfile };
}
