# Tasks: Policy gate for generated code; no-iframe interactivity

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

**Feature key**: `016-policy-gate` · **Repo**: `ever` (pnpm workspace, Node ≥ 24, TypeScript 5.7, Vitest)

> Conventions: tasks are numbered `T001`, `T002`, … in execution order. `[P]` marks a task that
> can run in parallel with its siblings — it touches a **different file** and shares **no state**
> with other `[P]` tasks in the same batch. Every task names the concrete file path it touches.
> TDD: Phase B tests are written to **fail** before the Phase C implementation exists.
>
> Packages this feature creates/extends (per plan §Project Structure):
> - `packages/core` — the `PolicyGate` contract slice (`src/policy/`), **types only** (no Oxc/Zod-as-hard-dep). **v2:** + `ExecutionPlacement` + `GateRejectDetail` + the profile's `clientExecution`/`allowedExecutionProfiles` fields.
> - `packages/plugins/policy-gate` — `@ever-zero/plugin-policy-gate`, the DEFAULT gate. **v2:** + `placement/decide-placement.ts` (gate-side default) + reject-detail population in `gate.ts`.
> - `packages/plugins/ui` — (existing) ADD the `hardening/` + `worker-sandbox/` delivery surface.
> - `packages/runtime` — ADD the `pipeline/` pre-compile-gate precondition hook + safe-fallback + budget-degrade. **v2:** + `heal-hook.ts` (the seam feature `029` orchestrates).
>
> **v2 scope note:** This feature owns the placement **contract** (the result slot + profile fields) and the heal-loop **hook** (the typed reject signal + same-gate-on-retry + fallback-on-exhaustion). It does NOT own the placement **decision logic / sandbox seams** (feature `026-client-execution-tier`) or the heal-loop **controller** (feature `029-self-healing-codegen`). Tasks suffixed `a`/`b` (T036a, T036b, T051a, T062a, T067a, T033a–d, T073a) are the v2 additions.
>
> ---
>
> **AS-BUILT PATH MAPPING (read before the tasks below).** The shipped layout consolidated the gate
> into `@ever-zero/kit-html` and split placement/heal into the runtime's existing trees. Every task's
> planned path stays as written (stable IDs), but its **real home** is:
> - `packages/plugins/policy-gate/**` (`@ever-zero/plugin-policy-gate`) → **`packages/plugins/kit-html/src/policy/**`** (no standalone package).
>   - `analyze/{parse,banned-patterns,module-allowlist,network-allowlist,budgets}.ts` → `policy/analyze.ts` (one module; `parse` deferred — source-level scanner, oxc AST = `TODO(M2)`).
>   - `supply-chain/{resolve-freeze,sri,manifest}.ts` → `policy/sri.ts` (one module).
>   - `profiles/{strict,balanced,trusted,schema}.ts` → `policy/profiles.ts` (one module, incl. placement-extended profiles + `assertMonotone`/`assertPlacementInvariants`).
>   - `placement/decide-placement.ts` → `policy/placement.ts` (`createPlacementDecider`).
>   - `gate.ts` → `policy/gate.ts` (`createPolicyGate`).
> - `packages/core/src/policy/{policy-gate,safety-profile,gate-result,execution-placement,gate-reject-detail,sri-manifest,gate-event}.ts` → **`packages/core/src/policy/{gate.ts (minimal subset), profile.ts, placement.ts, runtime-capabilities.ts, sandbox.ts, index.ts}`**. (`gate-reject-detail.ts` → the `CompileError` type owned by 029; `execution-placement.ts` → `placement.ts`/`profile.ts`.)
> - `packages/plugins/ui/src/hardening/**` + `worker-sandbox/**` → **inert islands:** `kit-html/src/renderer/render-html.ts`; **CSP:** `kit-html/src/projection/mcp-apps.ts` + `proto-mcp-apps/src/meta-ui/derive-csp.ts`; **Worker boundary:** typed `ClientSandbox` seam in `core/src/policy/sandbox.ts` + `kit-html/src/policy/placement.ts`. (No `ui/hardening/` dir; human-render CSP/Trusted-Types response-header builder + runtime Worker host are follow-ups — see spec "Known gaps".)
> - `packages/runtime/src/pipeline/{pre-compile-gate,heal-hook,safe-fallback,budget-degrade}.ts` → **`packages/runtime/src/tiers/synthesis/{heal-loop,attempt,fallback,budget,synthesis,feedback,escalation,events,outcome,contracts}.ts`** + **`packages/runtime/src/placement/{decide,ladder,detect,fallback}.ts`**. (The gate-before-execution precondition is the `policyGate.gate(...)` stage inside `tiers/synthesis/attempt.ts`.)
>
> **Status legend below:** `[x]` = shipped/verified in code; `[~]` = partially shipped (note says what remains); `[ ]` = open/follow-up. The plan.md "As-built mapping" table is the authoritative path reconciliation.
>
> **SHIPPED-STATUS SUMMARY (per task range; individual tasks keep their planned text + path, mapped via the as-built note above):**
> - **Setup (T001–T009):** `[~]` — realized via the `@ever-zero/kit-html` consolidation rather than a new `@ever-zero/plugin-policy-gate` package + `ui/hardening` dirs. Core `policy/` slice, kit `policy/` tree, runtime `tiers/synthesis` + `placement` trees, and the Vitest matrix all exist; `oxc-parser` dep deferred (T002, source-level scanner).
> - **Phase B tests (T010–T033, T033a–d):** `[x]` for the gate corpus, profiles, SRI, orchestration, placement, reject-detail, and same-gate-on-retry — all live in `packages/plugins/kit-html/src/__tests__/kit-html.test.ts` (banned/bypass-spelling, module/network allowlist, budgets, monotonicity+floor, SRI compute/verify, total-gate, placement decider incl. default-deny/allowlist/no-runtime downgrades, `CompileError`/`isRepromptable`, heal same-gate-on-retry) + `packages/runtime/test/{self-healing-codegen,placement-decision}.test.ts`. `[~]` for the browser-hardening response harness (T023–T027): inert-island markers + MCP-Apps/grounding CSP are asserted; the human-render CSP/Trusted-Types response-header + runtime Worker-host harnesses (T023/T024/T028/T030 in their literal `ui/` form) are follow-ups.
> - **Phase C impl (T034–T064, T036a/b, T051a, T062a):** `[x]` core types (`core/src/policy/*`), gate analysis (`kit-html/src/policy/analyze.ts`), supply-chain (`sri.ts`), profiles (`profiles.ts`), orchestration (`gate.ts`), placement decider (`placement.ts`), plugin entry (`kit-html-plugin.ts`), heal seam (`engine/heal.ts` + runtime `tiers/synthesis/*`), safe-fallback (`tiers/synthesis/fallback.ts`), budget-degrade (`tiers/synthesis/budget.ts`). `[~]` browser hardening (T054–T057): inert islands ship (`renderer/render-html.ts`); CSP ships via MCP-Apps/grounding; the CSP/Trusted-Types **response-header** builder + Shadow-DOM encapsulator are follow-ups. `[~]` worker-sandbox (T058–T061): the typed `ClientSandbox` seam ships (`core/src/policy/sandbox.ts`, `kit-html/src/policy/placement.ts`); the concrete runtime Worker/QuickJS-WASM/SES host is a 026-owned plugin (follow-up).
> - **Phase D integration (T065–T070, T067a):** `[x]` kernel/runtime wiring of the gate (heal-loop attempt pipeline), placement decision, profile resolution, and `GateEvent` emission. `[~]` T068/T069 (the literal `ui/` hardening + worker wiring) per the hardening/worker follow-ups above.
> - **Phase E polish (T071–T077, T073a):** `[~]`/`[ ]` — quickstart e2e, cache/promotion, edge cases, and the conformance export are exercised within `kit-html.test.ts`/runtime tests; `clarifications.md` (T074) and the two new contract files (T073a) were superseded by in-spec sections — see the notes on those tasks below.

