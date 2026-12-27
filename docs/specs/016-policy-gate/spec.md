# Feature Specification: Policy gate for generated code; no-iframe interactivity

**Feature Key**: `016-policy-gate` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §58 (policy gate before compile; **the gate also decides placement** — server/edge default, Vercel Sandbox microVM, governed client tier — and carries the `clientExecution` + `allowedExecutionProfiles` profile fields), §58.2 (Execution placement & the client tier), §9 (sandboxed execution; "Validate, then repair, then fall back"), §9.3 (Tier-3 code path; the `model emits TS/JSX → Oxc transpile → validate → sandbox → cache` pipeline and **the self-healing compile loop** — "↺ on failure: re-prompt with the exact error (bounded retry, N≈3)"), §9.4 (interactivity without iframes; placement is a policy choice, not a fork), §76.5 (budgets & denial-of-wallet), §4 & Appendix L, Constitution Principle 6 (Sandboxed Execution — No iFrames, Ever). **Sibling v2 specs (cross-referenced):** `026-client-execution-tier` (owns the placement-decision logic + the three sandbox seams; extends this gate's profile + result with the placement axis), `029-self-healing-codegen` (owns the heal-loop controller that hooks into this gate's validate-failure signal).

## Summary

When the Agent produces actual code (the rare Tier-3 path) rather than a constrained UI plan, that code MUST pass through a policy gate **before** anything is compiled or executed. The gate enforces a chosen safety profile (strict / balanced / trusted), runs static banned-pattern analysis, checks module and network-host allowlists, and applies budgets — then pins every dependency by subresource-integrity hash into a reviewable manifest. **The same gate also decides execution placement** (v2): once the profile clears, the gate selects *where* the cleared output runs among three policy-selected places — server/edge (the default), a Vercel Sandbox Firecracker microVM for heavy/untrusted server-side runs, or a governed client tier (Web Worker → QuickJS-WASM/SES) — driven by two profile fields the gate carries, `clientExecution` (`deny | allow-worker | allow-worker-quickjs`, default `deny`) and an `allowedExecutionProfiles` allowlist; the detailed placement-decision logic and the three sandbox seams are specified in `026-client-execution-tier`, which extends this gate's profile and result with that placement axis. Interactivity is delivered **without iframes**: generated output runs server/edge-side and ships as inert HTML hydrated by signal-driven islands, hardened by strict CSP, Trusted Types, and Shadow-DOM encapsulation; the only path for genuinely dynamic client logic is a capability-stripped Web Worker, with a QuickJS-in-WASM interpreter inside that Worker for the highest-assurance case. The gate is also **the home of the self-healing compile-loop hook** (v2): when the Tier-3 pipeline's validate/transpile/sandbox-load step fails, the gate's reject is the failure signal the heal loop reacts to — re-prompting the model with the exact error, retrying within a bounded budget (N≈3), and falling back to a safe constrained-DSL / Tier-2 template on exhaustion; the gate exposes the hook and the precise reject-reason detail, while the loop controller itself is owned by `029-self-healing-codegen`. The rule is absolute and tier- **and placement**-independent: plan or code, server or client, nothing executes until the policy gate clears.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site operator who lets the Agent generate genuinely novel interactive components, I need the framework to guarantee that no model-written code is ever compiled, served, or run in a browser until it has been proven safe — so that I can offer dynamic, generated experiences without exposing my site, my users, or my budget to model-authored code that does dangerous things, reaches unapproved hosts, pulls unpinned dependencies, or runs unbounded.

### Acceptance Scenarios

1. **Given** the Agent emits Tier-3 code on a request, **When** the request pipeline reaches the compile step, **Then** the policy gate MUST run first and the code MUST NOT be compiled or executed until the gate returns a pass.

2. **Given** generated code contains a banned construct (`eval`, `new Function`, raw `fetch`, or access to cookies / storage / `process`), **When** the gate runs static analysis, **Then** the gate MUST reject the code and the request MUST be served by a safe fallback rather than the rejected output.

3. **Given** generated code imports a module that is not on the active profile's module allowlist, **When** the gate evaluates imports, **Then** the gate MUST reject the code.

4. **Given** generated code attempts a network connection to a host not on the network allowlist, **When** the gate evaluates network access, **Then** the gate MUST reject the code (or the runtime MUST block the connection at execution time).

5. **Given** generated code exceeds a budget (maximum imports, execution time, or node count), **When** the gate evaluates budgets, **Then** the gate MUST reject the code.

6. **Given** generated code depends on third-party packages, **When** the gate processes dependencies, **Then** it MUST auto-resolve the latest acceptable versions, freeze them, and pin each by subresource-integrity hash into a reviewable manifest; a dependency whose fetched content does not match its pinned hash MUST be rejected.

7. **Given** a request is configured under the `strict` profile, **When** the gate evaluates the same code that would pass under `trusted`, **Then** `strict` MUST apply tighter banned-pattern, allowlist, and budget rules than `balanced`, which MUST be tighter than `trusted`.

8. **Given** any response (plan-based or code-based, any tier), **When** it is delivered to a browser, **Then** it MUST ship as inert HTML hydrated by signal-driven islands and MUST NOT deliver generated code to the client as script on the default path.

9. **Given** a response is served to a browser, **When** it loads, **Then** it MUST be served under a strict Content-Security-Policy that requires Trusted Types for script, and the generated output's markup and styles MUST be encapsulated via Shadow DOM.

