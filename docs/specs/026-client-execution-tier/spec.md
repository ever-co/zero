# Feature Specification: Governed client-side execution tier

**Feature Key**: `026-client-execution-tier` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §58 (policy gate also decides PLACEMENT — `clientExecution` + `allowedExecutionProfiles`), §58.2 (Execution placement & the client tier — the three policy-selected places), §9.4 (interactivity without iframes; the Web Worker → QuickJS-WASM/SES client boundary; Trusted Types as Chromium-enforced defense-in-depth, not the sandbox), §12.1 (rendering in the browser: the server-optional client tier; capability detection; progressive-enhancement fallback), §60 ("The client can be a tier" — projection and a small model run client-side under the same gate), §34 / Table 4 (the in-browser inference backend family — WebLLM/WebGPU/Prompt API), §4 & §58 (adopt the policy-gate + execution-profile/placement model, still reject browser-Babel + Preact + runtime-npm), Appendix F (threat model — generated-code escape: sandboxed Worker/WASM, no ambient authority), Appendix L.2/L.3 (placement choices: Vercel Sandbox for server runs; client tier needs no runtime-npm; JSPM deferred). Constitution: Principle 6 (Sandboxed Execution — No iFrames, Ever), Principle 3 (deterministic output recovered at projection), Principle 8 (everything swappable behind a typed interface). Builds on `016-policy-gate` (the gate this feature extends with a placement axis).

## Summary

