# Tasks: Governed client-side execution tier

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **placement axis** over the policy gate (`016-policy-gate`). Contract additions in
> `@ever-zero/core` (`placement.ts`, the `SafetyProfile` placement delta, the sandbox seams), the
> placement **decision** in `@ever-zero/runtime` (`placement/`), and three backend plugins
> (`@ever-zero/plugin-sandbox-vercel`, `@ever-zero/plugin-client-sandbox`, `@ever-zero/plugin-client-detect`).
> The gate itself (`016`), the render IR (`004`), the request lifecycle/tiers (`003`), and the
> in-browser `AgentProvider` adapter (`007`/§34) are out of scope and live in other features.
>
> **Conventions:** tasks are numbered T001…; a `[P]` suffix marks a task that can run in parallel
> with its siblings (different files, no shared state); every task names the concrete file path it
> touches. Order is dependency-aware: Setup → Tests-first (TDD, written red) → Core → Integration →
> Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* before its Phase C
> implementation begins. Phase C makes them green.

---

> **Status legend (added during the 2026-06 docs↔code alignment pass):** `[x]` = shipped & verified
> in code; `[~]` = partially shipped (note explains the gap); unmarked = not yet started. No task was
> removed; new work discovered against the implementation is appended as T033–T037.

## Phase A — Setup

- **T001** [x] Extend `@ever-zero/core`'s policy contract exports at `packages/core/src/policy/placement.ts` (new) and wire it into `packages/core/src/policy/index.ts` — re-export the placement types from `contracts/placement.ts` (ExecutionPlacement, ClientBoundary, PlacementProfile, PlacementDecision, ClientRuntimeCapabilities, ServerSandbox, ClientSandbox, PlacementEvent). NO vendor dependency (CON-001, Constitution P8). *(Done: `placement.ts`/`profile.ts`/`runtime-capabilities.ts`/`sandbox.ts` present and re-exported from `policy/index.ts`; also exports `ClientModelTier` + conformance constants/guards — see T034.)*

- **T002** [x] [P] Extend the `SafetyProfile` type in `packages/core/src/policy/profile.ts` with the placement delta (`clientExecution`, `allowedExecutionProfiles`, `placementFloor`) per `contracts/safety-profile.placement.ts` — an EXTENSION, not a fork; the 016 banned/allowlist/budget/SRI fields are untouched (CON-001, §58, FR-010/011). *(Done: `SafetyProfilePlacementDelta`, `PlacementSafetyProfile`, `PlacementFloor`, `PLACEMENT_FLOOR`, `EXECUTION_PROFILE_NAMES` present.)*

- **T003** [x] [P] Create the `@ever-zero/runtime` placement module scaffolding at `packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts` as typed stubs that throw `not implemented`, so Phase B tests compile and fail. *(Done and implemented — see Phase C; also `contracts.ts` (M0 mirror) + `index.ts` barrel.)*

- **T004** [ ] [P] Create the three backend plugin manifests + stubs: `packages/plugins/sandbox-vercel/`, `packages/plugins/client-sandbox/`, `packages/plugins/client-detect/` — each a `package.json` with the `ever` manifest (`provides` the relevant seam token, `needs` declared), `type: module`, and stub `src/index.ts`. The Vercel plugin's `needs.net` declares the Sandbox API host; no secret value inline (FR-005, §73.2). *(NOT YET: none of the three directories exist under `packages/plugins/`; the seams live in `@ever-zero/core` and the decision logic in `@ever-zero/runtime`/`@ever-zero/kit-html`. Still the main remaining build-out — blocks T023/T024/T025.)*

- **T005** [~] [P] Add the shared placement test fixtures under `packages/runtime/test/fixtures/` — a `GatePass` fixture (cleared output), a `GateReject` fixture, default `strict`/`balanced`/`trusted`/`deny` profiles (with `clientExecution` + `allowedExecutionProfiles`), and several `ClientRuntimeCapabilities` shapes (full, worker-only, no-runtime, no-wasm). Depends on T001/T002 exports. *(Partial: equivalent fixtures are inlined in `packages/runtime/test/placement-decision.test.ts` and `packages/core/test/placement.test.ts` (`FULL_CAPS`/`NO_CLIENT_RUNTIME`, `profile()` factories, `asGatePass`) rather than a shared `fixtures/` dir; extract to a shared fixtures module when convenient.)*

