# Implementation Plan: Governed client-side execution tier

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **placement axis** layered onto the existing policy gate (`016-policy-gate`) — a
> `PlacementDecision` made *after* the gate clears that chooses among three policy-selected
> places (server/edge default → Vercel Sandbox Firecracker microVM → governed client tier:
> Worker → QuickJS-WASM/SES under CSP/Trusted-Types/Shadow-DOM), plus the typed seams for the
> client-runtime detector, the client sandbox host, and the server sandbox host. The policy
> gate's own checks (banned patterns, allowlists, budgets, SRI, profiles, no-iframe hardening)
> are owned by `016` and reused, not redefined. The render IR (`004`), the request lifecycle/
> tiers (`003`), and the in-browser `AgentProvider` adapter (`007`/§34) are out of scope and are
> separate features. Everything traces to the design doc (§58, §58.2, §9.4, §12.1, §60, §34,
> §4, Appendix F, Appendix L.2/L.3); nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1: one ecosystem for Agent + web + CLI (§43). Constitution P12: single complete TypeScript runtime; Python/Rust deferred. The placement logic is pure-TS and runtime-agnostic. |
| Gate it extends | **`@ever-zero/core` `PolicyGate` + `SafetyProfile` (feature `016-policy-gate`)** | §58: "The gate also decides PLACEMENT … `clientExecution` (deny \| allow-worker \| allow-worker-quickjs) and an `allowedExecutionProfiles` allowlist." This feature adds fields to the existing profile and a placement to the gate result; it does NOT fork the gate (CON-001). |
| Placement model | **Three-tier ladder, most-trusted-boundary-first: `server-edge` → `server-sandbox` → `client`** | §58.2: "Ever Zero executes generated output in one of three policy-selected places." §9.4: "placement is a policy choice, not a fork." The placement decision picks the *highest allowed* the policy permits, defaulting to server. |
| Server default | **Nitro / Oxc server execution → inert HTML + serialized state + Solid signal islands** | §9.4: "Run generated code server/edge-side; ship inert HTML." §58.2: "Server-side remains the default." Generated code never reaches the client as script on the default path (FR-004). |
| Server sandbox host | **Vercel Sandbox — `@vercel/sandbox` (Firecracker microVM), egress-firewalled, hard timeout** | §58.2: "a Vercel Sandbox Firecracker microVM (heavy / untrusted server-side runs — ephemeral, egress-firewalled)." Appendix L.3 places sandbox/eval on the platform. Research brief: GA Jan 30 2026, purpose-built for untrusted/AI-generated code, configurable egress firewall. Behind a typed seam so it is swappable (NFR-005). |
| Client boundary (default) | **Web Worker** — separate global, no DOM, no cookies, CSP-locked `connect-src`, postMessage allow-list | §9.4: "The client boundary is a Web Worker, not an iframe." Constitution P6. The default client boundary for `allow-worker`. |
| Client boundary (untrusted) | **QuickJS-in-WASM inside the Worker (zero injected host capabilities) → SES Compartment / `lockdown()` fallback** | §9.4: "for untrusted generated code, a QuickJS-in-WASM interpreter inside that Worker (the guest gets no injected host capabilities — no host fetch), or an SES Compartment / lockdown()." Brief: `quickjs-emscripten` is the shipping path; SES is production-grade for in-realm OCap; ShadowRealm not yet cross-browser. |
| Portable hardening | **CSP nonces + `require-trusted-types-for 'script'` + Shadow DOM — defense-in-depth, Chromium-enforced only; when unenforceable ⇒ server-fallback (spec target; code default not yet flipped)** | §9.4: Trusted Types is "Chromium-enforced; Firefox/Safari/WebKit in progress, so it is defense-in-depth, not the sandbox. The real client boundary is the Worker/WASM/SES tier." (FR-013.) **Spec target:** where `require-trusted-types-for 'script'` cannot be enforced, the placement decision refuses client execution and **falls back to server rendering** by default (FR-021, acceptance #8). **As shipped:** the branch + reason + `PlacementEvent` exist in `@ever-zero/kit-html`, gated by `PlacementOptions.fallbackWhenTrustedTypesUnenforceable` which defaults to PROCEED; `@ever-zero/runtime` `decide()` does not yet read `caps.trustedTypesEnforced` — see research.md "Known gaps / follow-ups". |
| Capability detection | **Per-request feature detection: Worker support; WebGPU/WebLLM; browser Prompt API; Trusted-Types enforcement** | §12.1: the client tier "activates only when … a client runtime (WebGPU / WebLLM or the browser Prompt API) is detected; otherwise the request falls back to the edge." §34 Table 4 (in-browser backend family). §60 ("The client can be a tier"). |
| Client model path | **WebLLM / WebGPU / Prompt API doing Tier-2 template-fill over a shipped data slice — rides the same tier** | §12.1: client tier is Tier-2 template-fill moved to the client; "Heavy Tier-3 synthesis stays on the server." §60. The model *adapter* is `007`/§34 (out of scope); this feature only detects + gates it (FR-014). |
| Execution-profile model | **`allowedExecutionProfiles` allowlist** | §58 / §4: adopt "its execution-profile/placement model." The profile type carries `allowedExecutionProfiles: "standard" \| "isolated-vm" \| "sandbox-worker" \| "sandbox-iframe" \| "sandbox-shadowrealm"` — the sandbox tier is a *policy-selected capability*. Ever Zero adopts the policy engine + profile model, NOT browser-Babel/JSPM/Preact (CON-002). |
| Opt-in surface | **Declarative `ever.yml` per route / output-mode (placement + profile + `clientExecution`)** | §12.1: "the route / output-mode opts in." Constitution P1: declarative, non-executable, Agent-editable YAML. The full schema is owned by scaffold (out of scope); this feature reads only the placement selection keys. [NEEDS CLARIFICATION: exact key shape.] |
| Determinism | **Projection recovers determinism at the projection layer regardless of placement** | Constitution P3; §60. Same `(intent, data-version, seed)` ⇒ same projection server or client (FR-019). Placement moves *where* projection runs, not *what* it produces. |
| Testing | **Vitest** (unit/contract over the placement decision + seams), plus a headless-browser smoke for the Worker/QuickJS boundary (no host capability leaks) | Vite-native runner, consistent with the substrate (Appendix L.1). The boundary guarantees (no host `fetch` in the QuickJS guest; no DOM/cookies in the Worker) need a browser-context assertion. [NEEDS CLARIFICATION: design doc names no test runner; Vitest chosen for substrate consistency.] |
| Performance & constraints | Client tier is **opt-in** so first-load WASM/model bytes are paid only where chosen; SES considered as the lighter default boundary; placement decision is O(1) per request after detection | §12.1 trade-offs ("the first load ships more bytes … progressive enhancement"). NFR-006. [NEEDS CLARIFICATION: QuickJS-WASM vs SES as default untrusted boundary.] |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — the `PolicyGate` / `SafetyProfile` / `GateResult` seam from `016`, imported as **types**; this feature adds `clientExecution` + `allowedExecutionProfiles` to the profile and a `placement` to the pass result. No vendor edge.
- `@vercel/sandbox` — the Firecracker-microVM server-sandbox backend, behind a `ServerSandbox` seam so it is swappable (NFR-005). The SDK is open-source (brief). [Hard-dependency vs `SandboxProvider` seam — Phase-0 / Open Question.]
- `quickjs-emscripten` (QuickJS-in-WASM) — the untrusted-client interpreter; the guest gets **zero** injected host capabilities (brief caveat: "you must not run untrusted code if enabling fetch"). Loaded only on the client tier, only where the profile requires it.
- `ses` (Hardened JavaScript — `lockdown()` + `Compartment`) — the lighter in-realm OCap boundary; the available shim while `ShadowRealm` is not cross-browser (brief).
- The render IR + Solid renderer (`004`) and the in-browser `AgentProvider` (`007`/§34) are consumed as typed tokens only — not imported as implementations here.

The placement layer deliberately does **not** depend on: the json-render catalog internals, the cache, the Git host, or any model SDK. It consumes "cleared output" and emits a placement; the boundaries it points at are typed seams.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The opt-in (placement + profile + `clientExecution`) lives in declarative `ever.yml`; the kernel reads it, never an `ever.config.ts`. No code is committed to the data repo; the QuickJS/SES runtimes are kit-layer build inputs, not facts (FR-020, §58.1/§45). |
| 2 | Agent is the request handler | **NA** (boundary) | Placement runs after the Agent produced and the gate cleared the output. The in-browser model path (FR-014) is the Agent running on the client; placement only detects + gates it, never replaces the handler. |
| 3 | Probabilistic planning, deterministic output | **PASS** | FR-019 / NFR-003: moving projection to the client MUST NOT make output probabilistic; the projection layer recovers determinism, and a server-pinned golden snapshot reproduces on the client for the same `(intent, data-version, seed)`. |
| 4 | Cache-first | **NA** | Tier/cache selection is `003`. Placement consumes already-cleared output; it does not re-decide tiers. The client model path serves Tier-2 template-fill (cheap), keeping Tier-3 on the server (FR-014). |
| 5 | No hallucinated facts — grounded | **NA** | Grounding is upstream. The client model path renders over a *shipped data slice* (§12.1), i.e. grounded data, not raw assertion; provenance/grounding rules are unchanged. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** (central) | NFR-001 / FR-008/009/010/013/017: the client boundary is Worker → QuickJS-WASM (zero host capabilities) / SES; CSP/Trusted-Types/Shadow-DOM are defense-in-depth, never the sandbox; iframe is never an isolation boundary for human projection. Nothing executes (any placement) until the gate clears (NFR-002). |
| 7 | One source, every audience | **NA** | A bi-modal-projection concern (`018`). The client tier projects the *same* IR; placement does not fork human/agent surfaces. (The agent-targeted `ui://` iframe is a different surface, §36, out of scope — FR-017.) |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-005: the client-runtime detector, the client sandbox host, and the server sandbox host are typed seams; the Vercel Sandbox backend is swappable behind `ServerSandbox`. No vendor is baked into the placement logic. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The sandbox/detector backends are providers selected by token; the opt-in is `ever.yml` data, not build wiring (FR-020). Profiles are data the Agent edits. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Out of scope (`013`). Placement emits `PlacementEvent`s the improvement loop may observe, but never auto-modifies the safety/placement floor (NFR-004). |
| 11 | Stable, crawlable URLs | **PASS** (by preservation) | Server/edge stays the default and ships indexable inert HTML; the client tier is progressive enhancement over the same stable URL, never instead of one (§11, §12.1 fallback). |
| 12 | TypeScript first; one spec across languages | **PASS** | The placement layer ships in the single TypeScript runtime; the typed placement/profile contract is authoritative and MUST NOT be forked by later Python/Rust runtimes (NFR-005). |

**Violations / gates:** none. No principle is violated. The Trusted-Types-unenforceable fallback is now **settled** (default = server-fallback; FR-021). The four remaining open items are clarifications (server-sandbox provider abstraction; default profile; default untrusted-client boundary; `ever.yml` key shape), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates/extends in the `ever` monorepo (per §43/§65.3 layout). Placement is a **runtime** concern living next to the policy gate it extends; the contract types it adds to the profile live in `@ever-zero/core`; the concrete sandbox/detector backends are plugins.

```
packages/
  core/                              # @ever-zero/core — contracts only (feature 002/016)
    src/
      policy/
        gate.ts                      # (016) PolicyGate + GateResult — EXTENDED: GatePass gains `placement?`
        profile.ts                   # (016) SafetyProfile — EXTENDED: + clientExecution + allowedExecutionProfiles
        placement.ts                 # NEW: ExecutionPlacement, PlacementDecision, ClientBoundary, PlacementReason
        runtime-capabilities.ts      # NEW: ClientRuntimeCapabilities (the detection signal shape)
        sandbox.ts                   # NEW: ServerSandbox + ClientSandbox typed seams (swappable, NFR-005)

  runtime/                           # @ever-zero/runtime — the request pipeline (feature 003 owns the lifecycle)
    src/
      placement/
        decide.ts                    # the placement decision: cleared output + profile + caps -> PlacementDecision
        ladder.ts                    # most-trusted-first ladder; only escalates boundary or falls to server
        detect.ts                    # client-runtime capability detection wiring (consumes the detector seam)
        fallback.ts                  # downgrade-to-server + PlacementEvent emission (FR-012, FR-016)
      placement.test.ts

  plugins/
    sandbox-vercel/                  # @ever-zero/plugin-sandbox-vercel — ServerSandbox impl over @vercel/sandbox
      src/index.ts                   #   Firecracker microVM, egress firewall = profile allowlist, hard timeout
    client-sandbox/                  # @ever-zero/plugin-client-sandbox — ClientSandbox impl
      src/
        worker.ts                    #   the capability-stripped Web Worker bootstrap (no DOM/cookies)
        quickjs.ts                   #   QuickJS-in-WASM host inside the Worker; ZERO injected host capabilities
        ses.ts                       #   SES Compartment / lockdown() in-realm OCap boundary
        harden.ts                    #   CSP nonce + Trusted Types + Shadow DOM application (defense-in-depth)
    client-detect/                   # @ever-zero/plugin-client-detect — ClientRuntimeCapabilities detector
      src/index.ts                   #   Worker / WebGPU / WebLLM / Prompt API / Trusted-Types probes

docs/specs/026-client-execution-tier/
  spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md
  contracts/
    placement.ts                     # the PlacementDecision/ExecutionPlacement TS contract (extends 016 GateResult)
    safety-profile.placement.ts      # the SafetyProfile placement extension (clientExecution + allowedExecutionProfiles)
    client-sandbox.contract.md       # the ClientSandbox boundary contract (Worker → QuickJS/SES; no-capability rules)
    server-sandbox.contract.md       # the ServerSandbox (Vercel Sandbox) contract: egress firewall + timeout + teardown
    placement-policy.schema.json     # the ever.yml route/output-mode placement opt-in, as JSON Schema
```

Notes:
- The **contract additions** (placement on the gate result; `clientExecution` + `allowedExecutionProfiles` on the profile) live in `@ever-zero/core` so they ride the same swappable-seam pattern as `016`; the **decision logic** lives in `@ever-zero/runtime`; the **backends** are plugins. This keeps the gate vendor-free and the sandbox hosts swappable (Constitution P8, NFR-005).
- This feature does **not** redefine `016`'s gate; it imports `PolicyGate`/`SafetyProfile` and adds fields. The `client-sandbox` plugin reuses `016`'s no-iframe hardening stack rather than re-implementing it.

**Implementation status (as shipped, 2026-06) — what exists vs. what is still planned:**

| Planned path | Status | Notes |
|---|---|---|
| `packages/core/src/policy/{placement,profile,runtime-capabilities,sandbox}.ts` + `policy/index.ts` | **DONE** | All present and re-exported from `@ever-zero/core/policy`; vendor-free. Adds `ClientModelTier`, constants (`EXECUTION_PLACEMENTS`, `CLIENT_BOUNDARIES`, `EXECUTION_PROFILE_NAMES`), guards (`isClientPlacement`, `isWellFormedPlacement`, `supportsClientExecution`, `supportsClientModel`). `gate.ts` carries the minimal stable 016 subset until 016 lands fully. |
| `packages/core/src/policy/gate.ts` (016 EXTENDED: `GatePass` gains `placement?`) | **PARTIAL** | The placement axis lives in separate core modules; the runtime brands `requiredProfile` on its own `GatePass` edge (`placement/contracts.ts`). The `placement?`-on-GatePass shape described above is conceptual, not the literal field name. |
| `packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts` + `index.ts` | **DONE** | Plus `contracts.ts` (an M0 structural mirror of the core contract — see its `TODO(M0)`). Decision fn `decide` is re-exported package-root as **`decidePlacement`** (also `classify`→`classifyClientCaps`, `isRefusal`→`isPlacementRefusal`). `createPlacementDecider` binds detector + event sink (FR-022). |
| `packages/runtime/src/placement.test.ts` | **MOVED** | Lives at `packages/runtime/test/placement-decision.test.ts`; core types covered by `packages/core/test/placement.test.ts`. |
| `packages/plugins/sandbox-vercel/` | **NOT YET** | Directory absent; `ServerSandbox` seam exists in core. Tracked as task T004/T023. |
| `packages/plugins/client-sandbox/` | **NOT YET** | Directory absent; `ClientSandbox` seam exists in core. Tracked as T004/T024 + the browser tests T014/T015. |
| `packages/plugins/client-detect/` | **NOT YET** | Directory absent; `ClientRuntimeDetector` seam + `@ever-zero/runtime` `detect.ts` exist. Tracked as T004/T025. |
| (undocumented surface) `packages/plugins/kit-html/src/policy/placement.ts` | **DONE (additional)** | A **third** conforming placement surface — the kit's policy-gate placement hook with `createPlacementDecider`, `PlacementOptions`, `requiredExecutionProfile`, and an optional `wasm` capability. Documented additively in spec NFR-008 / FR-022..024 and research D10. |

The seams and decision logic are real and tested today; the three concrete backend plugins are the main remaining build-out, and the FR-021 default flip + runtime guard are the main remaining behavior gap (research.md "Known gaps / follow-ups").

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §58/§58.2/§9.4/§12.1/§60/§34/§4/Appendix F/L and the research brief):

