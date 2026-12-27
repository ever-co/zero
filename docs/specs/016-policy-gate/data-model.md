# Phase 1 — Data Model: Policy gate for generated code; no-iframe interactivity

**Feature**: `016-policy-gate` · **Spec**: ./spec.md · **Plan**: ./plan.md

The entities below are the spec's **Key Entities**, expressed as TS-ish interfaces. They are
description-only (validator-agnostic, described against Standard Schema; Zod is the default
validator per Appendix L.3). Field-level notes cite the FR/NFR and the design-doc anchor each
encodes. Nothing here is executable config; nothing is committed to the data repo (Constitution
P1 — the SRI manifest and compiled artifact are the *out-of-repo code cache*).

> Brands used: `Untrusted<T>` (feature 002 / Appendix F) marks model-authored code as hostile
> input; `Sri` is a branded `sha384`/`sha512` base64 integrity string.

```ts
type Untrusted<T> = T & { readonly __untrusted: unique symbol };
type Sri = string & { readonly __sri: unique symbol }; // e.g. "sha384-<base64>"
type Host = string & { readonly __host: unique symbol }; // a network host, e.g. "api.example.com"
type ModuleSpecifier = string;                            // an import specifier, e.g. "solid-js"
```

---

## PolicyGate — the pre-compile, pre-execution checkpoint (FR-001/002)

The swappable seam (`@ever-zero/core`). Every Tier-3 code generation passes through it **before** the
`Transformer` (Oxc) compiles (§9.3/§58). The default implementation is the stricter gate in `@ever-zero/kit-html` (Appendix L).

```ts
interface PolicyGate {
  /**
   * Gate one unit of generated code under a chosen profile.
   * MUST run before compile/execution (FR-001/002, NFR-002). Pure of side effects on reject.
   */
  gate(code: Untrusted<GeneratedCode>, profile: SafetyProfile, ctx: GateContext): Promise<GateResult>;
}

interface GeneratedCode {
  source: string;            // TS/JSX the Agent emitted on the Tier-3 path (§9.3)
  origin: "tier-3" | "kit-escape-hatch"; // §9.3 codegen, or the §58.1 .ever/kit/effects.js asset
}

interface GateContext {
  routeId: string;           // for per-route budget caps (§76.5)
  clientId: string;          // for per-client budget caps (§76.5)
  spend: SpendSignal;        // read from the runtime budget subsystem (FR-020)
}
```

