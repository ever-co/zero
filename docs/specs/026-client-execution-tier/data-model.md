# Data Model — Governed client-side execution tier

**Feature**: `026-client-execution-tier` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the placement-domain objects from §58 (placement on the profile), §58.2
(the three places), §9.4 (the client boundary), §12.1 (capability detection + fallback), and §60
(client-as-tier). Types are illustrative TypeScript — the authoritative contracts live in
`./contracts/`. This feature **extends** `016-policy-gate`: it imports `GateResult` /
`GatePass` / `SafetyProfile` and adds a placement axis. Every field traces to a design-doc section
or a spec requirement; nothing is invented.

---

## Entity overview & relationships

```
GatePass (from 016)  ──input-to──>  decidePlacement(profile, caps)  ──>  PlacementDecision
                                                                              │
ExecutionPlacement  =  'server-edge' | 'server-sandbox' | 'client'   <───────┘ (where)
ClientBoundary      =  'worker' | 'worker-quickjs' | 'worker-ses'    <───────┘ (how, if client)

SafetyProfile (016)  ──EXTENDED-WITH──>  clientExecution: 'deny'|'allow-worker'|'allow-worker-quickjs'
                                         allowedExecutionProfiles: ExecutionProfileName[]
                                         (default profile: clientExecution='deny')

ClientRuntimeCapabilities (detected per request) ──gates──> the 'client' placement
   absent opt-in OR absent runtime  ──fall-back-to──> 'server-edge'  + PlacementEvent

ClientSandbox  =  Worker(no DOM/cookies/CSP-locked) → QuickJS-WASM(zero capabilities) → SES
ServerSandbox  =  Vercel Sandbox Firecracker microVM (egress-firewalled, hard timeout, ephemeral)
ClientModelTier  rides the 'client' placement (Tier-2 template-fill; Tier-3 stays server)
```

Placement ladder (most-trusted-boundary-first; the decision picks the highest *allowed*, default
server) — §58.2:

| Place | When selected | Boundary | Default? |
|---|---|---|---|
| **`server-edge`** | always available; the default | trusted server (Nitro/Oxc) → inert HTML + Solid islands | **yes** |
| **`server-sandbox`** | heavy/untrusted server-side run (build, transform, eval) | Vercel Sandbox Firecracker microVM, egress-firewalled | no |
| **`client`** | profile allows **and** runtime detected **and** route opted in | Worker → QuickJS-WASM/SES under CSP/TT/Shadow-DOM | no — never the fallback-of-record |

---

## ExecutionPlacement & ClientBoundary

The enumerated places and (for the client tier) the concrete boundary. The boundary ladder only
ever escalates trust or falls to the server (FR-015).

```ts
/** The three policy-selected places (§58.2). */
type ExecutionPlacement = 'server-edge' | 'server-sandbox' | 'client';

/** The client boundary chosen when placement is 'client' (§9.4). */
type ClientBoundary =
  | 'worker'          // capability-stripped Web Worker — default for allow-worker (FR-008)
  | 'worker-quickjs'  // QuickJS-in-WASM inside the Worker; zero host capabilities (FR-009)
  | 'worker-ses';     // SES Compartment / lockdown() in-realm OCap (FR-009)

// Shipped conformance constants + guards (@ever-zero/core, exported alongside the types) — FR-025:
//   EXECUTION_PLACEMENTS:   readonly ['server-edge','server-sandbox','client']   (ladder order)
//   CLIENT_BOUNDARIES:      readonly ['worker','worker-quickjs','worker-ses']    (no iframe — FR-017)
//   EXECUTION_PROFILE_NAMES:readonly ['standard','sandbox-worker','sandbox-shadowrealm','isolated-vm']
//   isClientPlacement(d):   d.placement === 'client'  (the only placement carrying a boundary)
//   isWellFormedPlacement(d): boundary present IFF placement === 'client'        (FR-008)
```

**Validation.**
- `server-edge` MUST always be a valid placement (the default, FR-004); it is never gated away.
- A `client` placement MUST carry a concrete `ClientBoundary` (FR-008).
- The ladder MUST NOT downgrade isolation: if the required boundary (e.g. `worker-quickjs`) is
  unavailable, the decision MUST fall to `server-edge`, never a weaker client boundary (FR-015).

---

## PlacementDecision

The post-gate decision of *where* cleared output runs, plus the reason for any downgrade. Produced
**only** from a `GatePass` (a gate-cleared value) — there is no constructor over un-cleared output
(FR-002, NFR-002).