---

## Phase A — Setup  (package.json, tsconfig, deps, scaffolding)

- **T001** `[x]` Create the core policy slice directory and barrel stub: add `packages/core/src/policy/index.ts` (empty barrel) and re-export it from `packages/core/src/index.ts`. Establishes the `@ever-zero/core` `policy/` seam location (plan: contract lives in core, feature-002 pattern). No types yet — those land in Phase C. *(SHIPPED: `packages/core/src/policy/index.ts` is a full barrel re-exporting the gate seam + placement axis; re-exported from `core/src/index.ts`.)*

- **T002** `[~]` `[P]` Scaffold the default gate plugin package: create `packages/plugins/policy-gate/package.json` (`@ever-zero/plugin-policy-gate`, `"type":"module"`, `engines.node>=24`, `scripts.build/test/typecheck`), declaring deps `oxc-parser` (static-analysis AST), `zod` (manifest/profile validation in the adapter only), and `devDependencies` `vitest`; add workspace dep `@ever-zero/core` (types only) and `@ever-zero/kernel`. Path: `packages/plugins/policy-gate/package.json`. *(AS-BUILT: the default gate ships in the existing `@ever-zero/kit-html` package — no standalone `@ever-zero/plugin-policy-gate` was created. `oxc-parser` is deferred (source-level scanner, `TODO(M2)`); `zod` is used for manifest/profile shapes in the kit. Intent met inside `@ever-zero/kit-html`.)*

- **T003** `[P]` Add the plugin's `tsconfig.json` extending `../../../tsconfig.base.json`: `packages/plugins/policy-gate/tsconfig.json`.

- **T004** `[P]` Write the plugin README — the explicit rejections (browser-Babel, Preact, client-side execution, browser-materializer kept on the shelf — §4): `packages/plugins/policy-gate/README.md`.

- **T005** `[P]` Create the plugin source-tree directories as empty `.gitkeep`-bearing folders so paths are real before code lands: `packages/plugins/policy-gate/src/analyze/`, `.../src/supply-chain/`, `.../src/profiles/`. (Single task, one mkdir batch — not parallel-split because it is one filesystem op.)

- **T006** `[P]` Add the `@ever-zero/plugin-policy-gate` workspace package to the test/build matrix: confirm `pnpm-workspace.yaml` already globs `packages/plugins/*` (it does) and add the plugin to root `package.json` if any explicit listing is needed — verify `pnpm -r test` discovers it. Path: `package.json` (root) / `pnpm-workspace.yaml`.

- **T007** `[P]` Extend the existing UI plugin for the delivery surface: add the `hardening/` and `worker-sandbox/` directories under `packages/plugins/ui/src/` (`.gitkeep`), and add `zod` (only if needed for the hardening config shape) + `vitest` devDep to `packages/plugins/ui/package.json`. Paths: `packages/plugins/ui/package.json`, `packages/plugins/ui/src/hardening/`, `packages/plugins/ui/src/worker-sandbox/`.

- **T008** `[P]` Create the runtime `pipeline/` directory for the precondition hook: `packages/runtime/src/pipeline/` (`.gitkeep`); confirm `packages/runtime/package.json` depends on `@ever-zero/core` (types) and on the kernel token resolver. Path: `packages/runtime/src/pipeline/`, `packages/runtime/package.json`.

- **T009** Add a shared Vitest config at the repo root (or per-package) so `pnpm -r test` runs the adversarial corpus + conformance + response/sandbox harnesses uniformly: `vitest.config.ts` (root) and per-package `vitest.config.ts` for `packages/plugins/policy-gate`, `packages/plugins/ui`, `packages/runtime`. (Depends on T002/T007/T008 packages existing.)

---

## Phase B — Tests first  (contract/unit/integration tests written to FAIL before impl — TDD)

> All Phase B tests import the **not-yet-implemented** modules from Phase C and MUST fail (red).
> They encode the spec's Acceptance Scenarios (#1–#12), the contracts' invariants, and the
> quickstart steps verbatim. Each test file is a distinct path → most are `[P]`.

### B1 — Core contract type tests

- **T010** `[P]` Type-level conformance test for the `PolicyGate` seam: assert the contract shapes from `contracts/policy-gate.ts` compile and that `GateResult` is a total `GatePass | GateReject` union, `Untrusted<GeneratedCode>` is the gate input, and an iframe is **not** a representable isolation value. Path: `packages/core/src/policy/__tests__/policy-gate.contract.test-d.ts`.

### B2 — Gate static-analysis adversarial corpus (the "hard gate, not a score" suite, §9.1)