10. **Given** a generated experience genuinely needs dynamic client-side logic, **When** that logic runs, **Then** it MUST run inside a Web Worker with no DOM access, no cookie access, a restricted network-connect allowlist, and a restricted message channel — and MUST NOT run in an iframe.

11. **Given** the framework must isolate any generated artifact, **When** an isolation boundary is chosen, **Then** an iframe MUST NOT be used as that boundary under any circumstance.

12. **Given** the gate rejects generated code, **When** the rejection occurs, **Then** the visitor MUST still receive a usable page (a safe fallback / cheap-tier response) and the rejection MUST be recorded as an observable event for review.

13. **Given** the gate has cleared an output and the active profile, **When** the gate produces its decision, **Then** that decision MUST carry an execution **placement** — one of `server-edge` (default), `server-sandbox`, or `client` — chosen *after* the safety checks pass and over the *same* cleared artifact, so that placement is a policy choice, not a separate authoring path or fork. (The placement-decision logic itself is `026-client-execution-tier`; this feature owns the placement *being part of the gate's contract* and the profile fields that drive it.)

14. **Given** a profile whose `clientExecution` is `deny` (the default for all built-in profiles), **When** the gate decides placement for any output, **Then** the placement MUST NOT be `client` and the output MUST be served server-side — nothing runs client-side unless the profile explicitly carries `allow-worker` or `allow-worker-quickjs` and the output's required execution profile is in `allowedExecutionProfiles`.

15. **Given** an output whose required execution profile is not present in the active profile's `allowedExecutionProfiles` allowlist, **When** the gate decides placement, **Then** the client tier MUST be refused for that output and it MUST fall back to server rendering — the client is never the fallback-of-record for anything the gate has not cleared for the client.

16. **Given** a Tier-3 generation whose code fails the gate's validate/transpile/sandbox-load checks, **When** the gate rejects, **Then** the gate MUST expose that rejection to the **self-healing compile loop** as a typed failure signal carrying the exact error detail (failure stage, message, location, offending source span, and for a policy reject the failing rule id), so the loop (`029-self-healing-codegen`) can re-prompt the model with that exact error rather than a generic failure.

17. **Given** the self-healing loop regenerates an artifact on a retry, **When** that regenerated artifact re-enters the pipeline, **Then** it MUST pass through the **same** gate (same banned-pattern/allowlist/budget/SRI checks, same profile) as the first attempt — a retry MUST NOT widen what the gate permits nor open a path around it; healing changes *which code* is produced, never *what is permitted*.

18. **Given** the self-healing loop exhausts its bounded retry budget (N≈3) or the per-request budget without a passing artifact, **When** the loop ends, **Then** the gate's safe-fallback path MUST serve the constrained-DSL / Tier-2 template (the cheap-tier response) — the same safe fallback used on a hard reject — so the visitor never sees broken code and the gate is never bypassed by an exhausted loop.

### Edge Cases

- Code that passes static analysis but only attempts a banned action at runtime — the network/host and capability restrictions MUST also be enforced at execution time, not only statically. [NEEDS CLARIFICATION: extent of runtime enforcement vs. static-only for hosts and capabilities is not fully specified in the design]
- The shipped static analyzer is a conservative **source-level (regex/token) scanner**, not yet an AST walk (research D2's oxc-parser walk is `TODO(M2)`). It is biased to **over-reject** (a banned token inside a string/comment may trip a rejection), which degrades to the safe fallback rather than admitting hostile code; the precise-AST upgrade reduces false positives without changing the check set or reject reasons. [Known gap: AST upgrade — see "Implementation status".]
- A pinned dependency is later re-resolved and its upstream content has changed — the SRI mismatch MUST cause rejection rather than silent acceptance of new content.
- The QuickJS-in-WASM interpreter is requested for a workload that the plain Worker would have run — the gate/profile MUST decide which Worker mode applies. [NEEDS CLARIFICATION: rule for when the QuickJS-WASM tier is required vs. the plain Worker]
- A browser lacks support for Trusted Types or Shadow DOM — behavior of the hardening stack in that environment. [NEEDS CLARIFICATION: minimum browser baseline and graceful-degradation policy]
- Repeated adversarial requests force repeated expensive Tier-3 synthesis (denial-of-wallet) — budgets MUST bound this and degrade to the cheap-tier default once a cap is hit.
- A profile is `trusted` for an operator who over-trusts — the floor of guarantees that even `trusted` MUST never drop below. [NEEDS CLARIFICATION: which protections are absolute regardless of profile, e.g. is the no-iframe rule and inert-HTML default invariant across all three profiles] The placement floor is part of this: even `trusted` MUST NOT allow client execution of un-cleared output, and `clientExecution` defaulting to `deny` is the safe default the floor protects.
- A profile allows client placement but no client runtime is detected for the request — the placement MUST fall back to server rendering (server/edge), never attempt client execution; the client is an option, never the fallback-of-record. (Detailed capability-detection behavior is `026-client-execution-tier`; the gate's contract only requires that an undetectable/disallowed client placement degrades *to the server*.)
- The self-healing loop fails to produce a usable error span (e.g. an internal validator/transpiler crash rather than a diagnostic) — the gate MUST still surface whatever reject detail exists so the loop can decide whether to re-prompt or short-circuit to fallback. [NEEDS CLARIFICATION: minimum reject detail the gate must guarantee for a re-promptable failure signal vs. a span-less reject — coordinated with `029-self-healing-codegen`.]
- A healed artifact (one the self-healing loop repaired) is cached and re-served — it MUST be gated at most once just like a first-pass artifact ("healed at most once"), and the cached, already-cleared artifact MUST NOT be re-gated on the hot path. (See NFR-003 re-gating clarification.)

## Requirements

### Functional Requirements

- **FR-001** The framework MUST run generated code through a policy gate **before** it is compiled or executed, on every Tier-3 (code) generation.
- **FR-002** The policy gate MUST be the precondition for execution regardless of tier: no plan or code MUST execute until the gate clears.
- **FR-003** The policy gate MUST support three selectable safety profiles — `strict`, `balanced`, and `trusted` — that progressively relax the gate's checks, with `strict` the most restrictive and `trusted` the least.
- **FR-004** The policy gate MUST perform static analysis that rejects banned patterns, including at minimum: `eval`, `new Function`, raw network `fetch`, and any access to cookies, storage, or `process`.
- **FR-005** The policy gate MUST enforce a module allowlist and reject code that imports any module not on the active profile's allowlist.
- **FR-006** The policy gate MUST enforce a network-host allowlist and reject (or block at execution) any network access to a host not on the active profile's allowlist.
- **FR-007** The policy gate MUST enforce budgets on generated code, including at minimum a maximum number of imports, a maximum execution time, and a maximum node count.
- **FR-008** The policy gate MUST pin all dependencies by subresource-integrity hash into a reviewable manifest, following an auto-resolve-latest-then-freeze model.
- **FR-009** The framework MUST reject any dependency whose fetched content does not match its pinned subresource-integrity hash.
- **FR-010** When the policy gate rejects generated code, the framework MUST serve a safe fallback response so the visitor still receives a usable page.
- **FR-011** Generated output MUST execute server/edge-side on the trusted server and ship to the browser as already-rendered, inert HTML plus serialized state; generated code MUST NOT reach the client as script on the default path.
- **FR-012** Browser interactivity MUST be delivered as declarative, signal-driven hydrated islands rather than arbitrary model-authored client code wherever the interaction can be expressed declaratively.
- **FR-013** Every response delivered to a browser MUST be served under a strict Content-Security-Policy that requires Trusted Types for script.
- **FR-014** Generated output's markup and styles MUST be encapsulated using Shadow DOM.
- **FR-015** The only sanctioned path for genuinely dynamic client-side logic MUST be a Web Worker that has no DOM access, no cookie access, a restricted network-connect allowlist, and a restricted message channel.
- **FR-016** For the highest-assurance case, the framework MUST support running the dynamic client logic inside a QuickJS-in-WASM interpreter hosted within that Web Worker.
- **FR-017** The framework MUST NOT use an iframe as an isolation boundary under any circumstance.
- **FR-018** The framework MUST treat all generated code as untrusted — owning the trust boundary itself — and MUST NOT grant generated code ambient authority or escape/capability access.
- **FR-019** A policy-gate rejection and a budget-cap breach MUST each be recorded as an observable event available for review.
- **FR-020** Per-client and per-route budget caps MUST bound spend on Tier-3 synthesis; when a cap is exceeded, the runtime MUST degrade to a cheap-tier (cached or template) default rather than continuing to synthesize.

#### Execution placement (v2 — the gate also decides WHERE; see `026-client-execution-tier`)

- **FR-021** The policy gate's decision MUST include an execution **placement** chosen over the *same* artifact the gate cleared: one of `server-edge` (default), `server-sandbox` (a Vercel Sandbox Firecracker microVM for heavy/untrusted server-side runs), or `client` (the governed client tier). Placement MUST be decided *after* the safety checks pass; it is a policy choice, not a separate authoring path or fork. (§58, §58.2, §9.4.) *(Shipped shape — see "Implementation status" below: placement is carried as a **separate `PlacementDecision` constructed only over a `GatePass`** (`{ placement, boundary?, reason, cleared: GatePass }`), not as a field on `GatePass` itself. The `GatePass` value is the proof-the-gate-ran token the placement decision consumes; the spec's "the decision MUST include a placement" is satisfied by the `PlacementDecision` referencing the cleared `GatePass`. The unbypassability guarantee is type-enforced: there is no `PlacementDecision` overload over a `GateReject` or raw output.)*
- **FR-022** The safety profile MUST carry two placement-driving fields: a **`clientExecution`** setting with values `deny | allow-worker | allow-worker-quickjs`, and an **`allowedExecutionProfiles`** allowlist. All built-in profiles (`strict`/`balanced`/`trusted`) MUST default `clientExecution` to `deny` — nothing runs client-side unless the profile explicitly allows it. (§58, §58.2.)
- **FR-023** Placement MUST NOT open any path that executes output the gate has not cleared: regardless of placement (server, server-sandbox, or client), "nothing executes until policy clears" holds. Any output the gate has not cleared for the client, or that the profile does not permit on the client, MUST fall back to server rendering — the client is never the fallback-of-record. (§58, §58.2.)
- **FR-024** The framework MUST record every placement decision that **downgrades or refuses** client execution (deny profile, profile not allowlisted, no client runtime detected) as an observable event, and the visitor MUST still receive a usable server-rendered page. (§58.2.) *(Note: this feature owns placement as part of the gate contract and the profile fields that drive it; the placement-decision logic, capability detection, the three concrete sandbox seams, and the determinism-across-placement guarantee are owned by `026-client-execution-tier`, which extends this gate.)*

#### Self-healing compile-loop hook (v2 — the gate is the heal loop's failure signal; see `029-self-healing-codegen`)

- **FR-025** When a Tier-3 generation fails the gate's validate/transpile/sandbox-load checks, the gate MUST expose that failure to the self-healing compile loop as a typed reject signal carrying the **exact** error detail: the failure stage (transpile / validate / sandbox-load), the diagnostic message, the location, the offending source span, and — for a policy-validation reject — the failing rule id. The detail MUST be specific enough for the model to repair against, not a generic "it failed." (§9.3, §58.) *(Shipped shape — see "Implementation status" below: the exact-error detail is carried by the heal loop's typed **`CompileError`** value (`{ stage, message, location?, span?, ruleId?, rejectReason?, raw? }`) rather than a `detail` field added to `GateReject`. The gate's own `GateReject` stays `{ ok:false, reason, ruleId? }`; the heal loop maps a validate-stage `GateReject` into a `CompileError` via `buildValidateError`/`validateError`, carrying the gate's `reason`→`rejectReason` and `ruleId` so the model repairs against the actual §58 constraint. The FR's intent — a typed, re-promptable, span/rule-bearing failure signal — is satisfied by `CompileError`; feature `029-self-healing-codegen` owns that type and the mapping.)*
- **FR-026** Every regenerated artifact the heal loop produces on a retry MUST re-enter and pass through the **same** policy gate (same banned-pattern/allowlist/budget/SRI machinery, same active profile) as the first attempt. A retry MUST NOT widen what the gate permits nor bypass the gate; the heal loop changes *which code* is produced, never *what is permitted*. (§9.3, §58, Principle 6.)
- **FR-027** When the heal loop exhausts its bounded retry budget (N≈3) or the per-request budget without a passing artifact, the gate's existing safe-fallback path MUST serve the constrained-DSL / Tier-2 template — the same cheap-tier safe fallback served on a hard reject — so broken code is never shipped and the gate is never bypassed by an exhausted loop. *(This feature owns the gate-side hook — the reject-with-detail signal, the requirement that retries re-pass the gate, and the fallback being the gate's safe fallback. The heal-loop controller, the re-prompt/escalation policy, and the retry-budget bound are owned by `029-self-healing-codegen`.)* (§9.3, §9 "Validate, then repair, then fall back".)

#### Additive hardening seams (shipped — documenting the as-built extension points; all additive, none weaken the §58 floor)

- **FR-028** The banned-pattern static analysis MUST detect common **bypass spellings** of the §58 minimum in addition to the bare form, and MUST do so without weakening any profile or changing any existing reject reason / rule id: at minimum the global-object-qualified and computed-member spellings of `eval` / `new Function` (`window["eval"]`, `globalThis['Function']`, `new self.Function`), additional raw-network egress surfaces beyond `fetch` (`new Request(...)`, `new XMLHttpRequest()`, `navigator.sendBeacon(...)`, and `ws(s)://` host literals checked against the network allowlist), the computed-member cookie spelling (`document["cookie"]`), the qualified/computed storage spellings (`window.localStorage`, `globalThis["sessionStorage"]`, `indexedDB`), and the qualified/computed `process` spellings (`globalThis.process`, `process["env"]`). These detections only ADD rejections (the gate rejects MORE hostile code, never less). *(Shipped: `packages/plugins/kit-html/src/policy/analyze.ts`.)*
- **FR-029** The gate MUST expose an **additive extension seam** for profile-driven, source-level banned matchers (`extraMatchers`) that run strictly AFTER the §58 minimum, so a deployment may ADD bespoke rejections without forking the scanner and without any path to removing or weakening the §58 minimum (the floor always wins first). Built-in profiles MAY carry named `extra` rules (e.g. `no-dynamic-import`, `no-worker-ctor`, `no-websocket`); `strict` carries the most, `trusted` the fewest, preserving banned monotonicity. *(Shipped: `analyze.ts` `extraMatchers` + `profiles.ts` `extra` rules.)*
- **FR-030** The subresource-integrity machinery MUST support a **configurable digest algorithm** among the W3C SRI set (`sha256` | `sha384` | `sha512`) with `sha384` the §58 default, and dependency verification MUST recompute using the **pinned digest's own algorithm** (so a `sha512` pin is verified with `sha512`) and compare in **constant time** (no early-exit timing leak); a malformed pinned digest MUST fail closed. *(Shipped: `packages/plugins/kit-html/src/policy/sri.ts` — `computeSri`/`verifyDep`/`sriAlgorithm`, `DEFAULT_SRI_ALGORITHM = "sha384"`.)*
- **FR-031** Dependency resolution MUST **fail closed by default**: when the gate's dependency resolver throws (registry down, fetch error), the gate MUST return a reject (`reason: "sri-mismatch"`, `ruleId: "resolve-failed"`) rather than silently pinning nothing — because a `GatePass` MUST carry a real frozen manifest (the total-gate / NFR-002 invariant). A best-effort `"empty-manifest"` mode MAY be opted into explicitly, but is NOT the default. *(Shipped: `gate.ts` `onResolveError` option, default `"reject"`.)*
- **FR-032** Rejections (and spend-cap breaches) MUST be emitted to an **optional telemetry sink** as a `GateEvent` (`kind: "policy-reject" | "budget-cap-breach"`, `reason`, `routeId`, `clientId`, `ruleId?`, `at`), so the observability requirement (FR-019) is satisfied through a swappable, clock-injectable sink rather than a hardwired exporter. *(Shipped: `gate.ts` `GateEventSink` / `onEvent`.)*

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution P6 — no iframes, ever)** The no-iframe rule is a non-negotiable constitutional invariant; any design that introduces an iframe for isolation MUST be rejected.
- **NFR-002 (Constitution P6 — policy before execution)** Nothing executes until the policy gate clears; the gate is the safety boundary and MUST NOT be bypassable by any tier or path.
- **NFR-003 (Constitution P3 / P4 — performance & cacheability)** The no-iframe, inert-HTML approach exists to preserve performance and crawlability that iframes destroy; the policy gate runs only on the rare Tier-3 path and the compiled artifact MUST be cached/promoted so safe generated code is gated and compiled at most once, never re-gated on the hot path. [NEEDS CLARIFICATION: whether re-gating is required when a cached artifact's pinned dependencies are re-resolved]
- **NFR-004 (Security — defense in depth)** CSP + Trusted Types + Shadow DOM + server-side execution + Worker-only client-eval MUST function as layered defense, not a single control; removing any one layer MUST NOT be permitted to silently pass the gate.
- **NFR-005 (Security — supply chain)** Dependency provenance MUST be reviewable: the SRI-pinned manifest is a reviewable artifact, and the resolve-then-freeze model MUST prevent unpinned or drifting dependencies from entering the code cache.
- **NFR-006 (Crawlability / SEO — Constitution P11)** Because output ships as inert HTML rather than iframe-embedded content, the HTML projection MUST remain indexable; the hardening stack MUST NOT make the primary content un-crawlable.
- **NFR-007 (Denial-of-wallet — §76.5)** The gate's budgets MUST defend against an adversary forcing repeated expensive synthesis; the cheap-tier default is the backstop and a budget breach MUST simply remove the expensive exception.
- **NFR-008 (Provenance of guarantees)** All output MUST remain validated against the component schemas even when custom/escape-hatch assets are involved; the escape hatch MUST NOT bypass the gate's guarantees.
- **NFR-009 (Placement is governed by, never around, the gate — §58.2)** Adding *where* to a gate that already decided *whether* MUST NOT weaken the gate: the placement decision runs strictly after the gate clears and over the same cleared artifact, server-side stays the default, and the no-iframe rule and gate-before-execution invariant hold for every placement. This feature carries placement *into the gate's contract* (the profile fields and the result's placement slot); the decision logic and sandbox seams are `026-client-execution-tier` and MUST consume this contract rather than fork it.
- **NFR-010 (The heal loop is a gate consumer, not a gate bypass — §9.3 / Principle 6)** The self-healing compile loop reacts to gate *rejections* as a failure stage and re-prompts; it MUST NEVER disable, widen, or skip the gate. Every retry's output re-clears the same gate, and exhaustion degrades to the gate's safe fallback. This feature owns the gate-side hook (the reject-with-detail signal and the same-gate-on-retry requirement); the loop controller, escalation, and retry budget are `029-self-healing-codegen` and orchestrate this hook rather than re-implement the gate.