1. **Placement-as-policy over one IR** — placement is a decision after the gate, not a fork; the ladder picks the highest *allowed* boundary, defaulting to server. (Decision: §58.2/§9.4.)
2. **Three places & their ordering** — server/edge (default) → Vercel Sandbox Firecracker microVM → governed client tier; trust ordering and when each is selected.
3. **Server sandbox = Vercel Sandbox** — Firecracker microVM, egress firewall = profile allowlist, hard timeout, ephemeral; whether it is a fixed dependency or a `SandboxProvider` seam (Open Question).
4. **Client boundary ladder** — Worker (default) → QuickJS-in-WASM (zero host capabilities) → SES Compartment; ShadowRealm deferred (not cross-browser). Which is the default untrusted boundary (QuickJS-WASM vs SES) given first-load cost (Open Question).
5. **Trusted Types is defense-in-depth, not the sandbox** — Chromium-only enforcement; the real boundary is Worker/WASM/SES. **Settled (default = server-fallback):** where `require-trusted-types-for 'script'` cannot be enforced (Firefox/Safari/WebKit), refuse client execution and fall back to server rendering, recording a `PlacementEvent`; operators MAY relax per route but the Worker/WASM/SES boundary still holds (FR-021).
6. **Capability detection** — Worker / WebGPU / WebLLM / Prompt API / Trusted-Types probes mark a request client-eligible; absent the signal or the opt-in, fall back to the edge.
7. **`clientExecution` + `allowedExecutionProfiles`** — the profile fields; default `deny`; mapping output's required profile to the allowlist.
8. **What stays rejected** — browser-Babel transpile, runtime-npm (JSPM), Preact hydration; the client tier accepts only already-compiled/declarative output (CON-002).
9. **Determinism across placement** — the projection layer recovers determinism; a server golden snapshot must reproduce on the client (FR-019).
10. **Shipped seam topology (D10)** — one placement contract realized across three conforming surfaces (`@ever-zero/core` authoritative, `@ever-zero/runtime` decision logic + M0 mirror, `@ever-zero/kit-html` policy-gate hook); plus the Known gaps / follow-ups observed during the docs↔code alignment pass.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §58.2/§9.4/§12.1 as TS-ish interfaces: `ExecutionPlacement`, `PlacementDecision`, `ClientBoundary`, `PlacementReason`, `ClientExecutionPolicy` (`deny|allow-worker|allow-worker-quickjs`), `AllowedExecutionProfiles`, `ClientRuntimeCapabilities`, `ServerSandbox`, `ClientSandbox`, `ClientModelTier`, `PlacementEvent`, plus the validation rules (gate-before-execution, ladder-never-downgrades, default-deny, no-iframe, determinism-across-placement, client accepts only compiled/declarative output).
- **`contracts/`**:
  - `placement.ts` — the `PlacementDecision`/`ExecutionPlacement` TS contract, importing `016`'s `GateResult` and adding `placement` to a pass.
  - `safety-profile.placement.ts` — the typed extension to `016`'s `SafetyProfile`: `clientExecution` + `allowedExecutionProfiles`, default-deny, the `AbsoluteFloor` addition (no client execution of un-cleared output).
  - `client-sandbox.contract.md` — the `ClientSandbox` boundary contract: Worker (no DOM/cookies/CSP-locked) → QuickJS-WASM (zero injected capabilities) → SES; the no-iframe + Trusted-Types-is-not-the-sandbox rules.
  - `server-sandbox.contract.md` — the `ServerSandbox` (Vercel Sandbox) contract: Firecracker microVM, egress firewall = profile allowlist, hard timeout, teardown.
  - `placement-policy.schema.json` — JSON Schema for the `ever.yml` route/output-mode placement opt-in.