- **T011** `[x]` `[P]` Banned-pattern corpus (Acceptance #2, FR-004): for each of `eval('x')`, `new Function('return 1')`, raw `fetch('https://x')`, `document.cookie`, `localStorage.getItem`, `process.env`, assert `gate(...).ok === false` with `reason === "banned-pattern"`. Path: `packages/plugins/policy-gate/src/analyze/__tests__/banned-patterns.test.ts`. *(SHIPPED in `packages/plugins/kit-html/src/__tests__/kit-html.test.ts` — the "createPolicyGate (total gate)" + banned-pattern + bypass-spelling describes; reject emits a `policy-reject` event with no manifest.)*

- **T012** `[P]` Module-allowlist corpus (Acceptance #3, FR-005): an `import x from "not-on-allowlist"` rejects with `reason === "module-not-allowed"`; an allowed import passes the import check. Path: `packages/plugins/policy-gate/src/analyze/__tests__/module-allowlist.test.ts`.

- **T013** `[P]` Network-allowlist corpus (Acceptance #4, FR-006): a connect to an off-allowlist host rejects (`reason === "network-not-allowed"`) statically when detectable; document the static-vs-runtime split as `[NEEDS CLARIFICATION #1]`. Path: `packages/plugins/policy-gate/src/analyze/__tests__/network-allowlist.test.ts`.

- **T014** `[P]` Budget corpus (Acceptance #5, FR-007): over-`maxImports`, over-`maxNodeCount`, and over-`maxExecutionMs` snippets each reject with `reason === "budget-exceeded"`. Path: `packages/plugins/policy-gate/src/analyze/__tests__/budgets.test.ts`.

- **T015** `[P]` Oxc-parser AST-walk unit test: assert `parse(source)` yields the AST the banned/allowlist/node-count checks walk, and that the gate parses with the **same compiler family** the `Transformer` later uses (zero toolchain drift, §9.3). Path: `packages/plugins/policy-gate/src/analyze/__tests__/parse.test.ts`.

### B3 — Supply-chain (SRI) tests

- **T016** `[P]` Resolve-then-freeze test (Acceptance #6, FR-008): clean code with deps produces a `SriManifest` whose every `PinnedDep` has an exact `version` (no ranges/`latest`) and a `sha384`/`sha512` `integrity`. Path: `packages/plugins/policy-gate/src/supply-chain/__tests__/resolve-freeze.test.ts`.

- **T017** `[P]` SRI hash-mismatch rejection test (FR-009, Edge case): when the registry serves altered content for a pinned dep, `gate(...)` returns `reason === "sri-mismatch"` and the content is NOT accepted. Path: `packages/plugins/policy-gate/src/supply-chain/__tests__/sri.test.ts`.

- **T018** `[P]` Manifest reviewability + out-of-repo test (NFR-005, Constitution P1): the manifest matches `contracts/sri-manifest.schema.md` (every dep pinned, no floating versions) and is asserted **not** written into the data repo. Path: `packages/plugins/policy-gate/src/supply-chain/__tests__/manifest.test.ts`.

### B4 — Profile ordering / floor conformance

- **T019** `[P]` Profile-ordering conformance suite (Acceptance #7, FR-003): assert `strict ⊇ balanced ⊇ trusted` — banned monotonicity, allowlist monotonicity (`modules/network.allow(S) ⊆ (B) ⊆ (T)`), budget monotonicity (`max…(S) ≤ (B) ≤ (T)`); a borderline snippet passes under `trusted` and rejects under `strict`. Path: `packages/plugins/policy-gate/src/profiles/__tests__/ordering.test.ts`.

- **T020** `[P]` Absolute-floor identity test (NFR-001/002): `floor(strict) === floor(balanced) === floor(trusted)` with `noIframeEver`/`inertHtmlDefault`/`sriPinningRequired` all `true`; carry `[NEEDS CLARIFICATION #4]` on exact floor membership. Path: `packages/plugins/policy-gate/src/profiles/__tests__/floor.test.ts`.

### B5 — Gate orchestration (the precondition itself)

- **T021** `[P]` Gate-orchestration integration test: `gate()` runs parse → banned → allowlists → budgets → pin → `GateResult`; reject is **total** (no partial compile/exec, Acceptance #2); a `GatePass` carries the manifest. Path: `packages/plugins/policy-gate/src/__tests__/gate.test.ts`.

- **T022** `[P]` Conformance harness any `PolicyGate` adapter must pass — exportable suite (plan §Testing: "a gate-conformance suite any adapter must pass"): bundles the banned/allowlist/budget/SRI/profile assertions against the `PolicyGate` token, not the concrete plugin. Path: `packages/plugins/policy-gate/src/__tests__/conformance.suite.ts` + `.../conformance.test.ts`.

### B6 — Browser hardening response harness (UI plugin)

- **T023** `[P]` CSP header test (Acceptance #9, FR-013): a served response carries strict CSP with a per-response nonce, `require-trusted-types-for 'script'`, `connect-src` locked to the profile allowlist, and `frame-src 'none'` (no iframe, FR-017). Path: `packages/plugins/ui/src/hardening/__tests__/csp.test.ts`.

- **T024** `[P]` Trusted Types test (FR-013, NFR-004): a named Trusted Types policy is installed and untyped strings reject at DOM-XSS sinks. Path: `packages/plugins/ui/src/hardening/__tests__/trusted-types.test.ts`.

- **T025** `[P]` Shadow-DOM encapsulation + crawlability test (Acceptance #9, FR-014, NFR-006): generated markup/styles are Shadow-DOM-encapsulated yet the primary content projection stays indexable; carry `[NEEDS CLARIFICATION #3]` on the no-Trusted-Types/no-Shadow-DOM browser baseline. Path: `packages/plugins/ui/src/hardening/__tests__/shadow-dom.test.ts`.

- **T026** `[P]` Defense-in-depth all-three-present test (NFR-004): a response missing CSP **or** Trusted Types **or** Shadow DOM is a **gate failure**, not a silent pass. Path: `packages/plugins/ui/src/hardening/__tests__/defense-in-depth.test.ts`.

- **T027** `[P]` Inert-HTML default delivery test (Acceptance #8, FR-011/012): the default response ships inert HTML + serialized state with `data-hydrate="solid-signal"` and **no** generated code as `<script>`. Path: `packages/plugins/ui/src/hardening/__tests__/inert-html.test.ts`.

### B7 — Worker sandbox harness (UI plugin)

- **T028** `[P]` Worker capability-strip test (Acceptance #10, FR-015): `isolation === "web-worker"`, `capabilities.dom === false`, `capabilities.cookies === false`, restricted `connect` allowlist + `messageChannel.allow` enforced. Path: `packages/plugins/ui/src/worker-sandbox/__tests__/worker-host.test.ts`.

- **T029** `[P]` No-iframe-ever type+runtime test (Acceptance #11, FR-017, NFR-001): an iframe isolation value is **not representable** (type error) and any attempt to use an iframe boundary throws. Path: `packages/plugins/ui/src/worker-sandbox/__tests__/no-iframe.test.ts`.

- **T030** `[P]` QuickJS-in-WASM highest-assurance tier test (FR-016): dynamic logic with `interpreter: "quickjs-wasm"` runs inside the Worker; carry `[NEEDS CLARIFICATION #2]` on the quickjs-vs-plain-Worker selection rule. Path: `packages/plugins/ui/src/worker-sandbox/__tests__/quickjs-wasm.test.ts`.

### B8 — Runtime precondition + fallback integration

- **T031** `[P]` Gate-runs-before-compile pipeline test (Acceptance #1, FR-001/002, NFR-002): a Tier-3 run traces `["validate","policy-gate","compile","cache"]` and `compiledBeforeGate === false` — no path reaches the `Transformer` without a `GatePass`. Path: `packages/runtime/src/pipeline/__tests__/pre-compile-gate.test.ts`.

- **T032** `[P]` Safe-fallback test (Acceptance #2/#12, FR-010): on any `GateReject`, a cheap-tier (`cached|template`) `SafeFallback` is served so the visitor still gets a usable page. Path: `packages/runtime/src/pipeline/__tests__/safe-fallback.test.ts`.

- **T033** `[P]` Budget-degrade + observability test (Acceptance #12, FR-019/020, §76.5): exceeding a per-client/per-route spend cap degrades to the cheap-tier default (not synthesize) and emits a traced `GateEvent` (`kind: "budget-cap-breach"`); a policy reject emits `kind: "policy-reject"`. Path: `packages/runtime/src/pipeline/__tests__/budget-degrade.test.ts`.

### B9 — v2 placement (the gate decides WHERE)

- **T033a** `[P]` **(v2)** Placement-on-result test (Acceptance #13/#14, FR-021/022/023): a `GatePass` carries a `placement`; with a default profile (`clientExecution: "deny"`) the placement is `"server-edge"` and never `"client"`; placement is decided over the *same* cleared artifact, after the safety checks pass. Path: `packages/plugins/policy-gate/src/placement/__tests__/decide-placement.test.ts`.

- **T033b** `[P]` **(v2)** Client-placement allowlist test (Acceptance #15, FR-022/023): a profile with `clientExecution: "allow-worker"` still refuses `"client"` placement when the output's required execution profile is absent from `allowedExecutionProfiles`, and the output falls back to `"server-edge"`; client is never the fallback-of-record. Carry a cross-reference note that the full ladder + capability detection live in feature `026`. Path: `packages/plugins/policy-gate/src/placement/__tests__/allowed-profiles.test.ts`.

### B10 — v2 self-healing hook (the gate is the failure signal)

- **T033c** `[P]` **(v2)** Reject-detail test (Acceptance #16, FR-025): every `GateReject` carries a `detail` with `stage` (`transpile`|`validate`|`sandbox-load`), `message`, `location`, `span`, and (for a policy reject) `ruleId` — specific enough for the heal loop to re-prompt against, never a bare boolean. Path: `packages/plugins/policy-gate/src/__tests__/reject-detail.test.ts`.

- **T033d** `[P]` **(v2)** Same-gate-on-retry + exhaustion-fallback test (Acceptance #17/#18, FR-026/027, NFR-010): a regenerated (healed) artifact re-enters the **same** gate with the **same** profile (no widening, no bypass); retry-budget/per-request-budget exhaustion routes to the **same** `safe-fallback` as a hard reject. The loop *controller* is feature `029`; this test asserts only the gate-side invariants. Path: `packages/runtime/src/pipeline/__tests__/heal-hook.test.ts`.

---

## Phase C — Core implementation  (the real modules per data-model/contracts)

> Make Phase B go green. Implement strictly to `data-model.md` + `contracts/`. Core carries
> **types only**; the plugin carries Oxc/Zod logic.

### C1 — Core contract types (`@ever-zero/core`, types only)

- **T034** `[P]` Implement `PolicyGate` seam + `GeneratedCode`/`GateContext` and the `Untrusted<T>`/`Sri`/`Host` brands per `contracts/policy-gate.ts`: `packages/core/src/policy/policy-gate.ts`.

- **T035** `[P]` Implement `SafetyProfile` + `ProfileName` + `AbsoluteFloor` + `BannedPatternSet` + `ModuleAllowlist` + `NetworkAllowlist` types (FR-003/004/005/006), **plus the v2 placement fields** `clientExecution: "deny" | "allow-worker" | "allow-worker-quickjs"` (default `"deny"`) and `allowedExecutionProfiles: string[]` (FR-022): `packages/core/src/policy/safety-profile.ts`.

- **T036** `[P]` Implement `GateResult = GatePass | GateReject` + `RejectReason` union (FR-010), **plus the v2 additions**: `GatePass` carries `placement: ExecutionPlacement` (FR-021) and `GateReject` carries `detail: GateRejectDetail` (FR-025): `packages/core/src/policy/gate-result.ts`.

- **T036a** `[P]` **(v2)** Implement `ExecutionPlacement = "server-edge" | "server-sandbox" | "client"` — the placement slot type only; the decision logic + sandbox seams are feature `026-client-execution-tier` (FR-021). Path: `packages/core/src/policy/execution-placement.ts`.

- **T036b** `[P]` **(v2)** Implement `GateRejectDetail { stage: "transpile"|"validate"|"sandbox-load"; message: string; location?: …; span?: …; ruleId?: string }` — the typed heal-loop failure signal consumed by feature `029-self-healing-codegen` (FR-025). Path: `packages/core/src/policy/gate-reject-detail.ts`.

- **T037** `[P]` Implement `SriManifest` + `PinnedDep` types (FR-008/009): `packages/core/src/policy/sri-manifest.ts`.

- **T038** `[P]` Implement `GateEvent` + `Budget`/`SpendCap`/`SpendSignal` types (FR-007/019/020): `packages/core/src/policy/gate-event.ts`.

- **T039** Re-export all policy types from the core barrel (depends on T034–T038, **and the v2 types T036a/T036b**): `packages/core/src/policy/index.ts` and `packages/core/src/index.ts`.

### C2 — Gate static-analysis engine (`@ever-zero/plugin-policy-gate`)

- **T040** `[P]` `parse.ts` — `oxc-parser` → AST adapter shared with the `Transformer` compiler family (§9.3): `packages/plugins/policy-gate/src/analyze/parse.ts`.

- **T041** `[P]` `banned-patterns.ts` — AST-walk static rejecters for `eval`, `new Function`, raw `fetch`, cookie/storage/`process` (FR-004), extensible per profile, minimum never removable: `packages/plugins/policy-gate/src/analyze/banned-patterns.ts`.

- **T042** `[P]` `module-allowlist.ts` — import-specifier allowlist check per active profile (FR-005): `packages/plugins/policy-gate/src/analyze/module-allowlist.ts`.

- **T043** `[P]` `network-allowlist.ts` — connect-host static check + the `connect-src` directive it emits for the runtime half (FR-006): `packages/plugins/policy-gate/src/analyze/network-allowlist.ts`.

- **T044** `[P]` `budgets.ts` — `maxImports`/`maxExecutionMs`/`maxNodeCount` ceilings over the AST (FR-007): `packages/plugins/policy-gate/src/analyze/budgets.ts`.

### C3 — Supply-chain pinning (`@ever-zero/plugin-policy-gate`)

- **T045** `[P]` `resolve-freeze.ts` — auto-resolve latest acceptable → freeze to exact versions (FR-008): `packages/plugins/policy-gate/src/supply-chain/resolve-freeze.ts`.

- **T046** `[P]` `sri.ts` — compute + verify `sha384`/`sha512` subresource-integrity digests; fetched-content mismatch → `Reject{reason:"sri-mismatch"}` (FR-009): `packages/plugins/policy-gate/src/supply-chain/sri.ts`.

- **T047** `[P]` `manifest.ts` — build/serialize the reviewable `SriManifest` (Zod-shaped per `contracts/sri-manifest.schema.md`), stored in the out-of-repo code cache, never the data repo (NFR-005, P1): `packages/plugins/policy-gate/src/supply-chain/manifest.ts`.

### C4 — Profiles (`@ever-zero/plugin-policy-gate`)

- **T048** `[P]` `strict.ts` — the strictest rule bundle (FR-003); **v2:** sets `clientExecution: "deny"` and an `allowedExecutionProfiles` allowlist (FR-022): `packages/plugins/policy-gate/src/profiles/strict.ts`.

- **T049** `[P]` `balanced.ts` — the middle rule bundle; **v2:** `clientExecution: "deny"` by default + its `allowedExecutionProfiles` (FR-022): `packages/plugins/policy-gate/src/profiles/balanced.ts`.

- **T050** `[P]` `trusted.ts` — the loosest rule bundle, still carrying the shared `AbsoluteFloor`; **v2:** still defaults `clientExecution: "deny"` — even `trusted` does not auto-enable client execution; the placement floor (no client exec of un-cleared output) holds (FR-022, spec Edge case): `packages/plugins/policy-gate/src/profiles/trusted.ts`.

- **T051** Profile validation schema (Zod, Standard-Schema-shaped) + the cross-profile monotonicity/floor invariants per `contracts/safety-profile.schema.md` (depends on T048–T050): `packages/plugins/policy-gate/src/profiles/schema.ts`.

### C5 — Gate orchestration + plugin entry

- **T051a** `[P]` **(v2)** `placement/decide-placement.ts` — after a `GatePass`, set `GateResult.placement` from the profile's `clientExecution`/`allowedExecutionProfiles`: default `deny → "server-edge"`; never select `"client"` unless the profile allows it AND the output's required execution profile is in `allowedExecutionProfiles` (FR-021/022/023). **Gate-side default only** — the full ladder, capability detection, and sandbox seams are feature `026`. Path: `packages/plugins/policy-gate/src/placement/decide-placement.ts`.

- **T052** `gate.ts` — orchestrate `parse → banned → module-allowlist → network-allowlist → budgets → resolve-freeze/sri/manifest → [decide-placement] → GateResult`; reject is total, pass carries the manifest **and the v2 placement**, **and every reject populates `GateRejectDetail`** (stage + message + location + span + ruleId) so the heal loop can re-prompt (FR-001/002/021/025, Acceptance #2/#13/#16). Depends on T040–T047, T051, **T051a, T036a/T036b**. Path: `packages/plugins/policy-gate/src/gate.ts`.

- **T053** `index.ts` — plugin entry: provide the `PolicyGate` token; declare **least-privilege** capabilities (only the package-registry host for dep resolution — Principle 9). Depends on T052. Path: `packages/plugins/policy-gate/src/index.ts`.

### C6 — Browser hardening modules (UI plugin)

- **T054** `[P]` `csp.ts` — strict CSP w/ per-response nonce + `require-trusted-types-for 'script'` + `connect-src <allowlist>` + `frame-src 'none'` header builder (FR-013/017): `packages/plugins/ui/src/hardening/csp.ts`.

- **T055** `[P]` `trusted-types.ts` — Trusted Types policy install + DOM-XSS sink wiring (FR-013, NFR-004): `packages/plugins/ui/src/hardening/trusted-types.ts`.

- **T056** `[P]` `shadow-dom.ts` — Shadow-DOM encapsulation of the generated island's markup + styles, keeping primary content crawlable (FR-014, NFR-006): `packages/plugins/ui/src/hardening/shadow-dom.ts`.

- **T057** `[P]` `inert-html-island.ts` — server-rendered inert HTML + serialized state hydrated as `solid-signal` islands; no generated code as client script (FR-011/012): `packages/plugins/ui/src/hardening/inert-html-island.ts`.

### C7 — Worker sandbox modules (UI plugin)

- **T058** `[P]` `worker-host.ts` — spawn the capability-stripped Worker: separate global, no DOM, no cookies, `postMessage` allow-list (FR-015): `packages/plugins/ui/src/worker-sandbox/worker-host.ts`.

- **T059** `[P]` `connect-allowlist.ts` — the Worker's restricted `connect-src` enforcement, runtime host half of FR-006: `packages/plugins/ui/src/worker-sandbox/connect-allowlist.ts`.

- **T060** `[P]` `channel.ts` — the restricted host↔Worker message-channel contract (`MessageContract.allow`): `packages/plugins/ui/src/worker-sandbox/channel.ts`.

- **T061** `[P]` `quickjs-wasm.ts` — optional QuickJS-in-WASM interpreter inside the Worker for the highest-assurance tier (FR-016); ShadowRealm explicitly excluded: `packages/plugins/ui/src/worker-sandbox/quickjs-wasm.ts`.

### C8 — Runtime precondition + fallback modules

- **T062** `pre-compile-gate.ts` — the precondition hook: call `PolicyGate` (resolved by token) **before** the `Transformer`; on reject → safe fallback. No code path to the `Transformer` skips it (FR-001/002, NFR-002). **v2:** surface the `GateReject.detail` to the heal hook and accept a re-entrant retry (a regenerated artifact re-enters this same hook and re-clears the same gate — FR-025/026). Path: `packages/runtime/src/pipeline/pre-compile-gate.ts`.

- **T062a** **(v2)** `heal-hook.ts` — the gate-side seam the self-healing loop plugs into: expose `GateReject{detail}` as the retry trigger, accept the loop's regenerated artifact for a re-gated retry, and route retry-budget/per-request-budget exhaustion to `safe-fallback` (FR-025/026/027, NFR-010). **Controller logic — re-prompt, escalation, the N≈3 retry budget — is feature `029-self-healing-codegen`**, which orchestrates this seam. Depends on T062, T063. Path: `packages/runtime/src/pipeline/heal-hook.ts`.

- **T063** `[P]` `safe-fallback.ts` — serve the cheap-tier (`cached`/`template`) response on reject, budget breach, **or v2 heal-loop exhaustion** (FR-010/020/027): `packages/runtime/src/pipeline/safe-fallback.ts`.

- **T064** `[P]` `budget-degrade.ts` — per-client/per-route cap check reading the runtime `SpendSignal` → degrade-to-cheap-tier; emit the `GateEvent` (FR-019/020, §76.5): `packages/runtime/src/pipeline/budget-degrade.ts`.

---

## Phase D — Integration  (wire into kernel/runtime/CLI/host)

- **T065** Register the `@ever-zero/plugin-policy-gate` `PolicyGate` token in the kernel resolution path so the runtime resolves the active gate at boot; grant the plugin its least-privilege capability (package-registry host only — Principle 9). Path: `packages/kernel/src/index.ts` (token registry) + plugin manifest in `packages/plugins/policy-gate/src/index.ts`. Depends on T053, T062.

- **T066** Wire `pre-compile-gate.ts` into the runtime §9.3 pipeline between **Validate** and the **Transformer** call so the gate is an unbypassable precondition; export the runtime test surface (`@ever-zero/runtime/test` `runTier3`) used by the quickstart trace. Path: `packages/runtime/src/index.ts` + `packages/runtime/src/pipeline/pre-compile-gate.ts`. Depends on T062, T065.

- **T067** Read the active `SafetyProfile` from `ever.yml` `render.profile` (`strict|balanced|trusted`) and the `render.budget` spend cap at boot, pass them into `GateContext`/profile resolution (declarative config, never `ever.config.ts` — P1/P9). **v2:** also load the profile's `clientExecution`/`allowedExecutionProfiles` placement fields so the gate's `decide-placement` reads them (FR-022); the route/output-mode client-tier opt-in surface itself is feature `026`. Carry `[NEEDS CLARIFICATION #6]` on selection authority. Path: `packages/kernel/src/index.ts` (config load) + `packages/runtime/src/pipeline/pre-compile-gate.ts`. Depends on T051, T065.

- **T067a** **(v2)** Wire the `heal-hook.ts` seam into the runtime pipeline so a `GateReject{detail}` is surfaced to the (feature `029`) heal-loop controller and a regenerated artifact re-enters `pre-compile-gate` for a re-gated retry; exhaustion routes to `safe-fallback`. This task exposes the seam and the re-entrant path only — it does NOT implement the loop controller (feature `029` consumes this). Path: `packages/runtime/src/index.ts` + `packages/runtime/src/pipeline/heal-hook.ts`. Depends on T062a, T066.

- **T068** Wire the hardening stack into the UI render/islands path so **every** browser response (any tier) emits CSP + Trusted Types + Shadow DOM + inert-HTML, and a missing layer fails (NFR-004). Path: `packages/plugins/ui/src/index.ts`. Depends on T054–T057.

- **T069** Wire the Worker-sandbox surface as the **only** sanctioned client-eval path off the UI render path; ensure code destined for the Worker has already cleared the gate (NFR-002/008). Path: `packages/plugins/ui/src/index.ts`. Depends on T058–T061, T066.

- **T070** Emit `GateEvent`s through observability (OpenTelemetry, Appendix L.4) for `policy-reject` and `budget-cap-breach`, available for review (FR-019, NFR-007). Path: `packages/runtime/src/pipeline/budget-degrade.ts` + `packages/runtime/src/index.ts` (exporter wiring). Depends on T064, T066.

---

## Phase E — Polish  (docs, perf, edge cases, eval hooks)

- **T071** Run the full quickstart (`./quickstart.md` steps 0–12) end-to-end against the default plugin and assert "Done when" holds: adversarial corpus rejects 100%, no `Transformer` reached without a `GatePass`, no response without all three hardening layers, no iframe boundary, manifest out-of-repo. **v2:** also assert that every `GatePass` carries a `placement` (default profile ⇒ `"server-edge"`, never `"client"`), and that a `GateReject` carries the heal-loop `detail` (stage + location + span + ruleId) that a re-gated retry consumes. Path: `docs/specs/016-policy-gate/quickstart.md` (verification run) + `packages/plugins/policy-gate/src/__tests__/quickstart.e2e.test.ts`.

- **T072** `[P]` Cache/promotion perf assertion (NFR-003): a passed+compiled artifact is gated/compiled **at most once** and never re-gated on the hot path (Tier-0/1/2 traffic incurs no gate cost). Carry `[NEEDS CLARIFICATION #5]` on re-gating when pinned deps are re-resolved. Path: `packages/runtime/src/pipeline/__tests__/cache-promotion.test.ts`.

- **T073** `[P]` Edge-case tests: kit-escape-hatch origin (`.ever/kit/effects.js`, §58.1) is routed through the **same** gate (NFR-008); repeated adversarial Tier-3 requests hit the denial-of-wallet cap and degrade (NFR-007). Path: `packages/plugins/policy-gate/src/__tests__/edge-cases.test.ts`.

- **T073a** `[x]` `[P]` **(v2)** Author the two new contract files referenced by `plan.md` Phase 1: `placement.contract.md` (the placement slot + `clientExecution`/`allowedExecutionProfiles` profile fields + the explicit boundary with feature `026-client-execution-tier` which owns the decision logic + sandbox seams) and `heal-hook.contract.md` (the heal-loop reject signal shape + the same-gate-on-retry + safe-fallback-on-exhaustion invariants + the boundary with feature `029-self-healing-codegen` which owns the loop controller). Paths: `docs/specs/016-policy-gate/contracts/placement.contract.md`, `docs/specs/016-policy-gate/contracts/heal-hook.contract.md`. *(SHIPPED in this docs-alignment pass: both files now exist and document the AS-BUILT shapes — placement is a `PlacementDecision` over a `GatePass` (not a `GateResult` field), and the heal signal is the `CompileError` type owned by 029 (not a `GateReject.detail` field).)*

- **T074** `[~]` `[P]` Document the six open `[NEEDS CLARIFICATION]` items as a Governance checklist (static-vs-runtime split; QuickJS-WASM selection rule; browser baseline/graceful degradation; absolute floor under `trusted`; re-gating on dep re-resolution; profile-selection authority) and link from each affected module. **v2:** add the cross-feature open items — the placement floor under `trusted` (coordinated with `026`) and the minimum reject detail required for a re-promptable heal signal (coordinated with `029`). Path: `docs/specs/016-policy-gate/clarifications.md`. *(AS-BUILT: the six items + the two v2 cross-feature items live in `spec.md` §Clarifications + `research.md` D3/D5/D7/D9/D13/D14/D15/D16, and are referenced in code as `TODO(M2): [NEEDS CLARIFICATION]` at the affected modules — `analyze.ts`, `sri.ts`, `placement.ts`, `engine/heal.ts`, `core/src/policy/{placement,profile,sandbox}.ts`. A standalone `clarifications.md` was not created; the in-spec/in-research sections are the Governance checklist of record. Creating the standalone file remains optional.)*

- **T075** `[P]` Update the plugin README + add a top-level usage note: how to select a profile in `ever.yml`, how to read a rejection `GateEvent`, the out-of-repo cache key (`kitVersion`/intent/data-version/seed). Paths: `packages/plugins/policy-gate/README.md`, `docs/` policy-gate page.

- **T076** `[P]` Eval-harness hook stub: expose the exported conformance suite (T022) so feature 017 (eval harnesses) can run the gate's adversarial corpus as a regression gate, **without** coupling the runtime gate to the self-improvement eval gate (boundary per plan Constitution Check #10). Path: `packages/plugins/policy-gate/src/__tests__/conformance.suite.ts` (export entry).

- **T077** Final typecheck + lint + full suite: `pnpm -r typecheck && pnpm -r test` green across `@ever-zero/core`, `@ever-zero/plugin-policy-gate`, `@ever-zero/plugin-ui`, `@ever-zero/runtime`. Path: repo root (`package.json` scripts). Depends on all prior tasks.

---

## Dependencies  (which tasks block which)

- **Setup before everything**: T001–T009 precede all of Phase B/C. T009 (Vitest config) depends on T002/T007/T008 packages existing.
- **Tests before impl (TDD)**: each Phase B test precedes its Phase C implementation —
  - T010 → T034–T039 (core types)
  - T011→T041, T012→T042, T013→T043, T014→T044, T015→T040 (static analysis)
  - T016→T045, T017→T046, T018→T047 (supply chain)
  - T019/T020→T048–T051 (profiles)
  - T021/T022→T052–T053 (orchestration)
  - T023→T054, T024→T055, T025→T056, T026→(T054–T057), T027→T057 (hardening)
  - T028→T058/T059/T060, T029→T058, T030→T061 (worker sandbox)
  - T031→T062, T032→T063, T033→T064 (runtime pipeline)
  - **v2:** T033a/T033b→T051a (placement decision); T010 also covers T036a/T036b (the placement + reject-detail core types); T033c→T052 (reject-detail population in `gate.ts`); T033d→T062a (heal-hook seam)
- **Core types before plugin logic**: T034–T039 (`@ever-zero/core` policy types, **incl. v2 T036a/T036b**) block T040–T064 (the plugin + UI + runtime all import the core contract types).
- **Within the gate plugin**: T040–T047 + T051 + **T051a (v2 placement)** block T052 (`gate.ts` orchestrates them); T052 blocks T053 (plugin entry); T048–T050 block T051 (profile schema/invariants).
- **Within the runtime**: T062 blocks T066; T064 blocks T070; **T062a (v2 heal-hook) depends on T062+T063 and blocks T067a**.
- **v2 boundary tasks**: T051a/T036a feed feature `026-client-execution-tier` (the placement decision logic + sandbox seams consume these); T036b/T062a/T067a feed feature `029-self-healing-codegen` (the heal-loop controller orchestrates these). These tasks deliver the *contract/seam*, not the consumer's logic.
- **Integration after core impl**: T065 needs T053+T062; T066 needs T062+T065; T067 needs T051+T065; **T067a needs T062a+T066**; T068 needs T054–T057; T069 needs T058–T061+T066; T070 needs T064+T066.
- **Polish after integration**: T071 needs the full wired path (T065–T070); T072 needs T066; T076 needs T022; T077 (final gate) depends on **all** prior tasks.

---

## Parallel Execution Examples  (concrete `[P]` batches)

**Batch 1 — Setup scaffolding (after T001):** run together — distinct files, no shared state.
```
T002  packages/plugins/policy-gate/package.json
T003  packages/plugins/policy-gate/tsconfig.json
T004  packages/plugins/policy-gate/README.md
T005  packages/plugins/policy-gate/src/{analyze,supply-chain,profiles}/  (mkdir)
T007  packages/plugins/ui/{package.json, src/hardening, src/worker-sandbox}
T008  packages/runtime/src/pipeline/  + packages/runtime/package.json
```

**Batch 2 — Adversarial test corpus (TDD red, after setup):** all distinct test files.
```
T011  banned-patterns.test.ts
T012  module-allowlist.test.ts
T013  network-allowlist.test.ts
T014  budgets.test.ts
T016  resolve-freeze.test.ts
T017  sri.test.ts
T019  profiles/ordering.test.ts
T020  profiles/floor.test.ts
T023  hardening/csp.test.ts
T028  worker-sandbox/worker-host.test.ts
T031  runtime/pre-compile-gate.test.ts
T033a placement/decide-placement.test.ts        (v2)
T033b placement/allowed-profiles.test.ts          (v2)
T033c reject-detail.test.ts                        (v2)
T033d runtime/heal-hook.test.ts                    (v2)
```

**Batch 3 — Core contract types (after T010, green-ing core):** sibling type files.
```
T034  core/src/policy/policy-gate.ts
T035  core/src/policy/safety-profile.ts            (v2: + clientExecution / allowedExecutionProfiles)
T036  core/src/policy/gate-result.ts               (v2: + placement on Pass, + detail on Reject)
T036a core/src/policy/execution-placement.ts       (v2)
T036b core/src/policy/gate-reject-detail.ts        (v2)
T037  core/src/policy/sri-manifest.ts
T038  core/src/policy/gate-event.ts
```
(then T039 — barrel — runs alone, after this batch.)

**Batch 4 — Gate analysis + supply-chain modules (after core types T034–T039):** independent files.
```
T040  analyze/parse.ts
T041  analyze/banned-patterns.ts
T042  analyze/module-allowlist.ts
T043  analyze/network-allowlist.ts
T044  analyze/budgets.ts
T045  supply-chain/resolve-freeze.ts
T046  supply-chain/sri.ts
T047  supply-chain/manifest.ts
T048  profiles/strict.ts
T049  profiles/balanced.ts
T050  profiles/trusted.ts
```
(then T051 → T052 → T053 run in sequence — each depends on the prior.)

**Batch 5 — Browser hardening + worker sandbox (after core types):** UI-plugin sibling files.
```
T054  hardening/csp.ts
T055  hardening/trusted-types.ts
T056  hardening/shadow-dom.ts
T057  hardening/inert-html-island.ts
T058  worker-sandbox/worker-host.ts
T059  worker-sandbox/connect-allowlist.ts
T060  worker-sandbox/channel.ts
T061  worker-sandbox/quickjs-wasm.ts
```

---

## Phase F — Shipped additive seams + follow-ups  (NEW tasks; documenting/owning the as-built hardening — additive, no prior task removed)

> These tasks record the additive seams already in code (FR-028–FR-032) and the open follow-ups
> surfaced by the docs-alignment pass. They do not replace any Tnnn above; they extend the plan.

- **T078** `[x]` **(seam)** Bypass-spelling banned matchers (FR-028): the §58 minimum also catches global-qualified + computed-member `eval`/`Function`/storage/cookie/process spellings, `Request`/`XMLHttpRequest`/`navigator.sendBeacon` egress, and `ws(s)://` host literals — additive, no profile loosened, no reject reason changed. Path: `packages/plugins/kit-html/src/policy/analyze.ts` (`BANNED_MATCHERS`, `extractHosts`). Test: `kit-html.test.ts` bypass-spelling cases.

- **T079** `[x]` **(seam)** `extraMatchers` extension seam + per-profile `extra` rules (FR-029): custom source-level matchers run AFTER the §58 minimum and cannot weaken it; built-in `extra` rules `no-dynamic-import`/`no-worker-ctor`/`no-websocket` preserve banned monotonicity (strict ⊇ balanced ⊇ trusted). Paths: `packages/plugins/kit-html/src/policy/{analyze.ts,profiles.ts,gate.ts}`. Test: `kit-html.test.ts` "passes extraMatchers through createPolicyGate".

- **T080** `[x]` **(seam)** Configurable + constant-time SRI (FR-030): `sha256`/`sha384`/`sha512` (default `sha384`); `verifyDep` recomputes with the pinned digest's own algorithm and compares in constant time; malformed pin fails closed. Path: `packages/plugins/kit-html/src/policy/sri.ts`. Test: `kit-html.test.ts` "isSri / sriAlgorithm parse the digest".

- **T081** `[x]` **(seam)** Fail-closed dependency resolution (FR-031): a resolver throw becomes `Reject{ reason:"sri-mismatch", ruleId:"resolve-failed" }` by default (`onResolveError: "reject"`); a `GatePass` always carries a real frozen manifest. Path: `packages/plugins/kit-html/src/policy/gate.ts`. Test: `kit-html.test.ts` resolver-fault case.

- **T082** `[x]` **(seam)** Gate-event sink (FR-019/032): rejections + cap breaches emit a `GateEvent` through an optional, clock-injectable `GateEventSink` (`onEvent`). Path: `packages/plugins/kit-html/src/policy/gate.ts`. Test: `kit-html.test.ts` "REJECTS banned code and emits a policy-reject event".

- **T083** `[ ]` **(follow-up)** Human-render CSP/Trusted-Types **response-header** builder + named Trusted Types policy installer + Shadow-DOM encapsulator on the human render path (realizes the literal `hardening.contract.md` header + Layers 2/3 beyond the MCP-Apps bundle / grounding-derived CSP that ship today). Suggested path: a `hardening` module in `packages/plugins/kit-html/src/renderer/` or a new `ui` surface; wire into the render path so every browser response carries all three layers (NFR-004). Tracked in spec "Known gaps".

- **T084** `[ ]` **(follow-up, feature 026)** Concrete runtime client-sandbox host (spawn the capability-stripped Worker; enforce `connect-src`; instantiate QuickJS-WASM/SES; restrict the `postMessage` channel) behind the typed `ClientSandbox` seam (`packages/core/src/policy/sandbox.ts`, `packages/plugins/kit-html/src/policy/placement.ts`). Owned by `026-client-execution-tier`; listed here as the gate-side consumer's dependency. Tracked in spec "Known gaps".

- **T085** `[ ]` **(follow-up)** AST upgrade (research D2 / M2): replace the source-level scanner in `packages/plugins/kit-html/src/policy/analyze.ts` with an `oxc-parser` AST walk for precision (no string/comment false positives), preserving the check set + reject reasons. Tracked as `TODO(M2)` in `analyze.ts`.