```ts
import type { GatePass } from '../../016-policy-gate/contracts/policy-gate'; // (016)

interface PlacementDecision {
  placement: ExecutionPlacement;
  /** present iff placement === 'client' */
  boundary?: ClientBoundary;
  /** why this placement / boundary was chosen or downgraded (drives PlacementEvent). */
  reason: PlacementReason;
  /** the gate-cleared input this decision was made over — proof the gate ran first. */
  cleared: GatePass;
}

type PlacementReason =
  | 'default-server'              // no opt-in → server-edge (FR-004, acceptance #1)
  | 'heavy-server-run'           // build/transform/eval → server-sandbox (FR-005, acceptance #2)
  | 'client-eligible'            // opted in + runtime detected → client (FR-006, acceptance #3)
  | 'denied-by-profile'          // clientExecution: 'deny' → server-edge (FR-010/012, acceptance #6)
  | 'profile-not-allowlisted'    // required exec-profile absent → server-edge (FR-011, acceptance #7)
  | 'no-runtime-detected'        // no client runtime → server-edge (FR-006, acceptance #4)
  | 'capability-unavailable'     // required boundary can't instantiate → server-edge (FR-015, edge)
  | 'trusted-types-unenforceable'; // TT not enforced → server-edge by default (FR-021, acceptance #8)
                                    // operator MAY relax per route; Worker/WASM/SES boundary still holds
```

**Validation.**
- `cleared` MUST be a `GatePass`; a `PlacementDecision` MUST NOT be constructible from a
  `GateReject` or raw output (FR-002, NFR-002).
- Every `reason` other than `client-eligible`/`heavy-server-run` resolves to `server-edge` and MUST
  emit a `PlacementEvent` (FR-012, FR-016).
- For a fixed `(intent, data-version, seed)`, the projected output MUST be identical across
  placements (FR-019, NFR-003) — `PlacementDecision` changes *where*, not *what*.

---

## PlacementRequest / PlacementOptIn (the decision context) + the seam factory

The per-request context the decision is made under (FR-006, FR-020), and the factory that binds the
seam dependencies (FR-022).

```ts
interface PlacementOptIn {            // read declaratively from ever.yml (FR-020, P1)
  placement: ExecutionPlacement | 'auto'; // 'auto' lets the decision pick; default behaves as server
  profile: string;                        // the named SafetyProfile to apply (e.g. 'strict')
}

interface PlacementRequest {
  routeId: string;
  clientId: string;
  optIn: PlacementOptIn;
  job?: ServerSandboxJob;                  // present ⇒ a heavy server-side run → server-sandbox (FR-005)
  requiredExecutionProfile?: ExecutionProfileName; // (kit-html) the output's required profile; absent→'standard' (FR-011, FR-023)
}

// @ever-zero/runtime alternative: the required profile is branded on the GatePass instead of the request:
//   interface GatePass { __gatePass: true; cleared: unknown; requiredProfile: ExecutionProfileName }
//   asGatePass(cleared, requiredProfile): GatePass   // brand a cleared value (016 calls this in prod)
// decide() reads cleared.requiredProfile; kit-html reads req.requiredExecutionProfile (FR-023).

// The seam + factory (FR-001, FR-022):
interface PlacementDecider { decide(cleared, profile, caps, req): PlacementDecision }
// createPlacementDecider(deps|options) binds the detector seam + the PlacementEvent sink.
// @ever-zero/runtime exports the bare fn as `decidePlacement`; kit-html exports `createPlacementDecider`.
```

**Validation.**
- The opt-in MUST be declarative data (no code) — `placement` + `profile` (+ `clientExecution`/
  `allowedExecutionProfiles` via the named profile), per `contracts/placement-policy.schema.json`
  (FR-020).
- `job` present routes to `server-sandbox` with reason `heavy-server-run` regardless of opt-in (FR-005).
- The required execution profile defaults to `'standard'` when absent and is checked against
  `allowedExecutionProfiles` (FR-011, FR-023).

---

## PlacementOptions (kit-html decider wiring)

The kit decider's optional wiring (FR-016, FR-021). Vendor-free; all fields optional.

```ts
interface PlacementOptions {
  onEvent?: (event: PlacementEvent) => void;  // telemetry sink for downgrades/refusals (FR-016)
  now?: () => Date;                           // injectable clock for deterministic PlacementEvents
  fallbackWhenTrustedTypesUnenforceable?: boolean; // FR-021 policy flag; CURRENTLY DEFAULTS TO PROCEED
                                                   //   (off) — the spec target is server-fallback (on);
                                                   //   see FR-021 Implementation-status + research Known gaps.
}
```

**Validation.**
- When `fallbackWhenTrustedTypesUnenforceable` is set and `caps.trustedTypesEnforced === false`, the
  decision resolves to `server-edge` with reason `trusted-types-unenforceable` and emits a
  `PlacementEvent` (FR-021). The spec target is for this to be the *default*; the shipped default is
  the inverse (PROCEED) — tracked as a Known gap.