### Key Entities

- **Policy gate** — the pre-compile, pre-execution checkpoint that every Tier-3 code generation passes through; produces a pass/reject decision plus the SRI-pinned manifest.
- **Safety profile** — a named bundle of gate settings (`strict` / `balanced` / `trusted`) that sets how strict the banned-pattern rules, allowlists, and budgets are for a given route or deployment.
- **Banned-pattern set** — the catalog of forbidden constructs and capability accesses (`eval`, `new Function`, raw `fetch`, cookie/storage/`process` access) checked by static analysis.
- **Module allowlist** — the set of modules generated code is permitted to import under a given profile.
- **Network-host allowlist** — the set of hosts generated code is permitted to connect to under a given profile.
- **Budget** — the quantitative ceilings on generated code (max imports, execution time, node count) and on synthesis spend (per-client / per-route caps) that bound resource and cost exposure.
- **SRI-pinned dependency manifest** — the reviewable record that freezes each dependency to a specific version and subresource-integrity hash.
- **Inert HTML island** — the default delivery form: server-rendered, non-executing markup plus serialized state, hydrated by declarative signal-driven reactivity.
- **Hardening stack** — the browser-level defenses applied to every response: strict CSP, Trusted Types for script, and Shadow-DOM encapsulation.
- **Worker escape hatch** — the capability-stripped Web Worker (optionally hosting a QuickJS-in-WASM interpreter) that is the sole sanctioned path for dynamic client-side logic.
- **Safe fallback** — the cheap-tier or hand-written response served when the gate rejects code, a budget cap is hit, or the self-healing loop exhausts its retry budget, so the visitor always gets a usable page.
- **Execution placement** (v2) — the gate-decision slot that names *where* cleared output runs: `server-edge` (default), `server-sandbox` (Vercel Sandbox Firecracker microVM), or `client` (the governed client tier). Decided after the safety checks pass, over the same cleared artifact. The concrete placement-decision logic and sandbox seams are `026-client-execution-tier`.
- **Client-execution policy fields** (v2) — the two profile fields that drive placement: `clientExecution` (`deny | allow-worker | allow-worker-quickjs`, default `deny` on every built-in profile) and `allowedExecutionProfiles` (the allowlist of permitted execution profiles).
- **Gate reject signal / heal-loop hook** (v2) — the typed rejection the gate exposes on a validate/transpile/sandbox-load failure, carrying the exact error detail (stage, message, location, offending span, failing rule id) that the self-healing compile loop (`029-self-healing-codegen`) re-prompts the model with; retries re-enter the same gate, and exhaustion falls back to the safe fallback. *(Shipped as the `CompileError` type owned by 029, mapped from a validate-stage `GateReject` via `buildValidateError`/`validateError`; see FR-025 shipped-shape note.)*
- **Banned-matcher extension seam** (shipped) — the `extraMatchers` parameter on the static scanner plus the per-profile `extra` banned rules; both ADD detections after the §58 minimum, never remove it (FR-028/029).
- **SRI algorithm policy** (shipped) — the configurable digest algorithm (`sha256`/`sha384`/`sha512`, default `sha384`), algorithm-faithful + constant-time verification, and fail-closed malformed-pin handling (FR-030).
- **Resolver-failure policy** (shipped) — the `onResolveError` fail-closed-by-default setting that turns a dependency-resolver throw into a reject rather than an empty manifest (FR-031).
- **Gate event sink** (shipped) — the optional, clock-injectable telemetry sink (`GateEventSink`) the gate emits `GateEvent`s through on reject / cap breach (FR-019/032).
- **Inert island hook point** (shipped) — the renderer's declarative, inert island marker (`data-ever-island` + `data-ever-hydrate="<kinds>"` + `data-ever-node` + optional `data-ever-action`) that a separately-loaded, policy-gated runtime hydrates; the markup itself never executes and is never an iframe (FR-011/012/017).