---

## Phase B — Tests first (written to FAIL before impl, TDD)

- **T006** [~] [P] Write `packages/runtime/test/placement-gate-order.test.ts` — `decide(...)` accepts only a `GatePass`; a `GateReject`/raw input MUST fail `tsc --noEmit` (`// @ts-expect-error`), and there is no runtime path that places un-cleared output (FR-002, NFR-002, quickstart §1). Must fail. *(Covered: `packages/runtime/test/placement-decision.test.ts` + `packages/core/test/placement.test.ts` assert decisions carry the cleared `GatePass` and that `isGatePass` narrows a reject; the dedicated `// @ts-expect-error` negative-type file is not split out — consider adding.)*

- **T007** [x] [P] Write `packages/runtime/test/placement-default.test.ts` — a default/`deny` profile with no opt-in yields `{ placement: 'server-edge', reason: 'default-server' | 'denied-by-profile' }` (FR-004, FR-010, acceptance #1, #6, quickstart §2, §8). Must fail. *(Covered in `placement-decision.test.ts` + `placement.test.ts`.)*

- **T008** [x] [P] Write `packages/runtime/test/placement-server-sandbox.test.ts` — a `build-step`/`data-transform`/`eval-harness` job selects `server-sandbox`; the `ServerSandbox.run` opts carry `egressAllow = profile.network.allow` and a `hardTimeoutMs`; a timeout/egress trip returns `{ terminated: true }` (FR-005, acceptance #2, quickstart §3). Must fail. *(Covered: heavy-job→server-sandbox in `placement-decision.test.ts`; the `ServerSandbox.run` egress/timeout/terminated contract in `placement.test.ts` against a fake host.)*

- **T009** [x] [P] Write `packages/runtime/test/placement-client-eligible.test.ts` — opt-in + `clientExecution: 'allow-worker'` + `caps.worker` ⇒ `{ placement: 'client', boundary: 'worker', reason: 'client-eligible' }` (FR-006, FR-008, acceptance #3, quickstart §5). Must fail. *(Covered in both placement tests.)*

- **T010** [~] [P] Write `packages/runtime/test/placement-quickjs.test.ts` — `allow-worker-quickjs` + untrusted code ⇒ `boundary: 'worker-quickjs'`; the resolved `ClientSandbox.quickjs` has `hostFetch: false` and `injectedCapabilities: []` (FR-009, acceptance #5, quickstart §6). Must fail. *(Partial: the `worker-quickjs` boundary selection is covered in both tests; the `ClientSandbox.quickjs` `hostFetch:false`/`injectedCapabilities:[]` shape is asserted against a fake host in `placement.test.ts`; the real browser-context QuickJS assertion awaits T014.)*

- **T011** [~] [P] Write `packages/runtime/test/placement-fallback.test.ts` — no runtime detected ⇒ `server-edge` + `reason: 'no-runtime-detected'`; `profile-not-allowlisted` ⇒ `server-edge`; **`caps.trustedTypesEnforced === false` on an opted-in client-eligible request ⇒ `server-edge` + `reason: 'trusted-types-unenforceable'` (the spec-target server-fallback default)**; each emits a `PlacementEvent { resolvedTo: 'server-edge' }` and the visitor still gets a page (FR-006, FR-011, FR-012, FR-016, FR-021, acceptance #4, #7, #8, #12, quickstart §7, §7b, §8). Must fail. *(Partial: no-runtime / not-allowlisted / deny fallbacks + `PlacementEvent` emission ARE covered in `placement-decision.test.ts`. The **`trusted-types-unenforceable` server-fallback case is NOT yet tested** because the code default has not been flipped — gated on T033. Add the assertion when T033 lands.)*

- **T012** [x] [P] Write `packages/runtime/test/placement-ladder.test.ts` — `worker-quickjs`-required output on a device that can only provide a plain Worker falls to `server-edge` (`reason: 'capability-unavailable'`), NEVER to `boundary: 'worker'` — the ladder never downgrades isolation (FR-015, edge case, quickstart §9). Must fail. *(Covered: `resolveBoundary('allow-worker-quickjs', workerless)` ⇒ `fall-to-server` in `placement-decision.test.ts`.)*

- **T013** [ ] [P] Write `packages/runtime/test/placement-determinism.test.ts` — projecting the same `(intent, data-version, seed)` IR yields identical output on `server-edge` and `client` (FR-019, NFR-003, acceptance #13, quickstart §11). Must fail. *(Not yet: placement carries `cleared` unchanged across placements (proven structurally), but the projection-equality assertion is owned by the projection layer (004/012) and is currently an `it.todo` in `placement.test.ts`.)*

- **T014** [ ] [P] Write `packages/plugins/client-sandbox/test/boundary.browser.test.ts` (headless-browser context) — a plain Worker exposes no `document`/`cookie`; a `worker-quickjs` guest cannot reach `fetch`/`document.cookie` (no such global); no code path constructs an `<iframe>`; `hardening.trustedTypes === 'chromium-enforced-only'` (FR-008, FR-009, FR-013, FR-017, acceptance #5, #8, #10, client-sandbox contract). Must fail. *(Not yet: blocked on T004/T024 — the `client-sandbox` plugin does not exist. The type-level shape is asserted in `placement.test.ts`.)*

- **T015** [ ] [P] Write `packages/plugins/client-sandbox/test/no-browser-transpile.test.ts` — `ClientSandbox.execute` accepts cleared/already-compiled output but rejects an in-browser-transpile / runtime-npm (JSPM) / Preact path (FR-018, CON-002, edge case). Must fail. *(Not yet: blocked on T004/T024.)*

- **T016** [~] [P] Write `packages/core/test/profile-placement.test.ts` validating fixtures against `contracts/placement-policy.schema.json` and the `PlacementProfile` invariants — every built-in profile defaults `clientExecution: 'deny'`; no `allowedExecutionProfiles` names an iframe profile; `placementFloor` is identical+true across strict/balanced/trusted (FR-010, FR-017, edge case "over-trust", safety-profile contract). Must fail. *(Partial: the profile/floor/no-iframe invariants ARE covered in `packages/core/test/placement.test.ts` (default-deny, identical floor across profiles, no iframe representable). The JSON-Schema validation of `placement-policy.schema.json` is not yet wired into a test — add it.)*

---

## Phase C — Core implementation

- **T017** [x] Implement the placement contract types in `packages/core/src/policy/placement.ts` per `contracts/placement.ts` — `ExecutionPlacement`, `ClientBoundary`, `PlacementProfile`, `PlacementDecision`, `PlacementReason`, `ClientRuntimeCapabilities`, `ClientRuntimeDetector`, `ServerSandbox`, `ClientSandbox`, `PlacementEvent`, `PlacementDecider`. Makes T006's type-level checks resolvable. Depends on T001. *(Done; also adds `ClientModelTier`, `PlacementOptIn`, `PlacementRequest` and conformance constants/guards — T034.)*

- **T018** [x] Implement the `SafetyProfile` placement delta in `packages/core/src/policy/profile.ts` + the `PlacementFloor` per `contracts/safety-profile.placement.ts` (FR-010/011/015/017). Makes T016 green. Depends on T002, T017. *(Done.)*

- **T019** [x] Implement the placement ladder in `packages/runtime/src/placement/ladder.ts` — most-trusted-first selection that only escalates the client boundary or falls to `server-edge`; never downgrades isolation (FR-015). Makes T012 green. Depends on T017. *(Done: `resolveBoundary` + `requiredBoundary`.)*

- **T020** [x] Implement capability-detection wiring in `packages/runtime/src/placement/detect.ts` — consume the `ClientRuntimeDetector` seam; mark a request client-eligible from Worker/WebGPU/WebLLM/PromptApi/TrustedTypes signals (FR-007). Depends on T017. *(Done: `detectClientEligibility` + `classify` + `NO_CLIENT_RUNTIME`.)*

- **T021** [~] Implement the downgrade/fallback path in `packages/runtime/src/placement/fallback.ts` — resolve to `server-edge` and emit a `PlacementEvent` on deny / not-allowlisted / no-runtime / capability-unavailable / trusted-types-unenforceable (FR-012, FR-016). Makes T011 green. Depends on T017. *(Partial: `fallbackToServer` + `isRefusal` resolve to `server-edge` and emit a `PlacementEvent` for deny / not-allowlisted / no-runtime / capability-unavailable. The `trusted-types-unenforceable` reason is supported by the type but `decide()` never invokes the fallback for it — gated on T033.)*

- **T022** [~] Implement the decision in `packages/runtime/src/placement/decide.ts` (`PlacementDecider.decide`) — accept only a `GatePass`; default `server-edge`; route heavy jobs to `server-sandbox`; select `client` only when `clientExecution !== 'deny'` ∧ required profile ∈ `allowedExecutionProfiles` ∧ a runtime is detected ∧ **`caps.trustedTypesEnforced` (the spec-target server-fallback default for Trusted-Types-unenforceable, FR-021) unless the route explicitly opts out**; delegate to the ladder + fallback (FR-001/002/003/004/006/010/011/021). Makes T006, T007, T008, T009, T010, T013 green. Depends on T019, T020, T021. *(Partial: all clauses implemented in `decide()` (exported package-root as `decidePlacement`) EXCEPT the `caps.trustedTypesEnforced` guard — that branch is a `TODO(NEEDS-CLARIFICATION)` and currently proceeds to `client`. Completing the FR-021 clause is **T033**.)*

- **T023** [ ] [P] Implement `@ever-zero/plugin-sandbox-vercel` in `packages/plugins/sandbox-vercel/src/index.ts` — `ServerSandbox` over `@vercel/sandbox`: ephemeral Firecracker microVM, egress firewall = `egressAllow`, hard timeout, teardown; report `{ terminated }` on timeout/egress trip (FR-005, server-sandbox contract). Makes T008's run assertions green. Depends on T017. *(Not yet: plugin directory absent — see T004. The decision already routes jobs to `server-sandbox`; only the concrete backend is missing.)*

- **T024** [ ] Implement `@ever-zero/plugin-client-sandbox` in `packages/plugins/client-sandbox/src/{worker,quickjs,ses,harden}.ts` — the capability-stripped Worker (no DOM/cookies, CSP-locked connect-src), QuickJS-in-WASM with ZERO injected host capabilities (no host fetch), SES `lockdown()` Compartment, and CSP-nonce + Trusted-Types + Shadow-DOM hardening as `chromium-enforced-only` defense-in-depth; `execute` accepts only cleared/already-compiled output, never an in-browser transpile/JSPM/Preact path (FR-008/009/013/017/018, client-sandbox contract). Makes T014, T015 green. Depends on T017. *(Not yet: plugin directory absent — see T004.)*

- **T025** [ ] [P] Implement `@ever-zero/plugin-client-detect` in `packages/plugins/client-detect/src/index.ts` — the `ClientRuntimeDetector`: Worker / WebGPU / WebLLM / Prompt API / Trusted-Types probes, re-detected per render (FR-007, edge case "runtime disappears mid-session"). Depends on T017. *(Not yet: plugin directory absent — see T004. The `ClientRuntimeDetector` seam + `@ever-zero/runtime` `detect.ts` consumer exist; only the concrete probe plugin is missing.)*

---

## Phase D — Integration

- **T026** [ ] Wire the placement decision into the request pipeline seam exposed by `003-runtime-lifecycle` — after the `016` gate clears, hand the `GatePass` + active `PlacementProfile` + detected caps to `decide(...)` and route to the resolved place; the client model path (Tier-2) rides the same boundary while Tier-3 stays server-side (FR-002, FR-014, §60). Updates `packages/runtime/src/placement/decide.ts` call site; no gate re-implementation. *(Not yet confirmed wired into the live pipeline; `decide`/`decidePlacement` is exported and callable. Verify the pipeline call site during T026.)*

- **T027** [ ] Wire the `ever.yml` placement opt-in reader — parse the `execution` selection surface (`contracts/placement-policy.schema.json`) into a `PlacementRequest.optIn`, declarative only, Agent-editable, validated against the JSON Schema (FR-020, Constitution P1). Touches the config-selection reader (`packages/kernel` select surface) + `packages/runtime/src/placement/`. *(Not yet: the `PlacementOptIn`/`PlacementRequest` shapes exist; the ever.yml reader + JSON-Schema validation are not yet wired.)*

- **T028** [~] Wire `PlacementEvent` emission into the observability sink (`013`/`017` seam) so downgrades/refusals are traced for review (FR-016). Updates `packages/runtime/src/placement/fallback.ts` to emit through the observability point. *(Partial: `fallbackToServer` accepts a `PlacementEventSink` and `createPlacementDecider` binds it; routing that sink to the real `013`/`017` observability point is the remaining wiring.)*

---

## Phase E — Polish

- **T029** [~] [P] Add the placement-floor guard test `packages/runtime/test/placement-floor.test.ts` — assert no placement opens a path around the gate, no iframe is ever a boundary, and `trusted` keeps the full floor (FR-002/015/017, NFR-001/002, edge case "over-trust"). Cross-feature stub to `016-policy-gate`. *(Partial: the floor flags + no-iframe-representable + identical-floor-across-profiles assertions exist in `placement-decision.test.ts` and `placement.test.ts`; the dedicated `placement-floor.test.ts` file is not split out.)*

- **T030** [ ] [P] Author `packages/plugins/client-sandbox/README.md` and a placement section in the runtime README from `quickstart.md` — the boundary ladder, the no-host-capability rule, the no-iframe/no-browser-transpile invariants (FR-008/009/017/018). Docs-only. *(Not yet: blocked on the `client-sandbox` plugin existing — T004/T024.)*

- **T031** [~] [P] Record the **four** remaining open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — server-sandbox provider abstraction (`sandbox-vercel`), default profile for a client-eligible route (`profile.ts`), default untrusted-client boundary QuickJS-vs-SES (`client-sandbox`), and the `ever.yml` key shape (`placement-policy` reader) — each linked to research.md "Open items routed to Governance". **Correction (2026-06):** the Trusted-Types-unenforceable fallback is settled **in the spec** (default server-fallback, FR-021) but is **NOT yet implemented as the code default** — T033 carries that work, and the stale `[NEEDS CLARIFICATION]`/TODO markers for it still in `@ever-zero/core` `placement.ts`/`sandbox.ts`, `@ever-zero/kit-html` `placement.ts` should be re-pointed at FR-021 (not left as open clarifications). *(Partial: the four open-clarification TODOs are present at their sites in `@ever-zero/core` `profile.ts`/`sandbox.ts`, `@ever-zero/runtime` `contracts.ts`, and the schema.)*

- **T032** [x] [P] Final no-vendor-in-core audit — assert `@ever-zero/core`'s placement contracts import no `@vercel/sandbox`, `quickjs-emscripten`, or `ses`; those live only in `packages/plugins/*` (CON-001, NFR-005, Constitution P8). *(Verified by inspection: `@ever-zero/core` `policy/*` and `@ever-zero/runtime` `placement/*` carry no vendor imports; a standing assertion test would lock it in.)*

---

## Phase F — Alignment follow-ups (added 2026-06 from the docs↔code pass; nothing removed)

- **T033** Realize FR-021's **server-fallback-by-default** for Trusted-Types-unenforceable (the spec target the code has not yet flipped). (a) In `@ever-zero/runtime` `packages/runtime/src/placement/decide.ts`, replace the `TODO(NEEDS-CLARIFICATION)` with a guard: when the request is otherwise client-eligible but `caps.trustedTypesEnforced === false` and the route did not explicitly opt out, return `fallbackToServer(cleared, 'trusted-types-unenforceable', req, emit)`. (b) In `@ever-zero/kit-html` `src/policy/placement.ts`, flip `PlacementOptions.fallbackWhenTrustedTypesUnenforceable` to default `true` (or invert to an opt-out flag), keeping per-route operator relaxation. (c) Re-point the stale `[NEEDS CLARIFICATION]`/TODO markers for this item to FR-021 across `@ever-zero/core` `placement.ts`/`sandbox.ts`, `@ever-zero/runtime` `contracts.ts`/`decide.ts`, and `@ever-zero/kit-html` `placement.ts`. (d) Add the missing test (extends T011): `caps.trustedTypesEnforced === false` on an opted-in client-eligible request ⇒ `server-edge` + `reason: 'trusted-types-unenforceable'` + a `PlacementEvent`; and convert the `it.todo` in `packages/core/test/placement.test.ts` into a real assertion. (FR-021, FR-013, acceptance #8, research "Known gaps".)

- **T034** [P] Document/lock the additive **conformance constants & guards** shipped in `@ever-zero/core` (FR-025): `EXECUTION_PLACEMENTS`, `CLIENT_BOUNDARIES`, `EXECUTION_PROFILE_NAMES`, `PLACEMENT_FLOOR`, `isClientPlacement`, `isWellFormedPlacement`, `supportsClientExecution`, `supportsClientModel`, plus `ClientModelTier`. Add a small conformance test that the constants are exhaustive vs the unions and that `isWellFormedPlacement` enforces boundary-iff-client (FR-008).

- **T035** [P] Consolidate the **M0 contract mirror**: collapse `packages/runtime/src/placement/contracts.ts` onto `export type { … } from '@ever-zero/core/policy'` once `@ever-zero/core` publishes the `policy` subpath, with no call-site change (its own `TODO(M0)`; NFR-008, D10). Unify `requiredProfile` (GatePass) vs `requiredExecutionProfile` (kit-html request) on one location (FR-023).

- **T036** [P] Add the **JSON-Schema validation test** for `contracts/placement-policy.schema.json` (completes T016): assert the three examples validate, that an iframe profile is rejected, and that `allow-worker-quickjs` requires `sandbox-worker` in `allowedExecutionProfiles` (FR-009/011/017, FR-020).

- **T037** [P] Add a **standing no-vendor audit test** (locks T032) and a **three-surface structural-equivalence** check that `@ever-zero/core` `policy/*`, `@ever-zero/runtime` `placement/contracts.ts`, and `@ever-zero/kit-html` `policy/placement.ts` keep the same union/field shapes (NFR-008, D10), so they cannot silently drift.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede Phase B/C. T005 (fixtures) depends on T001/T002 exports.
- **TDD ordering:** every Phase B test (T006–T016) is authored red before its Phase C counterpart — T006/T007/T009/T010/T013→T022, T008→{T022,T023}, T011→{T021,T022}, T012→T019, T014/T015→T024, T016→T018.
- **Core chain:** T017 (contracts) blocks T018–T025. T019 (ladder) + T020 (detect) + T021 (fallback) block T022 (decide). T023/T024/T025 (backends) depend on T017 and converge with T022 at integration.
- **Integration after core:** T026–T028 depend on T022 + the backends (T023–T025).
- **Polish last:** T029–T032 depend on a green Phase C/D.
- **Alignment follow-ups (Phase F):** T033 depends on T021/T022 (extends the fallback + decide) and unblocks the T011 trusted-types assertion. T034/T036/T037 depend on T017/T018. T035 depends on `@ever-zero/core` publishing the `policy` subpath. T030 depends on T004/T024 (the `client-sandbox` plugin existing). T004 (the three backend plugins) is the gate for T014/T015/T023/T024/T025/T030.

## Parallel Execution Examples

**Batch 1 — Setup (after T001/T002):**
```
T003 [P]  runtime/src/placement/* stubs
T004 [P]  three backend plugin scaffolds
T005 [P]  placement test fixtures
```

**Batch 2 — Tests-first, written red (after T003–T005):**
```
T006 [P]  placement-gate-order.test.ts
T007 [P]  placement-default.test.ts
T008 [P]  placement-server-sandbox.test.ts
T009 [P]  placement-client-eligible.test.ts
T010 [P]  placement-quickjs.test.ts
T011 [P]  placement-fallback.test.ts
T012 [P]  placement-ladder.test.ts
T013 [P]  placement-determinism.test.ts
T014 [P]  client-sandbox boundary.browser.test.ts
T015 [P]  client-sandbox no-browser-transpile.test.ts
T016 [P]  core profile-placement.test.ts
```

**Batch 3 — Independent backends (after T017):**
```
T023 [P]  @ever-zero/plugin-sandbox-vercel
T025 [P]  @ever-zero/plugin-client-detect
```
(T024 client-sandbox touches several files in one plugin; keep it serial within that plugin.)

**Batch 4 — Polish (after Phase C/D green):**
```
T029 [P]  placement-floor guard test
T030 [P]  READMEs
T031 [P]  NEEDS-CLARIFICATION TODOs
T032 [P]  no-vendor-in-core audit
```

**Batch 5 — Alignment follow-ups (Phase F):**
```
T033      FR-021 server-fallback default (runtime guard + kit-html flag flip + tests)  [serial: touches decide.ts]
T034 [P]  conformance constants/guards doc + test
T035 [P]  collapse M0 contract mirror onto @ever-zero/core/policy
T036 [P]  placement-policy.schema.json validation test
T037 [P]  no-vendor + three-surface structural-equivalence tests
```