**Validation rules.** `gate` MUST be total — a reject yields **no** partial compile/execution
(Acceptance #2). The same code under a stricter profile MUST NOT pass where a looser one would
(Acceptance #7). The gate MUST NOT be reachable-around: no `Transformer` call without a prior
`Pass` (NFR-002).

---

## SafetyProfile — a named bundle of gate settings (FR-003)

```ts
type ProfileName = "strict" | "balanced" | "trusted"; // ordered: strict ⊇ balanced ⊇ trusted (Acceptance #7)

interface SafetyProfile {
  name: ProfileName;
  banned: BannedPatternSet;     // FR-004
  modules: ModuleAllowlist;     // FR-005
  network: NetworkAllowlist;    // FR-006
  budget: Budget;               // FR-007
  floor: AbsoluteFloor;         // invariant across ALL profiles (see below)
}

/**
 * Guarantees no profile — not even `trusted` — may drop below.
 * Candidate members: no-iframe, inert-HTML default, SRI-pinning required.
 * [NEEDS CLARIFICATION: exact membership — §58 orders profiles but names no floor.]
 */
interface AbsoluteFloor {
  noIframeEver: true;           // Constitution P6 / FR-017 / NFR-001 — non-negotiable
  inertHtmlDefault: true;       // FR-011 — generated code never ships as client script
  sriPinningRequired: true;     // FR-008/009 — deps always pinned + verified
}
```

**Validation rules.** Strictness MUST be monotone: `strict.banned ⊇ balanced.banned ⊇
trusted.banned`, and likewise allowlists tighten and budgets shrink as the profile tightens
(Acceptance #7). `floor` MUST be identical across all three (NFR-001/002).

---

## BannedPatternSet — forbidden constructs (FR-004)

```ts
interface BannedPatternSet {
  // The §58 minimum — present in every profile, never removable:
  eval: true;                   // no eval
  newFunction: true;            // no new Function
  rawFetch: true;               // no raw network fetch
  cookieAccess: true;           // no document.cookie
  storageAccess: true;          // no localStorage / sessionStorage / IndexedDB
  processAccess: true;          // no process.* (server globals)
  extra?: BannedRule[];         // a profile MAY add more; MUST NOT remove the minimum
}

interface BannedRule {
  id: string;                   // stable id for the GateEvent
  description: string;          // human-reviewable
  // matched by AST walk over the oxc-parser tree (research D2)
}
```

**Validation rules.** The six minimum flags are always `true` (the §58 banned set is verbatim and
floor-eligible). A static match on any banned construct ⇒ `Reject` (Acceptance #2). *(Shipped: the
match is a source-level scanner today — research D2's AST walk is `TODO(M2)`. `extra` carries
profile-added rules with stable ids — `no-dynamic-import`/`no-worker-ctor`/`no-websocket` — surfaced
as additional matchers; see FR-028/029 and the "Shipped additive seams" note below.)*

---

## ModuleAllowlist & NetworkAllowlist — the allowlists (FR-005/006)

```ts
interface ModuleAllowlist {
  allow: ModuleSpecifier[];     // only these imports are permitted under the active profile
}

interface NetworkAllowlist {
  allow: Host[];                // only these hosts may be connected to
  // Enforced statically AND at runtime via CSP connect-src + the Worker connect-allowlist (§9.4)
  // [NEEDS CLARIFICATION: exact static-vs-runtime division — spec Clarifications #1]
}
```

**Validation rules.** An import not in `modules.allow` ⇒ `Reject` (Acceptance #3). A connect to a
host not in `network.allow` ⇒ `Reject` statically **or** blocked at execution time (Acceptance
#4, FR-006).

---

## Budget — quantitative ceilings (FR-007/020)

```ts
interface Budget {
  // Code budgets — enforced at the gate (§58):
  maxImports: number;           // max number of imports
  maxExecutionMs: number;       // max execution time
  maxNodeCount: number;         // max AST node count
  // Spend budgets — read from the runtime, enforced by degrade-to-cheap-tier (§76.5):
  perClientCap: SpendCap;
  perRouteCap: SpendCap;
}

interface SpendCap { window: "minute" | "hour" | "day"; maxTier3: number; }

interface SpendSignal {        // supplied by the runtime budget subsystem (feature 003)
  clientOverCap: boolean;
  routeOverCap: boolean;
}
```

**Validation rules.** Exceeding any code budget ⇒ `Reject` (Acceptance #5). `clientOverCap ||
routeOverCap` ⇒ the runtime degrades to the cheap-tier default (FR-020, §76.5) — the
denial-of-wallet backstop.

---

## SriManifest — the reviewable, frozen dependency record (FR-008/009, NFR-005)

```ts
interface SriManifest {
  generatedAt: string;          // ISO timestamp
  deps: PinnedDep[];            // resolve-latest-then-freeze (§58)
}

interface PinnedDep {
  name: string;                 // package name
  version: string;              // the frozen, resolved version
  integrity: Sri;               // subresource-integrity hash of the fetched content (sha256|sha384|sha512; default sha384)
}
```

> **Shipped (FR-030).** `Sri` is `<algorithm>-<base64>` for `algorithm ∈ {sha256, sha384, sha512}`,
> default `sha384`. Verification (`verifyDep`) recomputes with the **pinned digest's own algorithm**
> and compares in **constant time**; a malformed pin fails closed. `packages/plugins/kit-html/src/policy/sri.ts`.

**Validation rules.** Every dep MUST carry a verified `integrity`. On (re)fetch, if computed
digest ≠ `integrity` ⇒ `Reject` (FR-009, Acceptance #6, Edge case). The manifest is a **reviewable
artifact** (NFR-005) and lives in the out-of-repo code cache, **never** in the data repo
(Constitution P1). [NEEDS CLARIFICATION: re-gating when deps are re-resolved — spec NFR-003.]

---

## GateResult — pass-with-manifest or reject-with-reason (FR-010/019)

```ts
type GateResult = GatePass | GateReject;

interface GatePass {
  ok: true;
  manifest: SriManifest;        // the frozen deps; input to the post-gate Oxc compile (§9.3)
}

interface GateReject {
  ok: false;
  reason: RejectReason;         // why it failed (drives the GateEvent + the safe fallback)
  ruleId?: string;              // the banned rule / allowlist entry / budget that tripped
}

type RejectReason =
  | "banned-pattern" | "module-not-allowed" | "network-not-allowed"
  | "budget-exceeded" | "sri-mismatch" | "spend-cap-exceeded";
```

**Validation rules.** A `GateReject` MUST cause a `SafeFallback` to be served (FR-010) and a
`GateEvent` to be recorded (FR-019). A `GatePass` is the *only* gateway to the `Transformer`.

> **Shipped shape (additive alignment note).** The as-built `GatePass`/`GateReject` match the shapes
> above exactly — `GatePass = { ok:true, manifest }`, `GateReject = { ok:false, reason, ruleId? }`
> (`packages/plugins/kit-html/src/policy/types.ts`; minimal subset in `packages/core/src/policy/gate.ts`).
> The two **v2 axes are carried adjacent to the result, not as fields on it**:
>   - **Placement** is a separate `PlacementDecision = { placement, boundary?, reason, cleared: GatePass }`
>     constructed only over a `GatePass` (see "ExecutionPlacement & PlacementProfile" below). The
>     `GatePass` is the proof-the-gate-ran token the decision consumes — there is no `PlacementDecision`
>     over a `GateReject` (FR-021/023, NFR-002).
>   - The **heal-loop exact-error detail** is the `CompileError` type owned by feature 029
>     (`{ stage, message, location?, span?, ruleId?, rejectReason?, raw? }`), mapped from a
>     validate-stage `GateReject` via `buildValidateError`/`validateError` (FR-025). The gate's own
>     `GateReject` is not widened with a `detail` field.

---

## GateEvent — the observable rejection / cap-breach record (FR-019, NFR-007)

```ts
interface GateEvent {
  kind: "policy-reject" | "budget-cap-breach";
  reason: RejectReason;
  routeId: string;
  clientId: string;
  ruleId?: string;
  at: string;                   // ISO timestamp
  // Exported via OpenTelemetry (Appendix L.4); an anomaly signal, not a silent failure (§76.5)
}
```

---

## InertHtmlIsland — the default delivery form (FR-011/012)

```ts
interface InertHtmlIsland {
  html: string;                 // server-rendered, non-executing markup (§9.4)
  state: SerializedState;       // serialized state shipped alongside (no client script)
  hydration: "solid-signal";    // declarative signal islands — NOT arbitrary client code (§9.4)
}
type SerializedState = Record<string, unknown>;
```

**Validation rules.** `html` MUST be inert (no `<script>` carrying generated code) on the default
path (FR-011). Interactivity expressible declaratively MUST use signal hydration, not model code
(FR-012).

---

## HardeningStack — the per-response browser defenses (FR-013/014, NFR-004)

```ts
interface HardeningStack {
  csp: { nonce: string; requireTrustedTypesForScript: true; connectSrc: Host[]; /* strict */ };
  trustedTypes: { policyName: string; enforced: true };
  shadowDom: { mode: "closed" | "open"; encapsulatesMarkupAndStyles: true };
}
```

**Validation rules.** All three layers MUST be present on **every** browser response (Acceptance
#9). Removing any one layer MUST NOT silently pass the gate (NFR-004 — defense-in-depth). The
primary content projection MUST remain crawlable (NFR-006). [NEEDS CLARIFICATION: browser baseline
/ graceful degradation when Trusted Types or Shadow DOM is unavailable — spec Clarifications #3.]

---

## WorkerSandbox — the sole client-eval escape hatch (FR-015/016/017)

```ts
interface WorkerSandbox {
  isolation: "web-worker";      // NEVER "iframe" (FR-017, NFR-001) — iframe is not a valid value
  capabilities: {
    dom: false;                 // no DOM access
    cookies: false;             // no cookie access
    connect: Host[];            // restricted connect allowlist (CSP-locked connect-src, §9.4)
    messageChannel: MessageContract; // restricted postMessage allow-list
  };
  interpreter?: "quickjs-wasm"; // OPTIONAL highest-assurance tier inside the Worker (FR-016)
  // [NEEDS CLARIFICATION: when quickjs-wasm is required vs. plain Worker — spec Clarifications #2]
}

interface MessageContract { allow: string[]; } // only these message types cross the boundary
```

**Validation rules.** `isolation` MUST be `"web-worker"` — an iframe is rejected by type
(Acceptance #10/#11, FR-017). `dom` and `cookies` MUST be `false` (Acceptance #10). This is the
*only* sanctioned dynamic-client-logic path (FR-015).

---

## SafeFallback — the always-usable response (FR-010/020)

```ts
interface SafeFallback {
  tier: "cached" | "template";  // a Tier-0/1 cheap-tier response (§76.5)
  reason: RejectReason;         // why the expensive path was foreclosed
}
```

**Validation rules.** Served whenever the gate rejects (FR-010) or a spend cap breaches (FR-020);
the visitor always gets a usable page (Acceptance #12, §76.5).

---

## ExecutionPlacement & PlacementProfile (v2 — shipped shapes)

The placement axis the gate gains in v2. Shipped in `packages/core/src/policy/{placement.ts,
profile.ts}` and `packages/plugins/kit-html/src/policy/placement.ts`. The decision is constructed
ONLY over a `GatePass` (FR-021/023, NFR-002) — placement changes WHERE cleared output runs, never
WHAT it produces.

```ts
type ExecutionPlacement = "server-edge" | "server-sandbox" | "client"; // ladder, most-trusted-first (FR-021)
type ClientBoundary = "worker" | "worker-quickjs" | "worker-ses";       // never "iframe" (FR-017)
type ClientExecution = "deny" | "allow-worker" | "allow-worker-quickjs"; // default "deny" (FR-022)
type ExecutionProfileName = "standard" | "sandbox-worker" | "sandbox-shadowrealm" | "isolated-vm"; // no iframe profile

interface PlacementFloor {            // identical across strict/balanced/trusted; trusted relaxes CHECKS, never the floor
  noIframeEver: true;
  gateBeforeExecution: true;          // any tier, any placement (NFR-002)
  noClientExecOfUnclearedOutput: true;// client is never the fallback-of-record (FR-023)
  ladderNeverDowngradesIsolation: true;
}

interface PlacementProfile extends SafetyProfile {  // the 016 profile + the placement delta (CON-001 of 026)
  clientExecution: ClientExecution;                  // §58, default "deny" on all built-ins (FR-022)
  allowedExecutionProfiles: readonly ExecutionProfileName[]; // FR-022; an iframe profile is unrepresentable (FR-017)
  placementFloor: PlacementFloor;
}

interface PlacementDecision {          // constructed ONLY over a GatePass (FR-021/023, NFR-002)
  placement: ExecutionPlacement;
  boundary?: ClientBoundary;           // present iff placement === "client"
  reason: PlacementReason;
  cleared: GatePass;                   // the gate-cleared input this decision was made over
}
```

**Validation rules.** A `PlacementDecision` MUST default to `server-edge` and MUST select `client`
only when `clientExecution !== "deny"`, the required execution profile is in
`allowedExecutionProfiles`, AND a client runtime is detected; any refusal/downgrade resolves to
`server-edge` and emits a `PlacementEvent` (FR-024). The decision logic + sandbox host seams are
owned by feature `026-client-execution-tier`; this feature owns the *contract* shapes above.

## CompileError — the heal-loop exact-error signal (v2 — owned by 029, shipped)

The typed failure the self-healing loop re-prompts against (FR-025). NOT a `detail` field on
`GateReject`; a distinct value the loop maps a validate-stage `GateReject` into. Shipped in
`packages/runtime/src/tiers/synthesis/contracts.ts` + `packages/plugins/kit-html/src/engine/heal.ts`.

```ts
type FailureStage = "transpile" | "validate" | "sandbox-load";        // §9.3
interface Position { line: number; column: number; }                   // 1-based
interface SourceSpan { start: Position; end: Position; }

interface CompileError {              // re-promptable iff message is a non-empty specific string
  stage: FailureStage;
  message: string;
  location?: Position;
  span?: SourceSpan;                  // the offending source span the model repairs (§9.3)
  ruleId?: string;                    // only when stage === "validate": the §58 rule that tripped (FR-025)
  rejectReason?: RejectReason;        // the gate's reason carried through (FR-025)
  raw?: unknown;                      // raw diagnostic for observability
}
```

**Validation rules.** A validate-stage `GateReject` MUST map to a `CompileError` carrying the gate's
`reason` (→ `rejectReason`) and `ruleId` so the model repairs against the actual §58 constraint
(FR-025); the mapping MUST NOT be used to weaken the profile on retry (FR-026, NFR-010).

## Shipped additive seams (alignment notes — additive, none weakens the floor)

- **BannedPatternSet extension.** Beyond the six §58 minimum flags (always `true`), the shipped
  scanner catches global-qualified/computed-member bypass spellings and extra egress surfaces, and
  exposes an `extraMatchers` seam + per-profile `extra` rules (`no-dynamic-import`, `no-worker-ctor`,
  `no-websocket` on `strict`; a subset on `balanced`; none on `trusted`) — FR-028/029. These only ADD
  detections (`packages/plugins/kit-html/src/policy/analyze.ts` + `profiles.ts`).
- **SriManifest algorithm policy.** `integrity` may be `sha256`/`sha384`/`sha512` (default `sha384`);
  verification recomputes with the **pinned digest's own algorithm** and compares in **constant time**;
  a malformed pin fails closed (FR-030, `sri.ts`). The `Sri` brand pattern accepts all three.
- **Resolver fail-closed.** A dependency-resolver throw becomes `Reject{ reason:"sri-mismatch",
  ruleId:"resolve-failed" }` by default (`onResolveError: "reject"`), never a silent empty manifest —
  a `GatePass` MUST carry a real frozen manifest (FR-031, `gate.ts`).
- **GateEvent sink.** Emitted through an optional, clock-injectable `GateEventSink` (`onEvent`) rather
  than a hardwired exporter (FR-019/032, `gate.ts`).
- **InertHtmlIsland hydration marker.** The shipped renderer (`renderer/render-html.ts`) emits island
  hook points as `data-ever-island` + `data-ever-hydrate="<kinds>"` + `data-ever-node` (+ optional
  `data-ever-action`), not a single `hydration: "solid-signal"` attribute. The `InertHtmlIsland`
  interface above is the conceptual shape; the concrete DOM contract is the `data-ever-*` attribute set.

## Relationships

```
PolicyGate.gate(code, SafetyProfile, GateContext) → GateResult
   SafetyProfile  ─owns→ BannedPatternSet · ModuleAllowlist · NetworkAllowlist · Budget · AbsoluteFloor
   PlacementProfile = SafetyProfile + { clientExecution, allowedExecutionProfiles, placementFloor }  (v2)
   GatePass       ─carries→ SriManifest ─has→ PinnedDep[] (each pinned by Sri)
   GatePass       ─is the only value→ PlacementDecision is constructed over (v2; placement ⟂ GatePass, not a field)
   GateReject     ─triggers→ SafeFallback  AND  ─emits→ GateEvent  AND  ─(validate stage) maps to→ CompileError (v2)
   GatePass       ─is the only entry to→ Transformer(Oxc) → compiled artifact (out-of-repo cache)
Delivery (default): compiled artifact ─executes server-side→ InertHtmlIsland (data-ever-island) + HardeningStack
Delivery (dynamic): WorkerSandbox / ClientSandbox (optionally quickjs-wasm/SES) — the ONLY client-eval path, never an iframe
```