## Out of Scope

- The compiler step itself and how generated code is transpiled (the post-gate compile path is a separate concern).
- The constrained-decoding / Tier-2 UI-plan generation path that does not produce code (the gate's role there is only the "nothing executes until policy clears" rule, not banned-pattern analysis of model markup).
- The browser-side npm resolution / in-browser transpile / browser-materializer path (explicitly deferred; not part of the MVP).
- Prompt-injection defenses for grounding data and the broader content-grounding trust model (covered by separate features).
- The self-improvement loop's eval gates and golden-snapshot regression gates (separate from the runtime policy gate).
- The **placement-decision logic, capability detection, the three concrete sandbox seams** (the capability-stripped Web Worker, the QuickJS-WASM/SES client boundary, and the Vercel Sandbox server microVM), and the determinism-across-placement guarantee — all owned by `026-client-execution-tier`, which *extends* this gate with the placement axis. This feature owns only placement *being part of the gate's contract* (the `clientExecution`/`allowedExecutionProfiles` profile fields and the placement slot on the gate result) plus the no-iframe hardening stack the client tier reuses.
- The **self-healing compile-loop controller** — the bounded retry loop, the re-prompt/error-feedback templating, the temperature/model escalation policy, and the retry-budget bound — all owned by `029-self-healing-codegen`. This feature owns only the gate-side hook: the typed reject-with-detail signal the loop reacts to, the requirement that every retry re-pass the same gate, and the gate's safe fallback as the loop's exhaustion path.
- Authentication, RBAC, and per-route auth policy (separate feature).
- Any specific library, language, transpiler, CSP header syntax, manifest file format, or wire encoding — all such HOW decisions are deferred to the implementation plan.

## Implementation status (shipped surfaces — additive alignment note)

This section records WHERE the cleared/shipped implementation lives so the spec's file references
stay accurate. It adds nothing to the requirements above and removes nothing; it documents the
as-built mapping (the structural plan in `plan.md` predated the consolidation into `@ever-zero/kit-html`).

**Where the default gate ships.** The default `PolicyGate` implementation ships **inside the
`@ever-zero/kit-html` plugin** at `packages/plugins/kit-html/src/policy/`, NOT as a standalone
`@ever-zero/plugin-policy-gate` package. The kit hosts it because the kit's own validate stage *is* the
§58 gate and the kit's constrained-DSL render *is* the safe fallback. The cleared policy modules:

- `packages/plugins/kit-html/src/policy/types.ts` — the full gate vocabulary (`PolicyGate`,
  `GateResult`/`GatePass`/`GateReject`, `RejectReason`, `SafetyProfile`, `BannedPatternSet`,
  `ModuleAllowlist`, `NetworkAllowlist`, `Budget`, `SpendCap`/`SpendSignal`, `SriManifest`/`PinnedDep`,
  `GateEvent`, `Host`/`Sri` brands). Mirrors `contracts/policy-gate.ts`.
- `packages/plugins/kit-html/src/policy/analyze.ts` — the static checks (`analyze`): banned
  patterns, module allowlist, network allowlist, code budgets (FR-004/005/006/007).
- `packages/plugins/kit-html/src/policy/sri.ts` — resolve-then-freeze, SRI compute/verify, manifest
  build (FR-008/009).
- `packages/plugins/kit-html/src/policy/profiles.ts` — the three ordered profiles + the
  placement-extended profiles (FR-003/022).
- `packages/plugins/kit-html/src/policy/placement.ts` — the placement decision (`createPlacementDecider`)
  and the `PlacementProfile`/`PlacementFloor` extension (FR-021–024).
- `packages/plugins/kit-html/src/policy/gate.ts` — the total orchestrator (`createPolicyGate`):
  spend-cap → static analysis → resolve-freeze/SRI → `GateResult`, emitting a `GateEvent` on reject.
- `packages/plugins/kit-html/src/policy/index.ts` — the policy barrel.

**The core seam (minimal stable subset).** `@ever-zero/core` carries a **vendor-free, minimal** subset of
the gate vocabulary that the placement axis (026) and agentic gate (027) build on — in
`packages/core/src/policy/{gate.ts, profile.ts, placement.ts, runtime-capabilities.ts, sandbox.ts,
index.ts}`. Core's `GatePass` is `{ ok:true, manifest }` and `GateReject` is `{ ok:false, reason,
ruleId? }`; the full banned/allowlist/budget/`GateEvent` surface is the kit's. This is consistent with
the spec's "the contract lives in core; the default implementation is a plugin" intent — core is the
seam, the kit is the default impl. (The `plan.md` per-file split — `policy-gate.ts`, `gate-result.ts`,
`execution-placement.ts`, `gate-reject-detail.ts`, etc. — is the *logical* breakdown; the as-built
layout consolidates those into the files above.)

**Static analysis is a source-level scanner, not yet an AST walk.** The shipped `analyze.ts` is a
conservative **source-level (regex/token) scanner** biased to over-reject (a false positive degrades
to the safe fallback; a false negative would be a hole). It implements the *final* check set and
reject reasons; a `TODO(M2)` tracks upgrading the scanner to an `oxc-parser` AST walk for precision
(avoiding matches inside strings/comments) without changing the check set or reasons. Research D2's
"AST walk over the oxc-parser tree" is therefore the *target*, recorded as a known gap below.

**Additive hardening already shipped (documented as new FRs below).** The scanner catches common
bypass spellings (global-qualified and computed-member `eval`/`Function`/storage/cookie/process;
`Request`/`XMLHttpRequest`/`navigator.sendBeacon` egress; `ws(s)://` hosts), exposes an
`extraMatchers` extension seam, supports configurable SRI algorithm (`sha256`/`sha384`/`sha512`) with
constant-time verification, and fails the dependency resolver **closed** by default. See FR-028–FR-032.