---

## SafetyProfile extension (clientExecution + allowedExecutionProfiles)

The two placement fields added to `016`'s `SafetyProfile`.
Default profiles deny client execution (FR-010). This is an **extension**, not a redefinition —
the banned-pattern/allowlist/budget/SRI fields of `016` are untouched (CON-001).

```ts
import type { SafetyProfile as BaseProfile } from '../../016-policy-gate/contracts/policy-gate';

type ClientExecution = 'deny' | 'allow-worker' | 'allow-worker-quickjs'; // §58, default 'deny'

/** The permitted execution profiles. */
type ExecutionProfileName =
  | 'standard'
  | 'sandbox-worker'
  | 'sandbox-shadowrealm'
  | 'isolated-vm';          // sandbox-iframe is intentionally OMITTED (no-iframe rule, FR-017)

interface PlacementProfile extends BaseProfile {
  /** Whether and how far the client tier may be used. Default profiles: 'deny' (FR-010). */
  clientExecution: ClientExecution;
  /** Permitted execution profiles; an output whose required profile is absent is refused (FR-011). */
  allowedExecutionProfiles: ExecutionProfileName[];
}

/** Added to 016's AbsoluteFloor — the guarantee no profile, not even `trusted`, may drop below. */
interface PlacementFloor {
  noIframeEver: true;                  // §9.4 / Constitution P6 / FR-017
  gateBeforeExecution: true;           // §58 / NFR-002 — any tier, any placement
  noClientExecOfUnclearedOutput: true; // §58.2 / FR-012 — client never the fallback-of-record
  ladderNeverDowngradesIsolation: true;// FR-015
}
```

**Validation.**
- The default/built-in profiles MUST set `clientExecution: 'deny'` (FR-010); only an explicit
  route/output-mode opt-in raises it.
- `allowedExecutionProfiles` MUST NOT include an iframe-based profile (the no-iframe rule, FR-017);
  `sandbox-iframe` is deliberately absent from the type.
- The `PlacementFloor` holds for every profile including `trusted` (FR / edge case "over-trust").

---

## ClientRuntimeCapabilities

The per-request detected signal that marks a request client-eligible (§12.1, §34, §60). Re-detected
per render (a runtime can disappear mid-session — edge case).

```ts
interface ClientRuntimeCapabilities {
  worker: boolean;            // Web Worker support — execution boundary (FR-007, FR-008)
  webgpu: boolean;            // WebGPU present — the client model path (§12.1, §34 Table 4)
  webllm: boolean;            // WebLLM loadable (§12.1, §34)
  promptApi: boolean;         // browser built-in Prompt API / Gemini Nano (§12.1)
  trustedTypesEnforced: boolean; // require-trusted-types-for enforced (Chromium) — hardening (FR-013)
  wasm?: boolean;             // (kit-html, optional) can instantiate the QuickJS-WASM module (FR-024);
                              //   when false, allow-worker-quickjs falls back per the ladder; when
                              //   omitted, WASM is assumed available and the plugin's instantiation is
                              //   the authoritative run-time check.
}

/** Eligible iff the route opted in AND a runtime is present for the requested path. */
type ClientEligible = { eligible: boolean; caps: ClientRuntimeCapabilities };

// Shipped capability predicates (@ever-zero/core, exported alongside the type):
//   supportsClientExecution(caps): caps.worker                                   (FR-007/008)
//   supportsClientModel(caps):     caps.worker && ((caps.webgpu && caps.webllm) || caps.promptApi)  (FR-014)
```