Execution placement is a **policy choice over one IR**, never a fork. The Agent emits a single artifact — a json-render IR plan or, on the rare Tier-3 path, TS/TSX source — and a single policy gate (the one `016-policy-gate` proves clears it. This feature adds the **placement decision** that runs *after* the gate clears: it chooses *where* the cleared output executes among three policy-selected places, on a most-trusted-boundary-first ladder. (1) **Server / edge** is the unchanged default — run on the trusted server (Nitro / Oxc), ship inert HTML + serialized state + Solid signal islands; generated code never reaches the client as script. (2) **Server *sandbox*** — a Vercel Sandbox Firecracker microVM — runs heavy or untrusted code server-side, ephemeral and egress-firewalled, for build steps, data transforms, and the eval harness. (3) A **governed client tier**, opt-in per route/output-mode and activated only when a client runtime is *detected*, runs cleared output in a capability-stripped Web Worker, escalating to a QuickJS-in-WASM interpreter (zero injected host capabilities) or an SES Compartment for untrusted generated code, with CSP nonces + Trusted Types + Shadow DOM as portable defense-in-depth on top. The selection is carried by the security profile: a `clientExecution` setting (`deny | allow-worker | allow-worker-quickjs`) and an `allowedExecutionProfiles` allowlist. Default profiles **deny** client execution; nothing runs client-side unless the gate explicitly allows it, and any client output the gate has not cleared **falls back to server rendering**. The no-iframe rule (§9.4) and the browser-Babel / Preact / runtime-npm (JSPM) rejections are unchanged.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site operator who serves capable devices and agents, I want the framework to be able to move execution of already-cleared generated output to the *cheapest safe place* — defaulting to my trusted server, escalating to a Firecracker microVM for heavy server-side runs, and (only where I opt a route in and a client runtime is actually present) onto the visitor's own device behind a capability-stripped Worker/WASM boundary — so that I get zero-origin-latency client rendering and offline capability where it is safe, while every byte of output still passes the same policy gate, server-side stays the default, and nothing ever runs client-side that the gate has not explicitly permitted.

### Acceptance Scenarios

1. **Given** cleared output and a default security profile (no opt-in), **When** the placement decision runs, **Then** the output is placed on the **server/edge** tier and shipped as inert HTML + signal islands — generated code never reaches the client as script — because default profiles set `clientExecution: deny`.

2. **Given** output that must actually *execute* server-side (a build step, a data transform, or an eval-harness run), **When** the placement decision selects the server-sandbox tier, **Then** the code runs in an ephemeral Vercel Sandbox Firecracker microVM with the egress firewall locked to the profile's allowlisted hosts and a hard timeout, and the microVM is torn down after the run.

3. **Given** a route/output-mode the operator has opted into the client tier with `clientExecution: allow-worker` **and** a request where capability detection reports a client runtime is available (Worker support, and for the model path WebGPU/WebLLM or the browser Prompt API), **When** the placement decision runs, **Then** the cleared output is marked **client-eligible** and placed on the client tier inside a Web Worker (separate global, no DOM, no cookies, CSP-locked `connect-src`, postMessage allow-list).

4. **Given** the same opted-in route but a request where capability detection reports **no** client runtime is available, **When** the placement decision runs, **Then** the request **falls back to server rendering** (edge) and no client execution is attempted.

5. **Given** an opted-in route whose profile sets `clientExecution: allow-worker-quickjs` and untrusted Tier-3 generated JS, **When** the output is placed on the client tier, **Then** it runs inside a **QuickJS-in-WASM** interpreter hosted *within* the Worker, and the guest is injected **zero** host capabilities (in particular no host `fetch`, so host cookies cannot leak).

6. **Given** a profile whose `clientExecution` is `deny` (the default), **When** any output is evaluated for the client tier, **Then** client execution MUST NOT occur for that output and it MUST be served by server rendering instead — client execution is never the fallback-of-record for anything the gate has not cleared.

7. **Given** an output whose required execution profile is not present in the active profile's `allowedExecutionProfiles` allowlist, **When** the placement decision runs, **Then** the client tier MUST be refused for that output and it falls back to server rendering.

8. **Given** a client-eligible request on a browser that does **not** enforce `require-trusted-types-for 'script'` (Firefox / Safari / WebKit today), **When** the placement decision evaluates the hardening guarantees, **Then** the decision MUST treat Trusted Types as defense-in-depth only and rely on the Worker/WASM/SES boundary as the real sandbox, and — by the settled default of the Trusted-Types-unenforceable policy — it MUST **refuse client execution and fall back to server rendering** for that request, recording the refusal as an observable `PlacementEvent` (FR-021); the visitor still receives a usable server-rendered page.

9. **Given** any tier (server, server-sandbox, or client) and any placement, **When** output is about to execute, **Then** it MUST already have passed the policy gate — plan or code, server or client, nothing executes until policy clears — and placement MUST NOT open any path around the gate.

10. **Given** the client tier is selected for a request, **When** an isolation boundary is established, **Then** an **iframe MUST NOT** be used as that boundary under any circumstance (the no-iframe rule of §9.4 is unchanged).

11. **Given** an in-browser model is available (WebLLM / WebGPU / Prompt API) and the route opts into the client model path, **When** Tier-2 template-fill over a shipped data slice runs client-side, **Then** it rides this same governed client tier under the same policy gate and the same Worker/WASM boundary, while heavy Tier-3 synthesis stays on the server.

12. **Given** the placement decision rejects or downgrades client execution for any reason (deny profile, profile not allowlisted, no runtime detected, Trusted-Types-unenforceable policy), **When** the downgrade occurs, **Then** the visitor MUST still receive a usable server-rendered page and the downgrade MUST be recorded as an observable placement event for review.

13. **Given** the same `(intent, data-version, seed)`, **When** the same output is projected on the server tier and on the client tier, **Then** the projected result MUST be the same deterministic output (placement changes *where* projection runs, not *what* it produces) — determinism is recovered at the projection layer regardless of placement.

### Edge Cases

- A route is opted into `allow-worker-quickjs` but the device cannot instantiate the QuickJS WASM module (memory pressure, blocked WASM) — the decision MUST fall back (to a plain Worker if the profile also permits it, else to server rendering); it MUST NOT silently execute untrusted code on a weaker boundary than the profile requires.
- Capability detection reports a runtime as available but it disappears mid-session (GPU lost, Worker terminated) — subsequent renders MUST re-detect and fall back to the edge rather than assume continued eligibility.
- The Vercel Sandbox run exceeds its hard timeout or hits the egress firewall — the run MUST be terminated and reported as a failed placement, never partially trusted. [NEEDS CLARIFICATION: whether the server-sandbox backend is a single fixed dependency on Vercel Sandbox or a swappable `SandboxProvider` seam — see Clarifications.]
- An output requests a *higher* trust boundary than the device can provide (e.g. QuickJS-WASM required but only a plain Worker is available) — the placement ladder only ever moves to a **more** trusted boundary or to the server; it MUST NOT downgrade isolation to keep execution on the client.
- Banned constructs (browser-Babel transpile, Preact hydration, runtime-npm via JSPM) appear in output destined for the client tier — these remain rejected; the client tier accepts only already-compiled/declarative output, never an in-browser transpile or runtime-npm path.
- A profile is `trusted` and an operator over-trusts — the floor that even `trusted` must never drop below (no iframe, gate-before-execution, no client execution of un-cleared output) MUST still hold; `trusted` relaxes checks, it does not remove the placement floor.

## Requirements

### Functional Requirements

- **FR-001** The framework MUST treat execution placement as a decision made over the **same** IR/artifact the policy gate cleared, never as a separate authoring path or fork (the Agent emits one artifact; placement chooses where it runs). (§58.2, §9.4.)

- **FR-002** Placement MUST run **after** the policy gate clears and MUST NOT provide any path that executes output the gate has not passed — plan or code, server or client, nothing executes until policy clears. (§58, §58.2.)

- **FR-003** The framework MUST support exactly three policy-selected execution places: **server/edge** (default), a **server sandbox** (Vercel Sandbox Firecracker microVM, for heavy/untrusted server-side runs), and a **governed client tier**. (§58.2.)

- **FR-004** Server/edge MUST remain the **default** placement: run the Agent's output on the trusted server (Nitro / Oxc) and ship inert HTML + serialized state + Solid signal islands; generated code MUST NOT reach the client as script on the default path. (§9.4, §58.2.)

- **FR-005** The server-sandbox placement MUST run code in an **ephemeral Firecracker microVM** (Vercel Sandbox) with an **egress firewall** locked to the active profile's allowlisted hosts and a **hard timeout**, after which the microVM is torn down. It is the recommended host for build steps, data transforms, and the eval harness. (§58.2, Appendix F.)

- **FR-006** The client tier MUST be **opt-in per route / output-mode** and MUST activate **only when a client runtime is detected** for the request; absent the opt-in or absent a detected runtime, the request MUST be served server-side. (§12.1, §58.2.)

- **FR-007** Capability detection MUST mark a request **client-eligible** based on observed runtime capabilities — Web Worker support for execution, and (for the client model path) WebGPU / WebLLM availability or the browser's built-in Prompt API — and the placement decision MUST consult this signal. (§12.1, §34 Table 4, §60.)

- **FR-008** When the client tier is selected, execution MUST run inside a **Web Worker** that is a separate global with **no DOM and no cookies**, a CSP-locked `connect-src`, and a restricted `postMessage` allow-list — never an iframe. (§9.4, Constitution P6.)

- **FR-009** For untrusted generated code on the client tier, execution MUST escalate to a **QuickJS-in-WASM** interpreter hosted inside the Worker, and the guest MUST be injected **zero** host capabilities (in particular no host `fetch`, so host cookies/network cannot leak); an **SES Compartment / `lockdown()`** MUST be available as the in-realm OCap option where a WASM hop is too heavy and `ShadowRealm` is unavailable. (§9.4, research brief.)

- **FR-010** The active security profile MUST carry a **`clientExecution`** setting with values **`deny | allow-worker | allow-worker-quickjs`**, and **default profiles MUST set `deny`** (nothing runs client-side unless the gate explicitly allows it). (§58, §58.2.)

- **FR-011** The active security profile MUST carry an **`allowedExecutionProfiles`** allowlist; if an output's required execution profile is not in the allowlist, the client tier MUST be refused for that output. (§58, §4.)

- **FR-012** Any client output the gate has **not** cleared, or that the profile does not permit on the client, MUST **fall back to server rendering**; client execution MUST NEVER be the fallback-of-record for anything the gate has not cleared. (§58, §58.2.)

- **FR-013** CSP nonces + `require-trusted-types-for 'script'` + Shadow DOM MUST be applied to client-tier responses as **portable defense-in-depth**, and MUST be treated as **Chromium-enforced only** (Firefox / Safari / WebKit "in progress") — NOT as the sandbox; the real client boundary is the Worker/WASM/SES tier. When Trusted Types cannot be enforced, the framework MUST apply the server-fallback default of **FR-021**. (§9.4.)

- **FR-014** The client model path (in-browser projection and a small model — Tier-2 template-fill over a shipped data slice, via WebLLM / WebGPU / the Prompt API) MUST ride the **same** governed client tier — the same gate and the same Worker/WASM boundary — while heavy Tier-3 synthesis stays on the server. (§12.1, §60.)

- **FR-015** The placement ladder MUST only ever move to a **more trusted boundary** (or to the server); it MUST NOT downgrade isolation to keep execution on the client (e.g. it MUST NOT run QuickJS-WASM-required output on a plain Worker, nor untrusted output with host capabilities injected). (§58.2, Appendix F.)

- **FR-016** The framework MUST record every placement decision that **downgrades or refuses** client execution (deny profile, profile not allowlisted, no runtime detected, capability instantiation failure, Trusted-Types-unenforceable policy) as an **observable event**, and the visitor MUST still receive a usable server-rendered page. (§12.1 progressive-enhancement, §58.2.)

- **FR-017** Placement MUST NOT introduce any **iframe** as an isolation boundary for the human projection under any circumstance; the no-iframe rule of §9.4 is unchanged. (The agent-targeted MCP-Apps `ui://` projection's host-supplied iframe is a different surface and out of scope here.) (§9.4, Constitution P6.)

- **FR-018** The client tier MUST accept only **already-compiled or declarative** output (the cleared json-render IR plan, or output Oxc already compiled server-side); it MUST NOT perform an **in-browser transpile** (browser-Babel) or **runtime-npm** (JSPM) resolution, and MUST NOT hydrate Preact — those remain rejected. (§4, Appendix L.2.)

- **FR-019** For a fixed `(intent, data-version, seed)`, the projected output MUST be the **same** whether projection ran on the server tier or the client tier — placement changes where projection runs, not what it produces; determinism MUST be recovered at the projection layer regardless of placement. (Constitution P3, §60.)

- **FR-020** The opt-in surface MUST be **declarative** (a route/output-mode in `ever.yml` selecting placement + profile + `clientExecution`), Agent-editable, and non-executable; placement MUST NOT be wired in code. (Constitution P1; §12.1 "the route/output-mode opts in".) [NEEDS CLARIFICATION: exact `ever.yml` key shape — see Clarifications.]

- **FR-021** (**Trusted-Types-unenforceable fallback — SHIPPED DEFAULT = server-fallback.**) When the active browser **cannot enforce** `require-trusted-types-for 'script'` (today: Firefox, Safari, and other WebKit-based engines), the placement decision MUST **refuse client execution for that request and fall back to server rendering**, and MUST record the refusal as a `PlacementEvent` with a Trusted-Types-unenforceable reason (FR-016). This is the **default** behavior: client execution proceeds on a Trusted-Types-unenforceable browser **only** if an operator explicitly relaxes the policy for an opted-in route, and even then the Worker → QuickJS-WASM/SES boundary and the gate-before-execution floor (NFR-001/002) still hold. **Rationale:** Trusted Types is *defense-in-depth, not the sandbox* (FR-013) — the real client boundary is the Worker → QuickJS-WASM/SES tier, and server rendering is the standing guarantee whenever even one layer of the client-side governance stack cannot be enforced. Refusing client execution on browsers where a hardening layer is silently inert keeps the framework's posture conservative-by-default and consistent with "client is never the fallback-of-record" (NFR-004): the safe direction is always *toward* the trusted server, never *onto* an under-governed client. (§9.4; FR-013; settles former Clarification.)

  > **Implementation status (spec↔code) — SHIPPED as the default:** server-fallback is the LIVE default, not just the target. `@ever-zero/runtime`'s `decide()` (`placement/decide.ts`) evaluates `caps.trustedTypesEnforced`: when Trusted Types cannot be enforced it reads the per-request `optIn.onUnenforceableTrustedTypes ?? DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES` and, on the default `'server-fallback'`, calls `fallbackToServer(..., 'trusted-types-unenforceable', ...)` (emitting the `PlacementEvent`); only an explicit per-route `'proceed'` opt-in keeps execution on the boundary. `@ever-zero/kit-html`'s `policy/placement.ts` pins the same default (`DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES = "server-fallback"`, with `route.placement ?? global policy.placement ?? "server-fallback"`). `PlacementReason` carries `'trusted-types-unenforceable'` everywhere (`@ever-zero/core`, `@ever-zero/runtime`, `@ever-zero/kit-html`). Asserted by `packages/runtime/test/placement-decision.test.ts` and `packages/plugins/kit-html/src/__tests__/kit-html.test.ts`. The former T033 gap is CLOSED.

- **FR-022** The placement decision seam MUST be exposed as a **typed, swappable factory** alongside the bare decision function: the framework provides both a direct `decide(cleared, profile, caps, req, deps?)` call and a `createPlacementDecider(deps|options)` that binds the client-runtime detector seam and the `PlacementEvent` sink, returning a `PlacementDecider`. (The decision function is exported from `@ever-zero/runtime` under the name `decidePlacement` and from `@ever-zero/kit-html`'s placement module via `createPlacementDecider`.) (Constitution P8; NFR-005; FR-001.)

- **FR-023** The cleared output's **required execution profile** (mapped to `allowedExecutionProfiles`, FR-011) MUST be carried on a typed field the decision reads. The shipped surfaces realize this two ways behind the same seam: `@ever-zero/runtime` brands it on the `GatePass` as `requiredProfile` (set by `asGatePass(cleared, requiredProfile)`), while `@ever-zero/kit-html` carries it as an optional `requiredExecutionProfile` on the `PlacementRequest` (defaulting to `'standard'`). Both default an absent value to `'standard'` and refuse the client tier when the resolved profile is not allowlisted (FR-011). (§58, FR-011.)

- **FR-024** Capability detection MAY additionally carry an explicit **WASM-instantiation** signal for the QuickJS path: `@ever-zero/kit-html`'s `ClientRuntimeCapabilities` exposes an optional `wasm?: boolean` so a route requiring `allow-worker-quickjs` on a device that explicitly reports `wasm: false` (memory pressure / blocked WASM) falls back per the ladder (FR-015) rather than assuming availability; when omitted, WASM is assumed available and the client-sandbox plugin's instantiation is the authoritative run-time check. (§9.4; FR-015 edge case "device cannot instantiate the QuickJS WASM module".)

- **FR-025** The framework MUST export **conformance constants and guards** over the placement enums so callers and tests do not re-derive them ad hoc: the exhaustive `EXECUTION_PLACEMENTS`, `CLIENT_BOUNDARIES`, and `EXECUTION_PROFILE_NAMES` (the last intentionally omitting any iframe profile, FR-017), the `PLACEMENT_FLOOR` canonical object, and the helpers `isClientPlacement` / `isWellFormedPlacement` (a boundary is present iff placement is `'client'`, FR-008) plus `supportsClientExecution` / `supportsClientModel` (the execution-path vs client-model-path capability predicates, FR-007/014). (FR-007, FR-008, FR-014, FR-017.)

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 6 — sandboxed execution, no iframes):** Every placement MUST hold the no-iframe invariant and the gate-before-execution invariant. The client boundary is Worker → QuickJS-WASM/SES with no ambient authority; CSP/Trusted-Types/Shadow-DOM are defense-in-depth on top. iframes MUST NOT be used for human-projection isolation, ever. (§9.4, Appendix F.)

- **NFR-002 (gate-before-execution, tier- and placement-independent):** The policy gate is the precondition for execution regardless of tier **or placement**. This feature adds *where* to a gate that already decided *whether*; it MUST NOT weaken the gate. (§58, builds on `016-policy-gate` FR-002.)

- **NFR-003 (Constitution Principle 3 — deterministic output):** Moving projection to the client MUST NOT make output probabilistic. The projection layer recovers determinism; a golden snapshot pinned on the server MUST reproduce on the client for the same `(intent, data-version, seed)`. (FR-019.)

- **NFR-004 (server default, client never the fallback-of-record):** Server-side is the default and is always available; the client is an option, never the fallback for anything the gate has not cleared. Disallowed or undetectable client execution degrades **to the server**, not the reverse. (§58.2.)

- **NFR-005 (Constitution Principle 8 — swappable behind a typed interface):** Placement is exercised through typed seams. The client-runtime detector, the client sandbox host (Worker/QuickJS/SES), and the server sandbox host MUST sit behind typed interfaces consistent with the kernel's provider model, so a backend (e.g. the server-sandbox host) is swappable without touching the placement logic. (Constitution P8; §34 adapter pattern.) [NEEDS CLARIFICATION: whether the server-sandbox host is a fixed Vercel-Sandbox dependency or a `SandboxProvider` seam — Open Question, brief.]

- **NFR-006 (least first-load cost):** Shipping a QuickJS WASM runtime (and optionally a client model) adds first-load bytes; the client tier MUST be opt-in precisely so that cost is only paid where the operator chose it, and the lighter SES boundary SHOULD be considered as the default untrusted-client boundary with QuickJS-WASM reserved for the stricter profile. (§12.1 trade-offs; brief Open Questions.) [NEEDS CLARIFICATION: default untrusted-client boundary — QuickJS-WASM vs SES `lockdown()`.]

- **NFR-007 (private/offline benefit only where safe):** Where the client tier is permitted and a runtime is present, data and prompts MAY stay on the device (private, offline-capable, zero origin latency); this benefit MUST never be obtained by relaxing the gate or the boundary. (§12.1.)

- **NFR-008 (one placement contract, multiple conforming surfaces):** The placement seam SHOULD be expressible identically across the layers that need it. As shipped, the contract is realized on **three** conforming surfaces, all vendor-free and all gate-cleared-only: (a) `@ever-zero/core` `src/policy/{placement,profile,runtime-capabilities,sandbox}.ts` — the authoritative typed seam re-exported from `@ever-zero/core/policy`; (b) `@ever-zero/runtime` `src/placement/*` — the decision logic (`decide`/`decidePlacement`, `ladder`, `detect`, `fallback`) which currently **mirrors** the core contract structurally in `contracts.ts` behind a `TODO(M0)` to collapse onto `@ever-zero/core/policy` once published; and (c) `@ever-zero/kit-html` `src/policy/placement.ts` — the kit's policy-gate placement hook with its own local copy of the types (importing `GatePass`/`SafetyProfile`/`Host` from the kit's `./types`). These MUST stay structurally equivalent; the divergence (runtime brands `requiredProfile` on `GatePass`; kit-html carries `requiredExecutionProfile` on the request and adds `PlacementOptions`/`wasm`) is documented in FR-023/FR-024 and tracked for consolidation. (Constitution P8; CON-001; NFR-005.)

- **CON-001 (extends, does not replace, `016-policy-gate`):** This feature extends the existing `PolicyGate`/`SafetyProfile` (feature `016`) with a placement axis (`clientExecution`, `allowedExecutionProfiles`, the placement decision and the client/server sandbox seams). It MUST NOT fork the gate; the profile gains placement fields and the gate result gains a placement, but the banned-pattern/allowlist/budget/SRI machinery is reused as-is. (§58, `016-policy-gate`.)

- **CON-002 (no in-browser transpile / runtime-npm):** The *browser materializer* (browser-Babel + JSPM runtime-npm + Preact) stays shelved. What is adopted is the **policy engine** and the **execution-profile/placement model**, not browser transpilation. (§4, Appendix L.2.)

### Key Entities

- **PlacementDecision** — the post-gate choice of *where* cleared output runs: one of `server-edge`, `server-sandbox`, or `client`, plus the concrete client boundary chosen (`worker` | `worker-quickjs` | `worker-ses`) and the reason for any downgrade. Produced only from already-passed gate output.

- **ExecutionPlacement** — the enumerated placement tiers themselves (`server-edge`, `server-sandbox`, `client`), ordered most-trusted-boundary-first as a ladder.

- **ClientExecutionPolicy** — the profile field `clientExecution: deny | allow-worker | allow-worker-quickjs`; default `deny`. Selects whether and how far the client tier may be used.

- **AllowedExecutionProfiles** — the profile's allowlist of permitted execution profiles (e.g. `standard | sandbox-worker | sandbox-shadowrealm | isolated-vm`); an output whose required profile is absent is refused the client tier.

- **ClientRuntimeCapabilities** — the detected per-request signal: Worker support, WebGPU/WebLLM availability, the browser Prompt API, and Trusted-Types enforcement — the input that marks a request client-eligible. `@ever-zero/kit-html` additionally carries an optional `wasm?` flag for the QuickJS-WASM path (FR-024).

- **ClientSandbox** — the client execution boundary: a capability-stripped Web Worker, optionally hosting a QuickJS-in-WASM interpreter (zero injected host capabilities) or an SES Compartment, under CSP nonces + Trusted Types + Shadow DOM.

- **ServerSandbox** — the ephemeral Firecracker microVM (Vercel Sandbox) for heavy/untrusted server-side runs: egress-firewalled to the profile allowlist, hard-timed-out, torn down after the run.

- **ClientModelTier** — the in-browser model path (§12.1): a shipped data slice + small model (WebLLM / WebGPU / Prompt API) doing Tier-2 template-fill, riding the governed client tier under the same gate and boundary.

- **PlacementEvent** — the observable record of a downgrade/refusal of client execution (deny, profile-not-allowlisted, no runtime, capability-instantiation failure, Trusted-Types-unenforceable), for review.

- **PlacementDecider** (seam) — the typed decision interface (`decide(cleared, profile, caps, req)`), constructed via a factory (`createPlacementDecider`) that binds the detector seam and the `PlacementEvent` sink. The bare function is exported as `decidePlacement` from `@ever-zero/runtime`. (FR-001, FR-022.)

- **PlacementRequest / PlacementOptIn** — the per-request context the decision is made under: `{ routeId, clientId, optIn, job? }`, where `optIn = { placement: ExecutionPlacement | 'auto', profile }` is read declaratively from `ever.yml` (FR-020). `@ever-zero/kit-html` additionally carries the optional `requiredExecutionProfile` here (FR-023). (FR-006, FR-020, FR-023.)

- **PlacementReason** — the enumerated reason a placement/boundary was chosen or downgraded: `default-server | heavy-server-run | client-eligible | denied-by-profile | profile-not-allowlisted | no-runtime-detected | capability-unavailable | trusted-types-unenforceable`. Drives `PlacementEvent.kind` (refusal vs downgrade). (FR-012, FR-016.)

- **PlacementFloor** — the four-flag floor (`noIframeEver`, `gateBeforeExecution`, `noClientExecOfUnclearedOutput`, `ladderNeverDowngradesIsolation`), all `true`, carried on every profile (identical across strict/balanced/trusted) as the canonical frozen `PLACEMENT_FLOOR`. `trusted` relaxes checks, never the floor. (NFR-001/002/004, FR-015/017.)

- **PlacementOptions** (kit-html) — the kit decider's wiring object: the `onEvent` `PlacementEvent` sink, an injectable `now()` clock for deterministic events, and the `OnUnenforceableTrustedTypes` policy (`"server-fallback" | "proceed"`) whose SHIPPED default is `"server-fallback"` (`DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES`, resolved as `route.placement ?? global policy.placement ?? "server-fallback"`) — the FR-021 default is live, not opt-in. (FR-016, FR-021.)

## Out of Scope

- The **policy gate itself** — banned-pattern analysis, module/network allowlists, budgets, SRI pinning, the `strict/balanced/trusted` profile machinery, the safe fallback, and the no-iframe hardening stack — is `016-policy-gate`. This feature only **adds the placement axis** to that gate; the gate's existing checks are reused, not redefined.
- The **request lifecycle and render tiers** (cache probe, the four tiers, the promotion loop) are `003-runtime-lifecycle`; this feature consumes "cleared output ready to place," it does not own tier selection.
- The **render IR / renderers** (json-render plan, Solid/React/Lit lowering) are `004-render-ir`; the client tier projects the *same* IR but does not define it.
- The **AgentProvider / in-browser model adapter** (the WebLLM/Prompt-API `AgentProvider` implementation) is `007-provider-ai-sdk` / §34; this feature only *detects and gates* the client model path, it does not implement the adapter.
- The **CLI/console opt-in flow** (`0 add`, console wiring) and the **full `ever.yml` schema** beyond the placement selection keys are `005-cli-verbs` / scaffold; referenced here as integration points only.
- The **secrets provider, eval harness internals, and traffic/observability sinks** that consume `PlacementEvent` — referenced as seams, specified elsewhere (`016`, `017-eval-harnesses`, `013-self-improvement`).
- The **HOW**: choice of QuickJS-WASM build, the SES distribution, the Vercel Sandbox SDK wiring, the Worker bootstrap, and capability-detection internals — deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§58, §58.2, §9.4, §12.1, §60, §34, §4, Appendix F/L) or a constitution principle — no invented behavior.
- [ ] The three policy-selected places (server/edge default, server-sandbox Firecracker microVM, governed client tier) are each represented with their correct trust ordering (ladder, most-trusted-boundary-first).
- [ ] `clientExecution` (`deny | allow-worker | allow-worker-quickjs`, default `deny`) and `allowedExecutionProfiles` are both required, and default profiles deny client execution.
- [ ] Placement runs strictly **after** the gate clears and opens **no** path around it; "nothing executes until policy clears" holds regardless of tier **and** placement.
- [ ] The client boundary is Worker → QuickJS-WASM (zero host capabilities) / SES, with Trusted Types/CSP/Shadow-DOM as Chromium-enforced defense-in-depth only — **never** the sole sandbox, **never** an iframe.
- [ ] Capability detection gates the client tier; absent a detected runtime or the opt-in, the request falls back to **server** rendering (client is never the fallback-of-record).
- [ ] browser-Babel, runtime-npm (JSPM), and Preact remain rejected; the client tier accepts only already-compiled/declarative output.
- [ ] Determinism is preserved across placement (same `(intent, data-version, seed)` ⇒ same projection on server or client).
- [ ] This feature **extends** `016-policy-gate` (profile + gate result gain placement) and does not fork or weaken the gate.
- [ ] No HOW (QuickJS build, SES distro, Sandbox SDK, Worker bootstrap) appears in requirements; all implementation is deferred to the plan.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.
- [ ] The additive seams shipped in code (factory + `decidePlacement` name, `requiredProfile`/`requiredExecutionProfile`, optional `wasm` cap, conformance constants/guards, kit-html `PlacementOptions`) are documented (FR-022..FR-025, NFR-008) and trace to the actual exports in `@ever-zero/core`/`@ever-zero/runtime`/`@ever-zero/kit-html`.
- [x] FR-021 server-fallback is the SHIPPED default: `@ever-zero/runtime` `decide()` evaluates `caps.trustedTypesEnforced` and defaults to `server-fallback` (`DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES`), and `@ever-zero/kit-html`'s `policy/placement.ts` pins the same default. Verified by `placement-decision.test.ts` + `kit-html.test.ts`. (Former T033 gap resolved.)