**Placement is a separate decision over a `GatePass`** (FR-021 shipped-shape note) and the **heal-loop
exact-error signal is the `CompileError` type owned by 029** (FR-025 shipped-shape note) — both
detailed at those FRs. The `ExecutionPlacement` / `ClientBoundary` / `ClientExecution` /
`allowedExecutionProfiles` / `PlacementFloor` types are shipped in both `@ever-zero/core`
(`src/policy/{placement.ts, profile.ts, sandbox.ts}`) and the kit (`src/policy/placement.ts`).

**Browser hardening + Worker sandbox surface.** The CSP/Trusted-Types/Shadow-DOM/Worker stack is NOT
in `packages/plugins/ui/src/hardening/` (that directory was not created). What ships:

- The **inert HTML + island default** is the kit renderer `packages/plugins/kit-html/src/renderer/render-html.ts`,
  which emits inert markup with declarative island **hook points** (`data-ever-island`,
  `data-ever-hydrate="<kinds>"`, `data-ever-node`, optional `data-ever-action`) and never a `<script>`
  carrying generated code and never an `<iframe>` (FR-011/012/017).
- **CSP** is emitted in two shipped places: the MCP-Apps projection bundle
  (`packages/plugins/kit-html/src/projection/mcp-apps.ts`, `deriveCsp` + `selfContainedBundle` with a
  restrictive `default-src 'none'` + per-axis allowlists + `frame-src`) and the dedicated
  `packages/plugins/proto-mcp-apps/src/meta-ui/derive-csp.ts` (grounding-derived, fail-closed, never
  `*`). CSP here is **derived from the grounded origins the component reads** (FR-006 runtime half).