- **`quickstart.md`** — how a developer exercises the feature once built: take a cleared gate result, run the placement decision under a default profile (→ server), under an opted-in `allow-worker` route with a runtime detected (→ Worker), under `allow-worker-quickjs` with untrusted code (→ QuickJS-WASM, no host fetch), with no runtime (→ server fallback + event), and prove the determinism, no-iframe, default-deny, and gate-before-execution invariants.

## Complexity & Risks

- **The placement floor must be unbreakable.** The whole feature only adds value if "nothing executes until the gate clears" and "no client execution of un-cleared output" hold for *every* placement. The risk is that adding a third place quietly opens a fourth path around the gate. Mitigation: placement consumes only a `GatePass` (a branded, gate-cleared value) and the ladder has no constructor for client execution that does not require a pass; contract tests assert no placement accepts a non-pass.
- **The QuickJS guest must get zero host capabilities.** The brief's hard caveat — "you must not run untrusted code if enabling fetch" (host `fetch` leaks host cookies) — means the boundary is real only if *nothing* is injected. Risk: a convenience injection (logging, a host callback) silently widens the guest. Mitigation: the `ClientSandbox` contract forbids capability injection on the QuickJS path; a browser-context test asserts the guest cannot reach `fetch`/`document`/`cookie`.
- **The ladder must never downgrade isolation.** FR-015: if QuickJS-WASM is required but only a plain Worker is available, the decision must fall to the server, never run untrusted code on a weaker boundary. Risk: a "best-effort" fallback that keeps execution on the client at a lower trust level. Mitigation: ladder moves only *up* in trust or *out* to the server; tested explicitly.
- **Trusted Types is not portable.** Chromium-only enforcement (Firefox/Safari/WebKit "in progress") means Trusted Types cannot be the sole guard; treating it as the sandbox would be a real defect. Mitigation: it is encoded as defense-in-depth; the real boundary is always Worker/WASM/SES. **Settled:** the unenforceable-fallback policy now defaults to **server-fallback** — where `require-trusted-types-for 'script'` cannot be enforced, client execution is refused and the request is served server-side, recording a `PlacementEvent` (FR-021, acceptance #8).
- **First-load byte cost.** Shipping QuickJS-WASM (and possibly a client model) adds first-load bytes (§12.1). Risk: paying that cost where it is not wanted. Mitigation: the client tier is opt-in per route; SES is considered the lighter default boundary. Default-untrusted-boundary choice is a `[NEEDS CLARIFICATION]`.
- **Server-sandbox vendor coupling.** Vercel Sandbox couples to the hosting story but is a hard dependency for self-hosters; whether to abstract it as a `SandboxProvider` seam (E2B / self-hosted Firecracker / `isolated-vm`) is a genuine open question (NFR-005). The seam is designed so the abstraction can land without reworking placement.
- **Open clarifications (genuine doc gaps):** the Trusted-Types-unenforceable fallback is now **settled** (default = server-fallback; FR-021). Four remain — server-sandbox provider abstraction; default profile for a client-eligible route; default untrusted-client boundary (QuickJS-WASM vs SES); `ever.yml` opt-in key shape — all routed to Governance, none a constitutional conflict.

## Progress

- [x] Spec read; all FR/NFR/CON traced to design-doc sections (§58, §58.2, §9.4, §12.1, §60, §34, §4, Appendix F/L) or constitution principles
- [x] Phase 0 research complete (`research.md`) — 10 decisions recorded with rationale + alternatives (D1–D9 + D10 seam topology), plus Known gaps / follow-ups
- [x] Constitution Check passed (no unjustified violations; Principles 6, 3, 8 explicitly honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Placement floor proven: placement consumes only a `GatePass`; no path executes un-cleared output (any placement) — `@ever-zero/core` + `@ever-zero/runtime` tests assert `decide` accepts only a `GatePass`
- [x] Ladder-never-downgrades verified (QuickJS-required ⇒ server fallback, never plain Worker) — `resolveBoundary` + `placement-decision.test.ts`
- [ ] QuickJS guest gets zero host capabilities (no host `fetch`); Worker has no DOM/cookies (browser-context test) — type-level shape asserted in core test; the headless-browser test awaits the `client-sandbox` plugin (T014/T015)
- [x] Default profiles deny client execution; opt-in is declarative `ever.yml` data (schema in `contracts/placement-policy.schema.json`)
- [ ] Determinism across placement proven (same `(intent, data-version, seed)` ⇒ same projection server/client) — owned by projection layer (004/012); placement carries `cleared` unchanged (`it.todo` in core test)
- [x] No iframe introduced as a human-projection isolation boundary (unrepresentable in `ClientBoundary`/`ExecutionProfileName`); browser-Babel/JSPM/Preact remain rejected (contract + FR-018)
- [~] Trusted-Types-unenforceable fallback settled in spec (default = server-fallback; FR-021, acceptance #8) — **seam shipped, default not yet flipped in code** (kit-html flag defaults to PROCEED; `@ever-zero/runtime` `decide()` lacks the guard). See research.md Known gaps + tasks T033.
- [ ] Four remaining `[NEEDS CLARIFICATION]` items routed to Governance before implementation
- [x] No vendor dependency leaks into `@ever-zero/core` placement contracts (backends stay in `packages/plugins/*`) — core/runtime carry no `@vercel/sandbox`/`quickjs-emscripten`/`ses`
- [ ] Additive seams shipped in code documented (FR-022..025, NFR-008): factory + `decidePlacement` name, `requiredProfile`/`requiredExecutionProfile`, optional `wasm` cap, conformance constants/guards, kit-html `PlacementOptions`, the kit-html third surface (D10)
- [ ] Backend plugins scaffolded: `@ever-zero/plugin-sandbox-vercel`, `@ever-zero/plugin-client-sandbox`, `@ever-zero/plugin-client-detect` (T004/T023/T024/T025)
