# Implementation Plan: Policy gate for generated code; no-iframe interactivity

**Spec**: ./spec.md · **Repo**: ever

> Scope: the pre-compile, pre-execution **policy gate** that every Tier-3 (code) generation
> passes through before Oxc compiles it (§58), and the **no-iframe interactivity**
> delivery stack — server-side execution → inert HTML + Solid signal islands under
> CSP + Trusted Types + Shadow DOM, with a capability-stripped Web Worker (optionally hosting
> QuickJS-in-WASM) as the *only* client-eval path (§9.4). This feature owns: the
> `PolicyGate` provider contract in `@ever-zero/core`; the default gate plugin
> (`packages/plugins/policy-gate`) with the security engine and supply-chain
> pinning (Appendix L); the runtime wiring that
> makes the gate a hard precondition to the `Transformer` compile (§9.3); and the browser
> hardening + Worker-sandbox surface delivered through the render/islands path (§9.4).
>
> **v2 additions (this update):** the gate contract also carries (a) an execution **placement**
> slot on `GateResult` plus the `clientExecution` + `allowedExecutionProfiles` profile fields
> (§58/§58.2 — "the gate also decides placement"), and (b) a **self-healing compile-loop hook**:
> a detailed `GateReject` (`stage`/`message`/`location`/`span`/`ruleId`) the heal loop re-prompts
> against, the requirement that retries re-pass the *same* gate, and the existing safe-fallback as
> the loop's exhaustion path (§9.3 — "re-prompt with the exact error (bounded retry, N≈3) →
> template fallback"). This feature owns these as part of the gate *contract*; the placement
> **decision logic + sandbox seams** are owned by **feature `026-client-execution-tier`** and the
> heal-loop **controller** by **feature `029-self-healing-codegen`** — both extend/orchestrate
> this gate and MUST NOT fork it.
>
> It does **not** own the compiler itself (Oxc / `Transformer`, feature 003/§9.3), the Tier-2 UI-plan
> path (feature 004/019), the budget/cost subsystem internals (feature 003 / §76.5 — this
> feature *consumes* the budget signal as a gate input), prompt-injection defenses (§24,
> separate), the **placement-decision logic / capability detection / the three concrete sandbox
> seams** (feature `026`), or the **heal-loop controller / escalation / retry budget** (feature
> `029`). Everything traces to the design doc; nothing is invented. Genuine doc gaps are
> marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor; develop on Node, deploy on Node/Bun/Deno/edge (L.5). Constitution Principle 12: one complete TS runtime; Python/Rust deferred and MUST NOT fork the contract. The gate is pure-JS and runtime-agnostic so it runs server/edge-side wherever Nitro deploys (§9.4: "run generated code server/edge-side"). |
| Gate contract surface | **`PolicyGate` provider in `@ever-zero/core`** — `gate(code, profile, ctx) → GateResult` (pass + SRI manifest \| reject + reason) | §58: the gate is "a policy gate before compile … the rule holds regardless of tier." Constitution Principle 8: a swappable seam behind a typed token, not a hardwired step. The runtime calls `PolicyGate` *before* the `Transformer` (§9.3 pipeline `model emits TS/JSX → validate → sandbox → cache`). The contract lives in core (feature 002 pattern); the default implementation is a plugin. |
| Static analysis engine | **Oxc parser (`oxc-parser`) → AST walk** behind the gate *(shipped: source-level scanner; AST walk is `TODO(M2)`)* | Appendix L.1 Table 34 + §9.3: Oxc is the fixed compiler "the same transformer that also compiles the model's generated code." §9.3: "AST-validated" is the named guardrail. Reusing the Oxc AST for banned-pattern analysis means **one toolchain** — the gate parses with the same Rust-native parser that later transpiles (zero toolchain drift, Appendix L.1). Alternative beaten: a separate ESLint/Babel pass (rejected — second toolchain; the doc rejects browser-Babel entirely, §4). **As-built:** `packages/plugins/kit-html/src/policy/analyze.ts` implements the *final* check set + reject reasons as a conservative **source-level (regex/token) scanner** biased to over-reject; the oxc-parser AST walk is a tracked `TODO(M2)` upgrade for precision (it does not change the check set or reasons). |
| Banned-pattern + profile model | **A security policy engine** — profiles `strict`/`balanced`/`trusted`; banned set `eval`, `new Function`, raw `fetch`, cookie/storage/`process` | Appendix L: "its security policy engine — the policy-before-execution gate, profiles, banned-pattern analysis, and budgets Ever Zero adopts to govern generated code before Oxc (§58)." §58 names the exact profile triad and banned set verbatim. §4: "adopts its policy-gate model … while rejecting browser-Babel, Preact, and client-side execution." |
| Supply-chain pinning | **Resolve-then-freeze → SRI-pinned manifest** | Appendix L: "its supply-chain pinning (auto-resolve latest, then freeze to an SRI-pinned manifest), a good pattern for Ever Zero's out-of-repo code cache." §58: "Dependencies are pinned with subresource-integrity hashes into a reviewable manifest — auto-resolve the latest, then freeze." SRI hash = standard `sha384`/`sha512` base64 digest. |
| Default renderer / islands | **Solid (`@json-render/solid`) signal islands** behind `RenderEngine` | §9.4: "Hydrate as declarative signal islands. With Solid's fine-grained signals, most interactivity … is reactive data flow, not arbitrary code." Appendix L.3 Table 36: Solid is the MVP default renderer. §58: "the output ships as inert HTML + Solid islands (§9.4)." The IR/renderer is owned by feature 004/019; this feature consumes it as the *delivery* form and the no-script default. |
| Browser hardening | **Strict CSP (nonces) + `require-trusted-types-for 'script'` + Shadow DOM** | §9.4: "Strict CSP with nonces + require-trusted-types-for 'script' (now cross-browser) neutralizes DOM-XSS sinks; Shadow DOM encapsulates the output's styles and markup." §58: "under CSP + Trusted Types." Standard web platform APIs; no library lock-in. |
| Client-eval escape hatch | **Capability-stripped Web Worker** (separate global, no DOM, no cookies, CSP-locked `connect-src`, `postMessage` allow-list); **QuickJS-in-WASM** inside it for the highest-assurance case | §9.4: "The escape hatch is a Web Worker, not an iframe … for the highest assurance, a QuickJS-in-WASM interpreter inside that Worker." §9.4: "(ShadowRealm would be ideal but is not yet shipping in browsers.)" — so ShadowRealm is explicitly **not** the MVP boundary. iframe is forbidden (Constitution P6). |
| Transformer (post-gate) | **Oxc (`oxc-transform`) behind `Transformer`** — invoked **only after** a gate pass | §9.3: "Only then does Oxc compile server-side." §58 same. The compile is feature 003/§9.3, **not** owned here; this feature owns the precondition. Appendix L.5 native-binary caveat: bundle Oxc's WASM build as the edge/Worker fallback. |
| Budget / denial-of-wallet input | **Per-client + per-route caps consumed from the runtime budget subsystem** | §76.5: "Per-client and per-route budget caps bound spend before it happens … the runtime degrades to the cheap-tier default." §58: budgets `max imports, execution time, node count` are *gate* inputs. The spend caps live in the runtime (feature 003); the gate enforces the per-code budgets (imports/time/nodes) and reads the spend signal to decide degrade-vs-synthesize. |
| **Execution placement (v2)** — the gate decides WHERE | **A `placement` slot on `GateResult` (`server-edge` \| `server-sandbox` \| `client`) + two profile fields `clientExecution` (`deny`\|`allow-worker`\|`allow-worker-quickjs`, default `deny`) and `allowedExecutionProfiles`.** This feature carries placement *into the gate contract*; the decision logic + sandbox seams live in **feature `026-client-execution-tier`**, which extends (never forks) this gate. *(Shipped shape: placement is a **separate `PlacementDecision` constructed only over a `GatePass`** — `{ placement, boundary?, reason, cleared: GatePass }` — rather than a field on `GatePass`. The profile fields `clientExecution`/`allowedExecutionProfiles`/`placementFloor` ship on the `PlacementProfile` extension in `packages/core/src/policy/profile.ts` and `packages/plugins/kit-html/src/policy/profiles.ts`. Built-ins default `clientExecution: "deny"`. See FR-021 shipped-shape note.)* | §58: "The gate also decides placement: server/edge (default), a Vercel Sandbox Firecracker microVM …, or a governed client tier. The profile carries a `clientExecution` setting … and an `allowedExecutionProfiles` allowlist." §58.2: the three policy-selected places. §9.4: "placement is a policy choice, not a fork." Constitution P6: nothing runs client-side unless the gate clears it; default `deny`. The placement decision references the *cleared `GatePass`* and the fields are on the *profile* so `026` consumes the shape without redefining the safety machinery (CON-001 of `026`). |
| **Self-healing compile-loop hook (v2)** — the gate is the failure signal | **The gate's `GateReject` carries `{ stage, message, location, span, ruleId? }` detail and is the typed failure the heal loop reacts to.** Retries re-enter the *same* `PolicyGate`; exhaustion routes to the existing `safe-fallback`. The loop *controller* (re-prompt, escalation, retry-budget N≈3) lives in **feature `029-self-healing-codegen`**, which orchestrates this hook. *(Shipped shape: the exact-error detail is the heal loop's typed **`CompileError`** value — `{ stage, message, location?, span?, ruleId?, rejectReason?, raw? }` — owned by 029 (`packages/runtime/src/tiers/synthesis/contracts.ts`, `packages/plugins/kit-html/src/engine/heal.ts`). The kit's own `GateReject` stays `{ ok:false, reason, ruleId? }`; the loop maps a validate-stage `GateReject` into a `CompileError` via `buildValidateError`/`validateError`, carrying the gate's `reason`→`rejectReason` + `ruleId`. See FR-025 shipped-shape note.)* | §9.3: "on failure: re-prompt with the exact error (bounded retry, N≈3)"; "re-prompts the model with the exact compiler/validator error (message, location, offending span) … on exhaustion it falls back to the constrained DSL / Tier-2 template." §9: "Validate, then repair, then fall back." §58: AST/policy validation is one of the failure stages the loop reacts to. Putting the *detailed reject reason* in the loop's `CompileError` (not just a boolean) is what makes the loop sample-efficient; `029` owns the loop + the `CompileError` type, `016` owns the `GateReject` signal it is mapped from (`029` CON-001). |
| Storage | **None of its own.** The SRI-pinned manifest + compiled artifact are the **out-of-repo code cache** (`unstorage` via `CacheProvider`, keyed by `kitVersion`/intent/data-version/seed); never committed to the data repo. | Constitution P1: the data repo is facts, never code — "Components, styles, and anything the Agent generates are … built and cached **outside** the repo." §58: "Ever Zero's out-of-repo code cache." §9.3: "the compiled artifact is cached and promoted so it is never recompiled on the hot path." |
| Testing | **Vitest** — adversarial corpus (each banned pattern, each allowlist miss, each budget breach, SRI mismatch) + a gate-conformance suite any `PolicyGate` adapter must pass; plus a CSP/Trusted-Types/Shadow-DOM response assertion harness | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). §9.1: "schema & policy assertions … this is a hard gate, not a score" — the suite proves rejection, not scoring. [NEEDS CLARIFICATION: the doc names no unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | Gate runs **server/edge-side only** (never in the browser); pure-JS, runtime-agnostic; Oxc parser is a NAPI binary with a WASM fallback for edge/Workers (Appendix L.5). No in-browser transpile, no browser npm — **explicitly deferred** (Appendix L.3 / §4). | §9.4: execution is on the trusted server. Appendix L.3 Table 36: "In-browser transpile — None for MVP (server Oxc)"; "npm in the browser — Not in MVP (defer JSPM)." The browser-materializer is "kept on the shelf for a future preview-only client tier — not the MVP". |
| Performance & constraints | Gate runs **only on the rare Tier-3 path**, **at most once per artifact**; a passed+compiled artifact is cached/promoted to Tier-0/1 so it is **never re-gated on the hot path**. The gate MUST add no cost to Tier-0/1/2 traffic. Defense is **layered** (CSP + Trusted Types + Shadow DOM + server exec + Worker-only eval), not a single control. | §9.3: "compiled at most once … never recompiled on the hot path." §25/§7: cache-first ordering — Tier-3 is the earned exception. §9.4 + NFR-004: defense-in-depth. [NEEDS CLARIFICATION: whether re-gating is required when a cached artifact's pinned deps are re-resolved.] |

**Key dependencies (direct, with WHY):**

- `oxc-parser` (Rust-native, behind the gate) — to obtain the same AST Oxc later transpiles, for banned-pattern + import-allowlist + node-count analysis with zero toolchain drift (§9.3; Appendix L.1). The gate parses; the `Transformer` (feature 003) transpiles — same compiler family, two stages.
- `@ever-zero/core` (workspace, **types only**) — the `PolicyGate` contract + the `Untrusted<T>` brand (feature 002) on which model output arrives. Imported as types so the gate plugin carries no vendor coupling and the runtime calls the gate behind a token (§30, §75.3).
- `@ever-zero/kernel` (workspace) — resolves the active `PolicyGate` token + the route's `SafetyProfile` from `ever.yml` once at boot; grants the gate plugin its least-privilege capabilities (the package-registry host for dep resolution; nothing else — §33/Principle 9).
- A **Standard-Schema** validator (Zod default) — to describe `SafetyProfile`, `GateResult`, and the `SriManifest` so they are validator-agnostic and the manifest is a reviewable, typed artifact (Appendix L.3; NFR-005). Zod appears only in the adapter/manifest, not in the core contract.
- The **web platform** (CSP, Trusted Types, Shadow DOM, Web Worker, WASM) — no library; §9.4 deliberately chooses portable platform primitives over an iframe.

The gate deliberately does **not** depend on: Babel-standalone / any browser transpiler (rejected, §4), JSPM / browser npm (deferred, Appendix L.3), Preact (rejected, §4), an iframe sandbox library (forbidden, Constitution P6), or `ShadowRealm` (not yet shipping, §9.4). Each is recorded as a considered-and-rejected alternative, not an omission.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS (central)** | FR-008/storage: the SRI-pinned manifest **and** the compiled artifact are the *out-of-repo code cache* (§58), keyed in the §10 cache — never committed to the data repo. The optional `.ever/kit/effects.js` escape-hatch asset (§58.1) is a *kit-layer build input*, gated like any code, not a project fact. The gate's existence is precisely what lets generated code stay outside the repo safely. |
| 2 | The Agent is the request handler | **PASS (boundary honored)** | The gate governs what the Agent *produces* on the rare Tier-3 path; it does not become the handler. Code is one rare output of the Agent (§9.3), and the gate is a runtime discipline around it (Principle 2 rationale: "the defensible value is the runtime discipline"). The model never chooses whether to bypass the gate. |
| 3 | Probabilistic planning, deterministic output | **PASS** | NFR-008: "All output MUST remain validated against the component schemas even when custom/escape-hatch assets are involved." §9: generated code is AST-validated and the output still validates against the kit schema; the gate is "a hard gate, not a score" (§9.1). Probabilistic *code* is recovered to a deterministic, cacheable, pinned artifact at the gate. |
| 4 | Cache-first: inference is the exception | **PASS** | NFR-003: the gate runs only on the rare Tier-3 path and the artifact is "gated and compiled at most once, never re-gated on the hot path" (§9.3). §76.5: when a budget cap is hit the runtime **degrades to the cheap-tier default** rather than synthesizing — the gate's denial backstop *is* the cache-first ordering (FR-020). |
| 5 | No hallucinated facts — everything grounded | **NA (boundary honored)** | Grounding/provenance of *content* is feature 002/005 + §24. This feature treats generated *code* as untrusted (`Untrusted<T>`, Appendix F) and MUST NOT execute instructions injected through data — but content-grounding and prompt-injection are out of scope (spec). The gate's job is code safety, not fact provenance. |
| 6 | Sandboxed execution — no iframes, ever | **PASS (this feature IS Principle 6)** | FR-001/002/011–018, NFR-001/002/004: policy-before-execution gate (banned patterns, allowlists, budgets, SRI), server-side execution → inert HTML + signal islands, CSP + Trusted Types + Shadow DOM, Worker-only client-eval (optionally QuickJS-WASM), **iframe forbidden under any circumstance**. This feature is the direct encoding of Constitution Principle 6 and §9.4/§58. **v2:** placement is governed *by* the gate, not around it (FR-021–024, NFR-009) — "nothing executes until policy clears" now reads "regardless of tier **or placement**" (§58.2); `clientExecution` defaults to `deny`, server-side is the default, and the heal loop (FR-025–027, NFR-010) reacts to gate rejects without ever disabling the gate. Both extensions *strengthen* P6 rather than relax it. |
| 7 | One source, every audience — bi-modal | **NA (boundary honored)** | Projection per audience is feature 018/§3. The gate is audience-agnostic: it governs the code before projection. Note: agent-targeted UI is also served as inert HTML + Worker-sandboxed islands (§4, MCP-Apps deferred because iframe-based) — the no-iframe rule holds for the agent surface too. |
| 8 | Everything swappable except the fixed substrate | **PASS** | `PolicyGate` is a typed provider seam (the gate plugin is swappable; the *rule that a gate runs* is fixed). The built-in gate is the **default** implementation, not a lock-in (Appendix L: "Everything here is swappable behind the kernel; these are the defaults"). Oxc-as-parser sits behind the same `Transformer`/parser provider family — SWC/esbuild could supply the AST. The escape hatch (Worker/QuickJS-WASM) is the mechanism, not a vendor. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The gate plugin is kernel-loaded and selected by token in `ever.yml`; it declares its one needed capability under least privilege — the package-registry network host for dependency resolution (Principle 9: "declare … the resources it needs (network hosts …) under least privilege"). The gate is not hard-wired into the build graph. Profile selection is `ever.yml` config (`render.profile`), never executable config. |
| 10 | Self-improvement = reviewable, reversible commits | **NA (boundary honored)** | The self-improvement eval gates and golden-snapshot regression gates are explicitly **out of scope** (spec). NFR distinction: the *runtime* policy gate (this feature) is separate from the *self-improvement* policy/eval gate (feature 013/017). Improvement MUST NEVER override this safety layer (Principle 10) — the gate is invariant under self-improvement. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-006: "Because output ships as inert HTML rather than iframe-embedded content, the HTML projection MUST remain indexable; the hardening stack MUST NOT make the primary content un-crawlable." This is the *reason* the no-iframe rule exists (Principle 6 rationale: iframes are "SEO-hostile"). Shadow DOM encapsulates styling/markup but the primary content projection stays indexable. |
| 12 | TypeScript first; one spec across languages | **PASS** | The gate ships complete in TS (Node ≥ 24). Python/Rust deferred and MUST conform to the same `PolicyGate` contract + the same banned/allowlist/budget semantics later, never fork them (Principle 12). The gate stays scoped to *serving the web safely*, not agent orchestration. |

**Violations / gates:** none. No principle is violated; Principle 6 is *fulfilled* by construction. The genuine open items (runtime-vs-static enforcement extent; QuickJS-WASM selection rule; browser baseline / graceful degradation; the absolute floor under `trusted`; re-gating on dep re-resolution; who selects the profile) are doc gaps carried as `[NEEDS CLARIFICATION]`, not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo. The **contract** lives in `@ever-zero/core` (the seam, feature-002 pattern); the **default gate** is a swappable plugin under `packages/plugins/` (Principle 8/9); the **runtime wiring** that makes the gate a precondition is a thin call-site in `@ever-zero/runtime` (feature 003 owns the pipeline; this feature adds the pre-compile hook); the **browser hardening + Worker-sandbox** delivery surface ships alongside the `ui`/render path.

```
packages/
  core/
    src/
      policy/
        policy-gate.ts            # PolicyGate { gate(code, profile, ctx) → GateResult } — the swappable seam (FR-001/002, P8)
                                  #   v2: GateResult.Pass.placement + GateResult.Reject.detail are part of this contract (FR-021/025)
        safety-profile.ts         # SafetyProfile (strict|balanced|trusted) + the per-profile rule bundle type (FR-003)
                                  #   v2: adds clientExecution (deny|allow-worker|allow-worker-quickjs, default deny) + allowedExecutionProfiles (FR-022)
        gate-result.ts            # GateResult = Pass{ manifest, placement } | Reject{ reason, code, detail } (FR-010/019/021/025)
                                  #   v2: Pass carries an ExecutionPlacement; Reject carries the heal-loop detail (stage/location/span/ruleId)
        execution-placement.ts    # v2: ExecutionPlacement = "server-edge" | "server-sandbox" | "client" (FR-021); the placement slot type only — decision logic is feature 026
        gate-reject-detail.ts     # v2: GateRejectDetail { stage, message, location, span, ruleId? } — the heal-loop failure signal (FR-025); consumed by feature 029
        sri-manifest.ts           # SriManifest — frozen {name, version, integrity} records (FR-008/009, NFR-005)
        gate-event.ts             # GateEvent — the observable rejection / budget-cap-breach / placement-downgrade record (FR-019/024, NFR-007)
      index.ts                    # barrel: re-export the PolicyGate contract + types
  plugins/
    policy-gate/                  # @ever-zero/plugin-policy-gate — the DEFAULT gate (Appendix L)
      package.json
      README.md                   # what the gate does and does not do
      src/
        index.ts                  # plugin entry: provides the PolicyGate token; declares least-privilege capabilities (P9)
        analyze/
          parse.ts                # Oxc-parser → AST (shared compiler family with Transformer, §9.3)
          banned-patterns.ts      # static rejecters: eval, new Function, raw fetch, cookie/storage/process (FR-004)
          module-allowlist.ts     # import-allowlist check per active profile (FR-005)
          network-allowlist.ts    # connect-host allowlist check; static + the connect-src directive it emits (FR-006)
          budgets.ts              # max imports / execution-time / node-count ceilings (FR-007)
        supply-chain/
          resolve-freeze.ts       # auto-resolve latest → freeze (FR-008)
          sri.ts                  # compute + verify subresource-integrity digests; mismatch → reject (FR-009)
          manifest.ts             # build / serialize the reviewable SriManifest (NFR-005)
        profiles/
          strict.ts  balanced.ts  trusted.ts   # the three ordered rule bundles (FR-003); the absolute floor each shares
                                  #   v2: each bundle sets clientExecution: "deny" by default + an allowedExecutionProfiles allowlist (FR-022)
        placement/
          decide-placement.ts     # v2: after a Pass, set GateResult.placement from the profile's clientExecution/allowedExecutionProfiles (FR-021/022/023)
                                  #   ONLY the gate-side default (deny → server-edge); the full ladder + capability detection + sandbox seams are feature 026
        gate.ts                   # orchestrates: parse → banned → allowlists → budgets → pin → [decide-placement] → GateResult
                                  #   v2: on any reject, populate GateRejectDetail so the heal loop (feature 029) can re-prompt with the exact error (FR-025)
    ui/                           # (existing) render/islands plugin — this feature ADDS the hardening + worker surface
      src/
        hardening/
          csp.ts                  # strict CSP w/ nonces + require-trusted-types-for 'script' header builder (FR-013)
          trusted-types.ts        # Trusted Types policy install + sink wiring (FR-013, NFR-004)
          shadow-dom.ts           # Shadow-DOM encapsulation of the generated island's markup + styles (FR-014)
        worker-sandbox/
          worker-host.ts          # spawn the capability-stripped Worker: no DOM, no cookies, postMessage allow-list (FR-015)
          connect-allowlist.ts    # the Worker's restricted connect-src enforcement (FR-006 runtime side)
          quickjs-wasm.ts         # optional QuickJS-in-WASM interpreter inside the Worker (FR-016)
          channel.ts              # the restricted message channel contract between host and Worker
  runtime/
    src/
      pipeline/
        pre-compile-gate.ts       # the precondition hook: call PolicyGate BEFORE Transformer; on reject → safe fallback (FR-001/002/010)
                                  #   v2: emits the gate's GateRejectDetail so the heal loop (feature 029) can re-prompt; a retry re-enters this same hook (FR-025/026)
        heal-hook.ts              # v2: the gate-side seam the heal loop plugs into — surfaces GateReject{detail} as the retry trigger and routes exhaustion to safe-fallback (FR-025/026/027). Controller logic itself is feature 029.
        safe-fallback.ts          # serve the cheap-tier (cached/template) response on reject, budget breach, OR heal-loop exhaustion (FR-010/020/027)
        budget-degrade.ts         # per-client/per-route cap check → degrade-to-cheap-tier (FR-020, §76.5)

docs/specs/016-policy-gate/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    policy-gate.ts                # the typed PolicyGate contract + GateResult/SafetyProfile/SriManifest (TS); v2: + ExecutionPlacement + GateRejectDetail
    safety-profile.schema.md      # Standard-Schema (Zod-shaped) sketch of the three profiles + their rule bundles; v2: + clientExecution + allowedExecutionProfiles fields
    sri-manifest.schema.md        # the reviewable manifest format (resolve-then-freeze; hash-mismatch rejection)
    hardening.contract.md         # the CSP / Trusted-Types / Shadow-DOM invariants every browser response MUST meet
    worker-sandbox.contract.md    # the Worker capability contract (no DOM/cookies; connect + message allow-lists; QuickJS-WASM tier)
    placement.contract.md         # v2: the placement slot on GateResult + the clientExecution/allowedExecutionProfiles fields; the boundary with feature 026 (which owns the decision logic + sandbox seams)
    heal-hook.contract.md         # v2: the GateReject detail shape + the same-gate-on-retry + safe-fallback-on-exhaustion invariants; the boundary with feature 029 (which owns the loop controller)
```

### As-built mapping (shipped paths — additive; the tree above is the *logical* plan)

The shipped layout consolidated the gate into the `@ever-zero/kit-html` plugin and split placement/heal
into the runtime's existing `tiers/synthesis/` + `placement/` trees. This note maps every planned
path to its real home so the plan's file references stay accurate. Nothing in the plan above is
removed; this is the reconciliation between the planned breakdown and the as-built code.

| Planned path | Shipped path | Notes |
|---|---|---|
| `packages/plugins/policy-gate/**` (`@ever-zero/plugin-policy-gate`) | `packages/plugins/kit-html/src/policy/**` (inside `@ever-zero/kit-html`) | The default gate ships in the kit (the kit's validate stage IS the §58 gate; its constrained-DSL render IS the safe fallback). No standalone `@ever-zero/plugin-policy-gate` package exists. |
| `core/src/policy/{policy-gate,safety-profile,gate-result,sri-manifest,gate-event}.ts` | `packages/core/src/policy/{gate.ts (minimal subset), profile.ts, placement.ts, runtime-capabilities.ts, sandbox.ts, index.ts}` | Core carries the **minimal stable seam** (Host/Sri/SafetyProfile/GateResult/GatePass/GateReject + SriManifest); the **full** banned/allowlist/budget/`GateEvent` surface is the kit's `policy/types.ts`. |
| `core/src/policy/execution-placement.ts` | `packages/core/src/policy/placement.ts` (`ExecutionPlacement`/`ClientBoundary`) + `profile.ts` (`ClientExecution`/`allowedExecutionProfiles`/`PlacementFloor`) | Placement axis types; shipped in both core and the kit's `policy/placement.ts`. |
| `core/src/policy/gate-reject-detail.ts` | `packages/runtime/src/tiers/synthesis/contracts.ts` + `packages/plugins/kit-html/src/engine/heal.ts` — the `CompileError` type (owned by 029) | The heal-loop exact-error signal is `CompileError`, not a `detail` field on `GateReject`. See FR-025 shipped-shape note. |
| `analyze/parse.ts` (oxc-parser AST) | (deferred) `packages/plugins/kit-html/src/policy/analyze.ts` is a **source-level scanner**; oxc-parser AST walk is a `TODO(M2)` | The check set + reject reasons are final; only the matching mechanism upgrades. |
| `analyze/{banned-patterns,module-allowlist,network-allowlist,budgets}.ts` | `packages/plugins/kit-html/src/policy/analyze.ts` (`analyze` + per-check helpers) | One consolidated module. |
| `supply-chain/{resolve-freeze,sri,manifest}.ts` | `packages/plugins/kit-html/src/policy/sri.ts` | One module: compute/verify SRI + build manifest + `ResolvedDep`. |
| `profiles/{strict,balanced,trusted,schema}.ts` | `packages/plugins/kit-html/src/policy/profiles.ts` (`STRICT`/`BALANCED`/`TRUSTED` + placement-extended + `assertMonotone`/`assertPlacementInvariants`) | One module. |
| `placement/decide-placement.ts` | `packages/plugins/kit-html/src/policy/placement.ts` (`createPlacementDecider`) + `packages/runtime/src/placement/decide.ts` | Kit owns the decision factory; runtime wires it. |
| `gate.ts` (orchestrator) | `packages/plugins/kit-html/src/policy/gate.ts` (`createPolicyGate`) | spend-cap → analyze → resolve-freeze/SRI → result; emits `GateEvent`. |
| `ui/src/hardening/{csp,trusted-types,shadow-dom}.ts`, `ui/src/hardening/inert-html-island.ts` | **inert islands:** `packages/plugins/kit-html/src/renderer/render-html.ts` (`data-ever-island`/`data-ever-hydrate`/`data-ever-node`); **CSP:** `packages/plugins/kit-html/src/projection/mcp-apps.ts` + `packages/plugins/proto-mcp-apps/src/meta-ui/derive-csp.ts` (grounding-derived, fail-closed) | No `ui/hardening/` dir was created. A first-party human-render CSP/Trusted-Types **response-header** builder is a follow-up (see spec "Known gaps"). |
| `ui/src/worker-sandbox/{worker-host,connect-allowlist,quickjs-wasm,channel}.ts` | typed seam: `packages/core/src/policy/sandbox.ts` (`ClientSandbox`) + `packages/plugins/kit-html/src/policy/placement.ts` (`ClientSandbox`/`ClientBoundary`) | The concrete Worker/QuickJS-WASM/SES host backends are plugins owned by feature 026; not yet a shipped runtime client-eval host. iframe is unrepresentable as a `ClientBoundary` (FR-017). |
| `runtime/src/pipeline/{pre-compile-gate,heal-hook,safe-fallback,budget-degrade}.ts` | `packages/runtime/src/tiers/synthesis/{heal-loop,attempt,fallback,budget,synthesis,feedback,escalation,events,outcome,contracts}.ts` + `packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts` | The gate-before-execution precondition is the `policyGate.gate(...)` stage *inside* the heal loop's attempt pipeline (transpile → **gate** → sandbox-load); a `GateReject` is the loop's validate-stage failure. |

Notes:
- The gate is a **precondition**, not a stage the artifact can route around: in the as-built code this
  is the `policyGate` stage inside the §9.3 heal-loop attempt pipeline (`regenerate → transpile →
  **gate** → sandbox-load → cache`, `packages/runtime/src/tiers/synthesis/attempt.ts`). The cleared
  `GatePass` is the only value the post-gate stages (placement / sandbox) accept; there is no path to
  execution that does not pass the gate (NFR-002). *(The planned `pre-compile-gate.ts` is realized as
  the gate stage of the heal loop rather than a standalone module.)*
- The default gate has a security policy engine and resolve-then-freeze SRI pinning, and **rejects** browser-Babel, Preact, and client-side execution (§4). The browser-materializer is *not* implemented (kept on the shelf).
- `@ever-zero/core`'s `policy/` slice carries **no** Oxc, no Zod-as-hard-dependency — only the interface shapes (like feature 002). The default plugin imports `oxc-parser`; core does not.
- **v2 boundary with feature `026-client-execution-tier`:** this feature adds the placement *contract* — `ExecutionPlacement` on `GateResult.Pass`, and `clientExecution` + `allowedExecutionProfiles` on `SafetyProfile` — and the gate-side default (deny → `server-edge`). The **placement-decision ladder**, **capability detection**, and the **three concrete sandbox seams** (the QuickJS-WASM/SES client boundary, the Vercel Sandbox server microVM, the client-runtime detector) live in feature `026`, which *extends* this gate (its CON-001) and consumes these types — it MUST NOT redefine the banned-pattern/allowlist/budget/SRI machinery. The no-iframe Worker sandbox surface (`packages/plugins/ui/src/worker-sandbox/`) is shared: this feature builds it; `026` selects it as the client placement.
- **v2 boundary with feature `029-self-healing-codegen`:** this feature adds the *signal* the heal loop needs — a detailed `GateReject` (`stage`/`message`/`location`/`span`/`ruleId`) and the `heal-hook.ts` seam — and guarantees every retry re-passes the same gate and exhaustion routes to `safe-fallback`. The **heal-loop controller**, the **re-prompt/error-feedback templating**, the **temperature/model escalation**, and the **retry-budget bound (N≈3)** live in feature `029`, which *orchestrates* this hook (its CON-001) and never disables or widens the gate.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §9.3/§9.4/§58/§76.5/Appendix F/Appendix L):

1. **Gate is a precondition, not a score** — encode the gate so *nothing* reaches the `Transformer` until it passes, on every tier (§58: "nothing executes until policy clears"; §9.1: "a hard gate, not a score"). Decision: a `PolicyGate` seam called between Validate and Compile; reject → `safe-fallback`.
2. **Reuse the Oxc AST for static analysis** — parse with `oxc-parser` (the same compiler family that later transpiles) rather than a second toolchain. Decision: one toolchain (§9.3; Appendix L.1). Alternative rejected: ESLint/Babel (the doc rejects browser-Babel, §4).
3. **Three ordered profiles with a shared floor** — `strict` ⊃ `balanced` ⊃ `trusted` for banned-pattern/allowlist/budget tightness (§58; FR-003). Carries the `[NEEDS CLARIFICATION]` on which guarantees are the **absolute floor** even `trusted` cannot drop below (candidate floor: no-iframe, inert-HTML default, SRI-pinning).
4. **Banned-pattern set verbatim from §58** — `eval`, `new Function`, raw `fetch`, cookie/storage/`process` access, as static rejecters (FR-004). Decision: exact set from §58, extensible per profile.
5. **Module + network allowlists per profile** — imports checked statically; network hosts checked statically **and** enforced at runtime via the CSP-locked `connect-src` + the Worker's connect-allowlist (§9.4). Carries the `[NEEDS CLARIFICATION]` on the exact static-vs-runtime split.
6. **Budgets as gate inputs** — `max imports`, `max execution time`, `max node count` from §58; plus the per-client/per-route **spend** caps from §76.5 that degrade to cheap-tier (FR-007/020). Decision: code-budgets enforced in the gate; spend-budgets read from the runtime budget subsystem.
7. **Supply-chain: resolve-then-freeze → SRI manifest** — auto-resolve latest acceptable, freeze, pin each dep by SRI hash into a reviewable manifest; fetched-content hash mismatch → reject (§58; FR-008/009; NFR-005). Carries the `[NEEDS CLARIFICATION]` on re-gating when deps are re-resolved.
8. **No-iframe delivery: server exec → inert HTML + Solid islands** — the default ships already-rendered markup + serialized state; generated code never reaches the client as script (§9.4; FR-011/012). Decision: Solid signal islands as the declarative interactivity surface.
9. **Hardening stack as defense-in-depth** — strict CSP (nonces) + `require-trusted-types-for 'script'` + Shadow DOM on **every** browser response; removing any layer MUST NOT silently pass (§9.4; FR-013/014; NFR-004).
10. **Worker, never iframe; QuickJS-WASM for highest assurance** — the only client-eval path is a capability-stripped Worker; QuickJS-in-WASM inside it for the highest-assurance case; ShadowRealm explicitly deferred (not shipping); iframe forbidden (§9.4; FR-015/016/017). Carries the `[NEEDS CLARIFICATION]` on the QuickJS-WASM-vs-plain-Worker selection rule.
11. **Generated code is untrusted; the framework owns the trust boundary** — no ambient authority, no escape/capability access (§9.3/§9.4; Appendix F; FR-018).
12. **Reject → observable event + safe fallback** — every rejection and every budget-cap breach is a traced event; the visitor still gets a usable cheap-tier page (§76.5; FR-010/019/020).
13. **Browser baseline / graceful degradation** — behaviour when Trusted Types or Shadow DOM is unavailable. Carries the `[NEEDS CLARIFICATION]` (§9.4 says "now cross-browser" but states no baseline/fallback policy).
14. **Profile selection authority** — who sets the active profile per route/deployment (operator-only vs. model-selectable). Carries the `[NEEDS CLARIFICATION]` (§58 names the profiles but not who chooses; cf. `ever.yml` `render.profile` per §65.3).
15. **v2 — The gate decides placement, over the same cleared artifact** — add an `ExecutionPlacement` slot to `GateResult.Pass` and `clientExecution`/`allowedExecutionProfiles` to `SafetyProfile`; the gate-side default is `deny → server-edge` (§58/§58.2). Decision: this feature owns the placement *contract* + the deny default; the placement ladder, capability detection, and the three sandbox seams are feature `026-client-execution-tier` (which extends this gate). Alternative rejected: a separate placement service that re-decides safety (rejected — would fork the gate; §9.4 "placement is a policy choice, not a fork").
16. **v2 — The gate is the self-healing loop's failure signal** — put the exact reject detail (`stage`/`message`/`location`/`span`/`ruleId`) on `GateReject` and expose a `heal-hook` seam; retries re-pass the same gate; exhaustion routes to the existing safe fallback (§9.3, §9 "Validate, then repair, then fall back"). Decision: `016` owns the signal + the same-gate-on-retry invariant; the loop controller, escalation, and retry budget (N≈3) are feature `029-self-healing-codegen`. Alternative rejected: a boolean pass/fail with no detail (rejected — the loop would re-prompt blind; §9.3 requires "the exact compiler/validator error").

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section. The six doc gaps are recorded as open clarifications, not decisions; the two v2 entries (15–16) record the gate-contract additions and their boundaries with features `026`/`029`.

## Phase 1 — Design

- **`data-model.md`** — the spec's Key Entities as TS-ish interfaces: `PolicyGate`, `SafetyProfile` (+ the per-profile `RuleBundle`), `BannedPatternSet`, `ModuleAllowlist`, `NetworkAllowlist`, `Budget` (code ceilings + spend caps), `SriManifest` (+ `PinnedDep`), `GateResult` (`Pass{manifest}` | `Reject{reason,code}`), `GateEvent`, `InertHtmlIsland`, `HardeningStack` (CSP/TrustedTypes/ShadowDom config), `WorkerSandbox` (capabilities + channels), `SafeFallback`. Validation rules: profiles ordered by strictness with a shared absolute floor; every dep has a verified SRI digest; reject is total (no partial execution); gate runs before compile; an iframe is never a valid isolation value.
- **`contracts/`**:
  - `policy-gate.ts` — the typed `PolicyGate` contract + `GateResult`/`SafetyProfile`/`SriManifest` (commented to the FRs; the seam any adapter satisfies).
  - `safety-profile.schema.md` — a Standard-Schema (Zod-shaped) sketch of the three profiles and their rule bundles, showing `strict ⊇ balanced ⊇ trusted` and the shared floor.
  - `sri-manifest.schema.md` — the reviewable manifest format: resolve-then-freeze, `{name, version, integrity}` per dep, hash-mismatch rejection rule.
  - `hardening.contract.md` — the CSP + Trusted-Types + Shadow-DOM invariants every browser response MUST satisfy (the defense-in-depth assertions).
  - `worker-sandbox.contract.md` — the Worker capability contract (no DOM/cookies; restricted connect + message allow-lists; the optional QuickJS-WASM tier; iframe explicitly excluded).
- **`quickstart.md`** — how a developer exercises the feature once built: feed the gate a snippet using `eval`/raw `fetch`/an off-allowlist import/an over-budget tree and watch each get rejected with a safe fallback served and a `GateEvent` recorded; feed a clean snippet and inspect the produced SRI manifest; tamper a pinned dep's content and watch the hash mismatch reject it; load a served response and assert the CSP header, the Trusted-Types requirement, and the Shadow-DOM boundary; run a snippet's dynamic logic in the Worker and confirm no DOM/cookie access and an iframe-free isolation boundary; switch the route's profile from `trusted` to `strict` and watch the tighter rules bite.

## Complexity & Risks

- **The gate is the single safety boundary — it MUST be unbypassable.** NFR-002: no tier or path may reach the `Transformer` without clearing the gate. Risk: a future code path (e.g. the deferred browser-materializer, or the `.ever/kit/effects.js` escape hatch, §58.1) compiles/executes around it. Mitigation: the gate is a precondition *hook* the runtime calls, not an optional stage; escape-hatch JS (§58.1) is routed through the same gate (NFR-008: "the escape hatch MUST NOT bypass the gate's guarantees").
- **Static analysis is necessary but not sufficient.** Code can pass static checks and only attempt a banned action at runtime. Mitigation: layered enforcement — the CSP-locked `connect-src` and the Worker capability strip enforce hosts/capabilities **at execution time** too (NFR-004). The *exact* static-vs-runtime division is a doc gap (`[NEEDS CLARIFICATION]`).
- **Defense-in-depth must not collapse to one control.** NFR-004: removing CSP **or** Trusted Types **or** Shadow DOM **or** server-side execution **or** Worker-only-eval MUST NOT silently pass the gate. Mitigation: the hardening contract asserts all layers present per response; a missing layer is a gate failure, not a warning.
- **Supply-chain drift.** A re-resolved dependency whose upstream content changed must reject on SRI mismatch, never silently accept new content (FR-009, Edge case). Mitigation: freeze-by-hash; verify fetched content against the pinned digest every fetch. Open: whether a cached, previously-gated artifact must be **re-gated** when its deps are re-resolved (`[NEEDS CLARIFICATION]`, NFR-003).
- **No-iframe is absolute and constitutional.** NFR-001 / Principle 6: any design that introduces an iframe for isolation is rejected outright — including the tempting "just use a sandboxed iframe for the Worker host." Mitigation: the Worker (optionally QuickJS-WASM) is the *only* sanctioned eval boundary; the contracts make an iframe an invalid isolation value by type.
- **v2 — Two features extend this gate; neither may fork it.** Feature `026-client-execution-tier` adds the placement *decision logic* + sandbox seams on top of the placement *contract* this feature owns; feature `029-self-healing-codegen` adds the heal-loop *controller* on top of the reject-detail *signal* this feature owns. Risk: an extension re-decides safety (placement re-running banned-pattern checks) or opens a bypass (a retry skipping the gate, a client placement of un-cleared output). Mitigation: the contract puts placement on the *result* and the policy fields on the *profile*, with `clientExecution` defaulting to `deny`; the heal-hook re-enters the *same* `pre-compile-gate` so every retry re-clears the gate (FR-026) and exhaustion uses the *same* safe fallback (FR-027). The `026`/`029` CON-001 boundaries make "extends, never forks" a hard requirement, mirrored here.
- **Six genuine doc gaps (carried as `[NEEDS CLARIFICATION]`):**
  - *Static vs. runtime enforcement extent* for network hosts and capabilities (§9.4 names both static analysis and a CSP-locked `connect-src` but not the precise split).
  - *QuickJS-WASM selection rule* — when the highest-assurance interpreter is required vs. when the plain capability-stripped Worker suffices (§9.4 says "for the highest assurance" with no rule).
  - *Browser baseline / graceful degradation* when Trusted Types or Shadow DOM is unavailable (§9.4 says "now cross-browser" but states no baseline).
  - *Absolute floor under `trusted`* — which guarantees (no-iframe? inert-HTML default? SRI-pinning?) are invariant across all three profiles (§58 orders the profiles but names no floor).
  - *Re-gating on dep re-resolution* — whether the freeze makes re-gating unnecessary on the hot path or a re-resolve forces a re-gate (NFR-003).
  - *Profile-selection authority* — operator-only vs. model-selectable per route/deployment (§58 names profiles, not who picks).

## Progress

- [x] Spec read; every FR/NFR traced to a design-doc anchor (§9.3, §9.4, §58, §76.5, Appendix F, Appendix L) or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 14 decisions recorded with rationale + alternatives; 6 gaps logged *(plus the v2 entries 15–16)*
- [x] Constitution Check passed (Principle 6 fulfilled by construction; P1/P4/P8/P9/P11 honored; no unjustified violation)
- [x] `PolicyGate` seam defined in `@ever-zero/core` (types only — no Oxc, no Zod-as-hard-dependency) *(minimal stable subset in `packages/core/src/policy/gate.ts`; full surface in the kit)*
- [x] Default gate: banned-pattern engine + resolve-then-freeze SRI pinning; browser-Babel/Preact/client-exec rejected *(ships in `@ever-zero/kit-html` `src/policy/`, not a standalone `@ever-zero/plugin-policy-gate`)*
- [x] Gate is a precondition between Validate and Compile — no path reaches the `Transformer` without clearing it (NFR-002) *(realized as the `policyGate` stage inside the heal-loop attempt pipeline, `runtime/src/tiers/synthesis/attempt.ts`)*
- [x] Three ordered profiles (`strict ⊇ balanced ⊇ trusted`) with the absolute floor identified *(`profiles.ts` + `assertMonotone`; floor = `noIframeEver`/`inertHtmlDefault`/`sriPinningRequired`)*
- [x] Banned patterns, module allowlist, network allowlist, code-budgets each independently rejecting + testable (adversarial corpus) *(`analyze.ts` + `kit-html.test.ts`)*
- [x] SRI manifest is a reviewable artifact; hash mismatch rejects; never committed to the data repo (out-of-repo code cache) *(`sri.ts`)*
- [~] Every browser response carries strict CSP + Trusted Types + Shadow DOM; missing any layer fails the gate (defense-in-depth) *(PARTIAL: inert-island default + MCP-Apps/grounding-derived CSP ship; a first-party human-render CSP/Trusted-Types response-header builder is a follow-up — see spec "Known gaps")*
- [~] Worker-only client-eval (optionally QuickJS-WASM); iframe is an invalid isolation value by type *(typed `ClientSandbox`/`ClientBoundary` seam ships; iframe unrepresentable by type; concrete runtime Worker host is a 026-owned plugin, not yet a shipped client-eval host)*
- [x] Reject / budget-cap breach → safe cheap-tier fallback + a traced `GateEvent` (denial-of-wallet backstop) *(`gate.ts` `GateEventSink`; `tiers/synthesis/fallback.ts`)*
- [x] **v2:** placement carried (`server-edge`/`server-sandbox`/`client`) + the profile carries `clientExecution` (default `deny`) + `allowedExecutionProfiles`; placement decided after the gate clears, never around it; boundary with feature `026` stated *(shipped as `PlacementDecision` over a `GatePass`, not a `GatePass` field — see FR-021 shipped-shape note)*
- [x] **v2:** the heal-loop detail (`stage`/`location`/`span`/`ruleId`) is carried; retries re-pass the same gate; exhaustion → safe fallback; boundary with feature `029` stated *(shipped as the `CompileError` type owned by 029, mapped from a validate-stage `GateReject` — see FR-025 shipped-shape note)*
- [ ] Six `[NEEDS CLARIFICATION]` items routed to Governance before implementation *(carried in `research.md` D3/D5/D7/D9/D13/D14 + the placement/heal cross-feature items; still open)*