- The **Worker → QuickJS-WASM/SES client boundary** is a typed seam — `ClientSandbox` in
  `packages/core/src/policy/sandbox.ts` and the kit's `packages/plugins/kit-html/src/policy/placement.ts`
  (`ClientSandbox.worker.{noDom,noCookies,connectSrc,postMessageAllow}`, `quickjs`, `ses`, and a
  `hardening: { cspNonce, trustedTypes: "chromium-enforced-only", shadowDom }` block). The concrete
  Worker host / QuickJS-WASM / SES backends are plugins (owned by 026), not yet a shipped runtime host
  here — see known gaps. An iframe is unrepresentable as a `ClientBoundary` (FR-017).

**Runtime wiring.** There is no `packages/runtime/src/pipeline/pre-compile-gate.ts`. The Tier-3
codegen path runs through the **self-healing loop** in `packages/runtime/src/tiers/synthesis/`
(`heal-loop.ts`, `attempt.ts` — which calls `deps.policyGate.gate(...)` before sandbox load,
`fallback.ts`, `budget.ts`, `synthesis.ts`), and the **placement decision** runs through
`packages/runtime/src/placement/` (`decide.ts`, `ladder.ts`, `detect.ts`, `fallback.ts`). The
"gate-before-execution" precondition is realized as the `policyGate` stage *inside* the heal loop's
attempt pipeline (transpile → **gate** → sandbox-load), and a `GateReject` is the loop's validate-stage
failure signal.