## Clarifications

### Resolved

- **Trusted-Types-unenforceable fallback contract — RESOLVED + SHIPPED as the default.** On browsers where `require-trusted-types-for 'script'` cannot be enforced (Firefox / Safari / WebKit), the framework **refuses client execution and falls back to server rendering** by default, recording a `PlacementEvent`. Trusted Types is defense-in-depth, not the sandbox; the real client boundary is the Worker → QuickJS-WASM/SES tier, and server-fallback is the standing guarantee when even that governance layer cannot be enforced. An operator MAY explicitly relax this per opted-in route, but the Worker/WASM/SES boundary and gate-before-execution floor still hold. See **FR-021** and acceptance scenario #8. (FR-013, NFR-004.)

  **Shipped status:** the reason code, the server-fallback branch, and the `PlacementEvent` are all implemented, AND server-fallback is now the LIVE default. `@ever-zero/runtime` `decide()` (`placement/decide.ts`) evaluates `caps.trustedTypesEnforced` and defaults to `'server-fallback'` via `DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES` (only an explicit per-route `'proceed'` opt-in keeps execution on the boundary); `@ever-zero/kit-html`'s `policy/placement.ts` pins the same `"server-fallback"` default. Verified by `packages/runtime/test/placement-decision.test.ts` and `packages/plugins/kit-html/src/__tests__/kit-html.test.ts`. The former T033 gap (default flip + runtime guard) is CLOSED.

### Open

- [NEEDS CLARIFICATION: **Server-sandbox provider abstraction.** Is Vercel Sandbox the single fixed server-side sandbox backend, or a swappable `SandboxProvider` seam (E2B, self-hosted Firecracker, `isolated-vm`) the way the doc abstracts AgentProviders? Vercel Sandbox couples to the hosting story but is a hard dependency for self-hosters. (NFR-005, edge case "Vercel Sandbox run exceeds timeout".)]
- [NEEDS CLARIFICATION: **Default security profile for a client-eligible route.** `balanced` or `strict` (the tighter choice for user-facing production)? The doc should pin one default. (Relates to `016` profile defaults.)]
- [NEEDS CLARIFICATION: **Default untrusted-client boundary.** QuickJS-WASM as the default untrusted-client boundary (heavier first-load), or SES `lockdown()` as the lighter default with QuickJS-WASM reserved for the `strict` profile? (NFR-006, FR-009.)]
- [NEEDS CLARIFICATION: **`ever.yml` opt-in shape.** The exact declarative key for opting a route/output-mode into the client tier (e.g. `execution: { placement: client, profile: strict, clientExecution: allow-worker-quickjs }`) must match existing `ever.yml` conventions (scaffold), which this spec did not fix. (FR-020.)]