**Validation.**
- Absent the opt-in OR absent the relevant capability, the request MUST fall back to `server-edge`
  (FR-006, acceptance #4).
- For the **execution** path, `worker` is required; for the **client model** path, one of
  `webgpu+webllm` or `promptApi` is additionally required (FR-007, FR-014).
- `trustedTypesEnforced === false` MUST be treated as defense-in-depth lost, not sandbox lost — the
  Worker/WASM/SES boundary still governs (FR-013). By the spec target default, the request MUST fall
  back to `server-edge` with reason `trusted-types-unenforceable` (FR-021, acceptance #8); an operator
  MAY relax this per opted-in route, and the Worker/WASM/SES boundary still holds when they do.
  **As shipped:** this branch exists in `@ever-zero/kit-html` gated by
  `PlacementOptions.fallbackWhenTrustedTypesUnenforceable` (currently defaulting to PROCEED), and
  `@ever-zero/runtime` `decide()` does not yet read this field — see research.md "Known gaps / follow-ups"
  and FR-021's Implementation-status note. The field, the reason code, and the `PlacementEvent` are all
  present; only the default and the runtime guard remain.

---

## ClientSandbox

The client execution boundary (§9.4). Worker is the default; QuickJS-WASM and SES are escalations
for untrusted code. The guest of the QuickJS path gets **zero** injected host capabilities.

```ts
interface ClientSandbox {
  boundary: ClientBoundary;
  /** Worker invariants (FR-008): separate global, no DOM, no cookies, CSP-locked connect-src. */
  worker: { noDom: true; noCookies: true; connectSrc: string[]; postMessageAllow: string[] };
  /** QuickJS-WASM invariants (FR-009): the guest is injected NOTHING — in particular no host fetch. */
  quickjs?: { injectedCapabilities: never[]; hostFetch: false };
  /** SES invariant (FR-009): in-realm OCap; lockdown() applied before any guest runs. */
  ses?: { lockdownApplied: true };
  /** Portable defense-in-depth on top — NOT the sandbox (FR-013). */
  hardening: { cspNonce: true; trustedTypes: 'chromium-enforced-only'; shadowDom: true };
}
```

**Validation.**
- A Worker MUST have no DOM and no cookie access; `connect-src` and `postMessage` are allow-listed
  (FR-008).
- On the QuickJS path, `injectedCapabilities` MUST be empty and `hostFetch` MUST be `false` — the
  guest cannot reach the host's `fetch`/cookies (FR-009; brief caveat).
- An **iframe** MUST NOT appear as a boundary anywhere in this entity (FR-017, Constitution P6).
- Trusted Types MUST be modeled as `chromium-enforced-only` — never asserted as portable (FR-013).

---

## ServerSandbox

The ephemeral Firecracker microVM for heavy/untrusted server-side runs (§58.2). Egress-firewalled
to the profile allowlist, hard-timed-out, torn down after the run. Behind a swappable seam (NFR-005).

```ts
interface ServerSandbox {
  /** Vercel Sandbox by default; swappable behind this seam ([NEEDS CLARIFICATION] SandboxProvider). */
  backend: 'vercel-sandbox';
  /** Egress firewall = the active profile's network allowlist (FR-005). */
  egressAllow: string[];
  /** Hard timeout (ms); the microVM is killed and torn down on expiry (FR-005, edge case). */
  hardTimeoutMs: number;
  ephemeral: true;        // torn down after the run (FR-005)
}

/** The kinds of work that select server-sandbox over server-edge. */
type ServerSandboxJob = 'build-step' | 'data-transform' | 'eval-harness';
```

**Validation.**
- A run exceeding `hardTimeoutMs` or hitting the egress firewall MUST be terminated and reported as
  a failed placement, never partially trusted (FR-005, edge case).
- The microVM MUST be ephemeral and torn down after the run (FR-005).

---

## ClientModelTier

The in-browser model path (§12.1, §60) — a shipped data slice + a small model doing Tier-2
template-fill, riding the **same** governed client tier under the **same** gate and Worker/WASM
boundary. Heavy Tier-3 synthesis stays on the server.

```ts
interface ClientModelTier {
  /** WebLLM / WebGPU / browser Prompt API — detected via ClientRuntimeCapabilities (§12.1, §34). */
  backend: 'webllm' | 'prompt-api';
  /** the shipped, grounded data slice the model renders over (§12.1). */
  dataSlice: unknown;
  /** rides the same client boundary + gate; this tier does Tier-2 only (FR-014). */
  tier: 'tier-2-template-fill';
}
```

**Validation.**
- The client model path MUST pass the same policy gate and run inside the same `ClientSandbox`
  boundary (FR-014).
- Tier-3 synthesis MUST NOT run on this tier — it stays server-side (FR-014, §12.1).
- The `AgentProvider` *adapter* implementing this backend is `007`/§34 — out of scope; this entity
  is only the detected-and-gated shape.

---

## PlacementEvent

The observable record of a client-execution downgrade/refusal, for review (FR-016, §12.1
progressive-enhancement). Consumed by the observability/traffic sinks (`013`/`017`), out of scope
here.

```ts
interface PlacementEvent {
  kind: 'placement-downgrade' | 'placement-refused';
  reason: PlacementReason;       // why the client tier was not used
  resolvedTo: ExecutionPlacement;// always 'server-edge' for a downgrade (FR-012)
  routeId: string;
  clientId: string;
  at: string;                    // ISO
}
```

**Validation.**
- Every refusal/downgrade of client execution MUST emit a `PlacementEvent`, and the visitor MUST
  still receive a usable server-rendered page (FR-016).
- `resolvedTo` MUST be `server-edge` for a downgrade — the client is never the fallback-of-record
  (FR-012, NFR-004).