### Known gaps / follow-ups (recorded, NOT fixed here — docs-only pass)

- **AST upgrade (M2).** `analyze.ts` is a source-level scanner; research D2's oxc-parser AST walk is a
  `TODO(M2)`. The scanner can in principle match inside string/comment literals (it biases to
  over-reject), so the precise-AST upgrade is the path to fewer false positives. Tracked, not a defect.
- **No shipped CSP response-header builder.** The `hardening.contract.md` illustrative
  `Content-Security-Policy:` *response header* (with `script-src 'nonce-…' 'strict-dynamic'`,
  `require-trusted-types-for 'script'`, `trusted-types <policy>`) is **not** emitted by a shipped
  header builder on the human render path. CSP ships today as the **MCP-Apps `<meta http-equiv>`
  bundle CSP** and the grounding-derived allowlists. A first-party human-render CSP/Trusted-Types
  header builder is a follow-up.
- **No shipped runtime Worker host.** The Worker/QuickJS-WASM/SES boundary is a typed seam; the
  concrete client-sandbox runtime host is a plugin owned by feature 026 and is not yet wired as a
  running client-eval path. The no-iframe and gate-cleared-only invariants are type-enforced regardless.
- **No `@ever-zero/plugin-policy-gate` package.** The default gate ships in `@ever-zero/kit-html`. If a
  standalone gate plugin is ever desired, it would re-export the kit's policy modules; not planned.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc anchor (§58, §9, §9.3, §9.4, §76.5) or the Constitution (P6, P11).
- [ ] The gate is established as a hard precondition to execution for all tiers, not a score or an advisory.
- [ ] All three profiles (`strict` / `balanced` / `trusted`) are represented and ordered by strictness.
- [ ] Banned-pattern analysis, module allowlist, network allowlist, and budgets are each independently required and testable.
- [ ] Supply-chain SRI pinning (resolve-then-freeze, reviewable manifest, hash-mismatch rejection) is specified.
- [ ] The no-iframe rule is stated as absolute and constitution-aligned.
- [ ] The default delivery (server-side execution → inert HTML + signal islands) is distinguished from the Worker escape hatch.
- [ ] CSP + Trusted Types + Shadow DOM are required on every browser response.
- [ ] The QuickJS-in-WASM highest-assurance Worker tier is captured.
- [ ] Denial-of-wallet budgets and the cheap-tier fallback are captured.
- [ ] The gate-decides-placement axis is captured: the gate result carries a placement (`server-edge`/`server-sandbox`/`client`), the profile carries `clientExecution` (default `deny`) + `allowedExecutionProfiles`, and the boundary with `026-client-execution-tier` (which owns the decision logic + sandbox seams) is stated.
- [ ] The self-healing compile-loop hook is captured: the gate exposes a typed reject-with-detail signal, retries re-pass the same gate, exhaustion falls back to the gate's safe fallback, and the boundary with `029-self-healing-codegen` (which owns the loop controller) is stated.
- [ ] No implementation technology, library, or code appears in the requirements.
- [ ] All genuine ambiguities are marked `[NEEDS CLARIFICATION]` rather than guessed.
- [x] The "Implementation status" section maps every spec file reference to a real shipped path (`@ever-zero/kit-html` `src/policy/`, `@ever-zero/core` `src/policy/`, `@ever-zero/runtime` `src/tiers/synthesis/` + `src/placement/`).
- [x] The shipped-shape notes on FR-021 (placement is a `PlacementDecision` over a `GatePass`) and FR-025 (the heal signal is the `CompileError` type owned by 029) reconcile the v2 contract with the as-built seam.
- [x] The additive hardening seams already in code are documented as FR-028–FR-032 (bypass-spelling detection, `extraMatchers`, configurable+constant-time SRI, fail-closed resolver, gate-event sink) with their shipped paths.

## Clarifications

- [NEEDS CLARIFICATION: extent of runtime enforcement vs. static-only checking for network hosts and capability access — the design names both static analysis and a CSP-locked connect-src, but does not fully specify which restrictions are enforced statically vs. at execution time.]
- [NEEDS CLARIFICATION: the rule determining when the QuickJS-in-WASM Worker tier is required versus when the plain capability-stripped Worker suffices — the design describes QuickJS-WASM as "for the highest assurance" without a selection rule.]
- [NEEDS CLARIFICATION: minimum supported browser baseline and graceful-degradation policy when Trusted Types or Shadow DOM are unavailable.]
- [NEEDS CLARIFICATION: which guarantees are absolute floors that even the `trusted` profile must never drop below — in particular whether the no-iframe rule, the inert-HTML default, and the SRI-pinning requirement are invariant across all three profiles.]
- [NEEDS CLARIFICATION: whether a cached, previously-gated artifact must be re-gated when its pinned dependencies are re-resolved, or whether the freeze makes re-gating unnecessary on the hot path.]
- [NEEDS CLARIFICATION: who or what selects the active profile for a given route or deployment, and whether the model may choose it or only an operator.]
