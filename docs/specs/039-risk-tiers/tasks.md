# Tasks: Risk tiers & governance engine

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

**Feature key**: `039-risk-tiers` · **Repo**: `ever` (pnpm workspace, Node ≥ 24, TypeScript 5.7, Vitest)

> Scope: the native, declarative **risk-tier governance engine** — an `ever.yml` `compliance:` block
> with `risk_tier` (`low|standard|high|critical`) resolved ONCE at boot into a coordinated posture
> (permission-mode default + gate disposition + audit + least-privilege tool scope + kill-switch)
> that the EXISTING policy gate and five-mode permission model CONSUME. Additive: SELECTS and
> TIGHTENS `016-policy-gate` + `006-cli-console` + `027-agentic-primitives`; never forks them.
> Frameworks (named regulators) are a separate opt-in registry owned by `047-compliance-frameworks`,
> registered behind THIS engine's seam — not built here. Full SOD is DEFERRED.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins.
>
> Packages this feature creates/extends (per plan §Project Structure):
> - `packages/core` — the governance seam slice `src/governance/` (RiskTier, GovernancePosture, the tier→posture mapping, GovernanceProvider, GateDisposition, GovernanceEvent/AuditSink, KillSwitch) + the `compliance:` block on `src/onramp/contract.ts`. **Types only** (no vendor, no IO).
> - `packages/kernel` — read the `compliance:` selection (`config/select.ts`); ADD the boot-time `governance-resolve` step + the `floor-guard` (lifecycle).
> - `packages/runtime` — wire the posture into the EXISTING gate (`src/agentic/gate.ts`), emit audit events, tighten the tool scope, engage the kill-switch (`src/governance/`).
> - `apps/cli` — the `0 compliance` verb (show/kill/resume); CONSUME (do not fork) the five-mode `permission/modes.ts` + the sub-agent `agents/registry.ts` scoped set.

---

## Phase A — Setup  (package wiring, dirs, config plumbing)

- **T001** Create the core governance slice directory + barrel stub: add `packages/core/src/governance/index.ts` (empty barrel) and re-export it on its own subpath from `packages/core/src/index.ts` (mirroring `core/onramp`, `core/policy`). Establishes the `@ever-zero/core` governance seam location (plan: contract lives in core, `002` pattern). No types yet — those land in Phase C. (FR-019, CON-001).

- **T002** `[P]` Create the runtime governance directory as an empty `.gitkeep`-bearing folder so paths are real before code lands: `packages/runtime/src/governance/.gitkeep`. (Single filesystem op.)

- **T003** `[P]` Confirm `packages/runtime/package.json` depends on `@ever-zero/core` (types) and the kernel token/lifecycle surface, and `packages/kernel/package.json` on `@ever-zero/core` — add if missing. Paths: `packages/runtime/package.json`, `packages/kernel/package.json`. (Plan §Key dependencies.)

- **T004** `[P]` Add the `0 compliance` command file stub (oclif verb registration only, no logic): `apps/cli/src/commands/compliance.ts` + register it in the CLI command surface. Path: `apps/cli/src/commands/compliance.ts`, `apps/cli/src/command-surface.ts`. (FR-012.)

- **T005** `[P]` Ensure the Vitest matrix discovers the new suites: confirm `pnpm -r test` globs `packages/core`, `packages/kernel`, `packages/runtime`, `apps/cli` (it does) and add per-package `vitest.config.ts` only where absent for the new test dirs. Paths: `packages/core/vitest.config.ts`, `packages/runtime/vitest.config.ts`, `apps/cli/vitest.config.ts` (verify/extend).

---

## Phase B — Tests first  (contract/unit/integration tests written to FAIL before impl — TDD)

> All Phase B tests import the **not-yet-implemented** modules from Phase C and MUST fail (red).
> They encode the spec's Acceptance Scenarios (#1–#14), the contracts' invariants, and the
> quickstart steps. Each test file is a distinct path → most are `[P]`.

### B1 — Core contract type tests

- **T006** `[P]` Type-level conformance test for the governance seam: assert the shapes from `contracts/risk-tier.ts` compile — `RiskTier` is the total `"low"|"standard"|"high"|"critical"` union, `GovernancePosture` is total, `GateDisposition` has no "no-gate" member (the absolute floor is unrepresentable), and `GovernanceProvider.resolve` returns a `GovernancePosture`. Path: `packages/core/src/governance/__tests__/risk-tier.contract.test-d.ts`. Must fail.

### B2 — Tier → posture mapping + monotonicity

- **T007** `[P]` Mapping table test (Acceptance #2/#3, FR-005/006/007/008): for each tier assert the exact posture — `low`⇒{disposition:"allow-by-default", auditMandated:false, toolScopeEnforced:false, killSwitchEnabled:false}; `standard`⇒ask/false/false/false; `high`⇒ask/true/true/false; `critical`⇒deny-by-default/true/true/true. Path: `packages/core/src/governance/__tests__/mapping.test.ts`. Must fail.

- **T008** `[P]` Monotonicity invariant test (Acceptance #8, FR-009): `assertTierMonotone(TIER_POSTURE)` holds, and for every adjacent pair under `low<standard<high<critical` the higher tier is at-least-as-strict on **every** axis (disposition, audit, scope, kill-switch, permission-mode default); a hand-mutated laxer-higher table FAILS the assert. Path: `packages/core/src/governance/__tests__/monotonicity.test.ts`. Must fail.

- **T009** `[P]` Default-tier test (Acceptance #1, FR-002): resolving an absent/empty `compliance:` yields tier `standard` and the engine is active with no plugin. Path: `packages/core/src/governance/__tests__/default-tier.test.ts`. Must fail.

- **T010** `[P]` Invalid-tier rejection test (Acceptance #13, FR-016): an unknown `risk_tier` value is rejected by `isRiskTier`/the config validator with a clear error, never defaulted or admitted. Path: `packages/core/src/governance/__tests__/invalid-tier.test.ts`. Must fail.

### B3 — Absolute floor (Principle 6)

- **T011** `[P]` Absolute-floor test (NFR-001, Acceptance edge): no tier — including `low` — produces a posture that disables the gate's existence or makes it bypassable; there is no `GovernancePosture` value representing "no gate"; `low` only relaxes the *disposition* to allow-by-default. Path: `packages/core/src/governance/__tests__/floor.test.ts`. Must fail.

### Config contract (`compliance:` block)

- **T012** `[P]` `compliance:` config shape test (FR-001, NFR-006): `CompliancePolicy` parses `{ risk_tier, kill_switch }` from a declarative object matching `contracts/compliance-config.schema.json`; `frameworks` is accepted as an opaque pass-through reserved for `047` (not interpreted here). Path: `packages/core/src/onramp/__tests__/compliance-config.test.ts`. Must fail.

### B5 — Gate-disposition selection over the EXISTING gate

- **T013** `[P]` Disposition-selection test (Acceptance #2/#3/#6, FR-005/006/013): given a posture, `apply-posture` configures the EXISTING runtime gate (`clearGate`) — `allow-by-default` clears unlisted access, `ask` confirms, `deny-by-default` denies unlisted access and the access **degrades** (proceeds without the capability, attributable) rather than throwing. Path: `packages/runtime/src/governance/__tests__/apply-posture.test.ts`. Must fail.

- **T014** `[P]` Fail-closed test (NFR-002): a gate that throws is treated as DENY under every disposition (reuses the existing `clearGate` fail-closed contract); a `deny-by-default` posture never becomes an accidental allow. Path: `packages/runtime/src/governance/__tests__/fail-closed.test.ts`. Must fail.

### B6 — Least-privilege tool scope (high/critical)

- **T015** `[P]` Tool-scope enforcement test (Acceptance #5, FR-011, NFR-003): at `high`/`critical`, an agent receives only its declared `tools` set (`isToolInScope`), a tool outside the set is unreachable, and the scope grants nothing it does not list nor bypasses the active mode/gate; at `low`/`standard` (not enforced) the existing behavior is unchanged. Path: `packages/runtime/src/governance/__tests__/tool-scope.test.ts`. Must fail.

### B7 — Audit (high/critical)

- **T016** `[P]` Governance-event test (Acceptance #4, FR-010): at `high`/`critical`, every gate decision (allow AND deny), tool call, skill-script execution, and memory write emits an attributable `GovernanceEvent` `{ actor, capability, decision, reason, at }` through the `AuditSink`; at `low`/`standard` no event is emitted (audit off the path, NFR-007). Path: `packages/runtime/src/governance/__tests__/audit.test.ts`. Must fail.

- **T017** `[P]` Mandated-audit fail-closed test (Acceptance #9, NFR-002): a `high`/`critical` tier with no audit sink fails closed (refuses the tier / degrades to deny — carry `[NEEDS CLARIFICATION]` on which), and an audit-write failure on a mandated tier is a governance failure, never a silent drop. Path: `packages/runtime/src/governance/__tests__/audit-fail-closed.test.ts`. Must fail.

### B8 — Kill-switch (critical)

- **T018** `[P]` Kill-switch engage test (Acceptance #7, FR-012): engaging the kill-switch flips the active gate to deny-everything for the env (the existing `denyAllGate` shape) so no NEW access clears, WITHOUT a code change/redeploy, and the engagement emits a `GovernanceEvent`; `resume` restores the tier's disposition. Path: `packages/runtime/src/governance/__tests__/kill-switch.test.ts`. Must fail.

### B9 — Floor enforcement (kernel)

- **T019** `[P]` Floor-guard test (Acceptance #10/#11, FR-014): a contribution (a stand-in `047`-style framework control) that TIGHTENS an axis is accepted; one that LOOSENS any axis the tier set is rejected; a self-improvement-style change cannot lower the floor. Path: `packages/kernel/src/lifecycle/__tests__/floor-guard.test.ts`. Must fail.

- **T020** `[P]` Boot-time resolution test (Acceptance #12, FR-015): the tier→posture resolution runs once at boot in the resolve phase, logs the tier + selected postures + source, and is NOT re-decided per request (asserted via a resolve-call counter across N simulated requests). Path: `packages/kernel/src/lifecycle/__tests__/governance-resolve.test.ts`. Must fail.

### B10 — Framework minimum-tier handshake (boundary with 047)

- **T021** `[P]` Framework minimum-tier test (Acceptance #14, FR-018): a stand-in framework declaring a minimum required tier above the active `risk_tier` causes a configuration error (not a silent enable under an insufficient tier); a framework whose minimum is met enables cleanly. Asserts only the engine-side handshake; the registry is `047`. Path: `packages/kernel/src/lifecycle/__tests__/framework-min-tier.test.ts`. Must fail.

### B11 — CLI verb

- **T022** `[P]` `0 compliance` verb test (FR-012, FR-015): `0 compliance` prints the resolved tier + posture; `0 compliance kill` engages the kill-switch (audited) and `0 compliance resume` clears it; the verb changes posture only (never code, P1). Path: `apps/cli/src/commands/__tests__/compliance.test.ts`. Must fail.

---

## Phase C — Core implementation  (make Phase B green; implement strictly to data-model + contracts)

> Core carries **types + the fixed mapping table only** (no vendor, no IO); the kernel/runtime carry
> the resolution, the gate-disposition selection, audit emission, scope tightening, and the kill-switch.

### C1 — Core governance types + mapping (`@ever-zero/core`, types only)

- **T023** `[P]` Implement `RiskTier = "low"|"standard"|"high"|"critical"` + `RISK_TIER_ORDER` + `isRiskTier` + `compareRiskTier` per `contracts/risk-tier.ts` (FR-001/009/016): `packages/core/src/governance/risk-tier.ts`.

- **T024** `[P]` Implement `GovernancePosture { permissionModeDefault; gateDisposition; auditMandated; toolScopeEnforced; killSwitchEnabled }` (FR-004): `packages/core/src/governance/posture.ts`.

- **T025** `[P]` Implement `GateDisposition = "allow-by-default"|"ask"|"deny-by-default"` — the disposition of the EXISTING gate (no "no-gate" member; the absolute floor is unrepresentable — NFR-001): `packages/core/src/governance/gate-disposition.ts`.

- **T026** Implement the fixed `TIER_POSTURE` mapping table + `assertTierMonotone` (the monotonicity invariant across all four axes; the `016` `assertMonotone` precedent) per `contracts/risk-tier.ts` (FR-005/006/007/008/009). Depends on T023–T025. Path: `packages/core/src/governance/mapping.ts`.

- **T027** `[P]` Implement `GovernanceProvider { resolve(tier, ctx) → GovernancePosture }` — the swappable seam (FR-019, P8): `packages/core/src/governance/provider.ts`.

- **T028** `[P]` Implement `GovernanceEvent { actor; capability; decision; reason; at }` + `AuditSink { write(event) }` (FR-010/020, NFR-004): `packages/core/src/governance/event.ts`.

- **T029** `[P]` Implement the `KillSwitch` control type — engages the deny-everything posture for the env; engagement is itself a `GovernanceEvent` (FR-012): `packages/core/src/governance/kill-switch.ts`.

- **T030** Implement the `CompliancePolicy` (`compliance:`) block on the on-ramp contract: `{ risk_tier?: RiskTier; kill_switch?: …; frameworks?: unknown /* reserved for 047 */ }`, declarative + IO-free (FR-001, NFR-006). Path: `packages/core/src/onramp/contract.ts`.

- **T031** Re-export all governance types from the core barrel (depends on T023–T029): `packages/core/src/governance/index.ts` and `packages/core/src/index.ts` (own subpath).

### C2 — Kernel resolution + floor enforcement

- **T032** Read the `compliance:` selection into the kernel `DeclarativeSelection` at the `select` phase and reject an invalid `risk_tier` at validation (FR-016, NFR-006). Path: `packages/kernel/src/config/select.ts`. Depends on T030.

- **T033** Implement the boot-time `governance-resolve` lifecycle step: build the `GovernancePosture` from the declared tier ONCE at boot via the `GovernanceProvider`, log the tier + selected postures + source; never re-decide per request (FR-015, NFR-007). Path: `packages/kernel/src/lifecycle/governance-resolve.ts`. Depends on T026, T027, T032.

- **T034** Implement the `floor-guard`: at register/resolve, accept a contribution that tightens an axis and reject one that loosens any axis the tier set (incl. `047` framework controls); the floor is invariant under self-improvement (FR-014, Acceptance #10/#11). Path: `packages/kernel/src/lifecycle/floor-guard.ts`. Depends on T024, T026.

- **T035** Implement the framework minimum-tier handshake: when a selected framework (`047`) declares a minimum required tier above the active `risk_tier`, surface a configuration error (FR-018). **Engine-side handshake only** — the registry + the framework packages are `047`. Path: `packages/kernel/src/lifecycle/governance-resolve.ts` (handshake hook). Depends on T033.

### C3 — Runtime: apply the posture over the EXISTING controls

- **T036** Implement `apply-posture.ts`: given the resolved posture, set the disposition of the EXISTING runtime gate (`packages/runtime/src/agentic/gate.ts` — `clearGate`/`ALLOW_ALL_GATE`/`denyAllGate`) — `allow-by-default`/`ask`/`deny-by-default` — and the permission-mode default + (high/critical) the tool-scope enforcement; on a `deny-by-default` deny the access **degrades** (proceeds without the capability), never crashes (FR-004/005/006/013, NFR-001/002, FR-019). Path: `packages/runtime/src/governance/apply-posture.ts`. Depends on T024–T027.

- **T037** Extend the existing gate wiring to honor the selected disposition (additive — do NOT fork `gate.ts`): a thin disposition switch around `clearGate` that keeps the fail-closed (gate-throw⇒deny) contract intact for every disposition (FR-005/006/013, NFR-002). Path: `packages/runtime/src/agentic/gate.ts`. Depends on T025, T036.

- **T038** `[P]` Implement tier-conditional `tool-scope.ts`: at `high`/`critical`, enforce the EXISTING sub-agent scoped set (`isToolInScope`) — the agent receives only its declared `tools`, a tool outside the set is unreachable, and the scope grants nothing it does not list nor bypasses the mode/gate (FR-011, NFR-003). Path: `packages/runtime/src/governance/tool-scope.ts`. Depends on T024.

- **T039** `[P]` Implement `audit.ts`: at `high`/`critical`, emit a `GovernanceEvent` for every gate decision (allow AND deny), tool call, skill-script execution, and memory write through the `AuditSink`, reusing the observability seam (`src/trace/*`); a mandated-audit sink absence/write-failure fails closed (FR-010, NFR-002). Path: `packages/runtime/src/governance/audit.ts`. Depends on T028.

- **T040** `[P]` Implement `kill-switch.ts`: engage/clear the kill-switch → flip the active gate to `denyAllGate(...)` for the env (no NEW access clears) and back, with no code change/redeploy, emitting a `GovernanceEvent` on engage (FR-012). Path: `packages/runtime/src/governance/kill-switch.ts`. Depends on T029, T036.

### C4 — CLI verb

- **T041** Implement the `0 compliance` verb: `0 compliance` shows the resolved tier + posture; `0 compliance kill` engages the kill-switch (audited); `0 compliance resume` clears it; declarative — changes posture, never code (FR-012, FR-015, P1). Path: `apps/cli/src/commands/compliance.ts`. Depends on T040, T033.

---

## Phase D — Integration  (wire into kernel/runtime/CLI/host end-to-end)

- **T042** Wire the `governance-resolve` + `floor-guard` steps into the kernel lifecycle (load → config → select → **governance-resolve** → register, with `floor-guard` at register/resolve) so the posture is built once at boot and the floor is enforced on every contribution. Path: `packages/kernel/src/lifecycle/phases.ts` + `packages/kernel/src/index.ts`. Depends on T033, T034.

- **T043** Wire `apply-posture.ts` into the runtime boot so the resolved posture configures the active gate disposition, the permission-mode default, and the tool-scope enforcement before the first request; the per-request gate path is unchanged (no new hot-path decision, NFR-007). Path: `packages/runtime/src/index.ts` + `packages/runtime/src/governance/apply-posture.ts`. Depends on T036, T037, T042.

- **T044** Wire `audit.ts` into the runtime primitive-access path so at `high`/`critical` every gate decision/tool/skill-script/memory write emits a `GovernanceEvent` through the configured `AuditSink` (OTel/observability exporter), available for review (FR-010, NFR-004). Path: `packages/runtime/src/agentic/gate.ts` (emit hook) + `packages/runtime/src/governance/audit.ts`. Depends on T039, T043.

- **T045** Wire the kill-switch end-to-end: `0 compliance kill` → the runtime `kill-switch.ts` flips the active gate for the env, the engagement is audited, and `resume` restores the tier disposition — all without a redeploy (FR-012). Path: `apps/cli/src/commands/compliance.ts` + `packages/runtime/src/governance/kill-switch.ts`. Depends on T040, T041, T043.

- **T046** Read the `compliance:` block (`risk_tier`, `kill_switch`, named-secret audit transport) from `ever.yml` at boot and resolve any audit/kill-switch transport secret BY NAME through the secrets provider, never inline (FR-020, P9, P1). Path: `packages/kernel/src/config/select.ts` + `packages/runtime/src/governance/audit.ts`. Depends on T032, T039.

- **T047** Surface the resolved posture to the five-mode permission model as the mode DEFAULT (a per-session change is bounded by the tier floor — stricter-only) WITHOUT modifying the modes themselves; consume `apps/cli/.../console/permission/modes.ts` (`FiveModeGate`/`PERMISSION_MODES`). Path: `apps/cli/src/console/permission/` (read the default) + `packages/runtime/src/governance/apply-posture.ts`. Carry `[NEEDS CLARIFICATION]` on the exact tier→mode map + selection authority. Depends on T036.

---

## Phase E — Polish  (docs, perf, edge cases, eval hooks)

- **T048** Run the full quickstart (`./quickstart.md`) end-to-end against the wired engine and assert "Done when" holds: default ⇒ `standard`; `high` ⇒ governance events + least-privilege scoping bite; `critical` ⇒ deny-by-default + degrade; `0 compliance kill` flips to deny-everything (audited, no redeploy) and `resume` restores; invalid `risk_tier` rejected; a framework requiring a higher tier errors. Path: `docs/specs/039-risk-tiers/quickstart.md` (verification run) + `packages/runtime/test/risk-tiers.e2e.test.ts`.

- **T049** `[P]` Perf assertion (NFR-007): tier resolution happens at most once at boot and the per-request gate path incurs NO new decision beyond the disposition the gate already evaluates; audit is off the critical path at `low`/`standard`. Path: `packages/runtime/test/governance-perf.test.ts`.

- **T050** `[P]` Edge-case tests: a capability in the tool scope but denied by a `critical` gate decision (gate is authoritative over scope); both a repo tier and a per-agent override present ⇒ most-restrictive-wins (carry `[NEEDS CLARIFICATION]`); removing a framework returns cleanly to the bare tier posture. Path: `packages/runtime/test/governance-edge-cases.test.ts`.

- **T051** `[P]` Author the three contract files referenced by `plan.md` Phase 1: `contracts/risk-tier.ts` (the typed seam + the `TIER_POSTURE` table + `GovernanceProvider`/`GovernanceEvent`/`AuditSink`/`KillSwitch`), `contracts/compliance-config.schema.json` (the `compliance:` block; `frameworks` reserved for `047`), and `contracts/governance-seam.contract.md` (resolve-once-at-boot, monotonic floor, fail-closed, frameworks-tighten-only, the boundaries with `016`/`027`/`006`/`047`). Paths: `docs/specs/039-risk-tiers/contracts/risk-tier.ts`, `.../contracts/compliance-config.schema.json`, `.../contracts/governance-seam.contract.md`.

- **T052** `[P]` Document the six open `[NEEDS CLARIFICATION]` items as a Governance checklist (missing mandated audit sink refuse-vs-degrade; kill-switch in-flight semantics; repo-vs-override precedence; framework raise-vs-require tier; tier-selection authority + per-session mode bound; minimum attributable identity) and reference each at the affected module as `TODO: [NEEDS CLARIFICATION]`. Path: `docs/specs/039-risk-tiers/spec.md` §Clarifications (of record) + `research.md`.

- **T053** `[P]` Add the docs page + update the relevant README(s): how to declare `risk_tier` in `ever.yml`, what each tier maps to, how to read a `GovernanceEvent`, and how to engage the kill-switch — framed as a NATIVE Ever Zero capability (no regulator named; frameworks point to `047`). Paths: `docs/operating/risk-tiers.md` (new, with frontmatter) + `packages/core/README.md` (governance seam note).

- **T054** `[P]` Eval-harness hook: expose the tier-mapping/monotonicity + floor-enforcement suites so feature `017` (eval harnesses) can run them as a regression gate, asserting the governance floor is invariant under self-improvement (Principle 10) WITHOUT coupling the runtime governance engine to the self-improvement eval gate. Path: `packages/core/src/governance/__tests__/monotonicity.test.ts` (exportable suite entry).

- **T055** Final typecheck + full suite: `pnpm -r typecheck && pnpm -r test` green across `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, `ever-zero-cli`. Path: repo root (`package.json` scripts). Depends on all prior tasks.

---

## Dependencies  (which tasks block which)

- **Setup before everything**: T001–T005 precede all of Phase B/C.
- **Tests before impl (TDD)**: each Phase B test precedes its Phase C implementation —
  - T006 → T023–T031 (core types + mapping)
  - T007/T008 → T026 (mapping table + monotonicity); T009 → T033 (default-tier resolution); T010 → T023/T032 (invalid-tier)
  - T011 → T025 (absolute floor / GateDisposition)
  - T012 → T030 (compliance config)
  - T013/T014 → T036/T037 (disposition selection + fail-closed)
  - T015 → T038 (tool scope); T016/T017 → T039 (audit + audit fail-closed)
  - T018 → T040 (kill-switch); T019 → T034 (floor-guard); T020 → T033 (boot resolution)
  - T021 → T035 (framework min-tier handshake); T022 → T041 (CLI verb)
- **Core types before kernel/runtime**: T023–T031 block T032–T047 (kernel + runtime + CLI import the core governance types).
- **Within core**: T023–T025 block T026 (the mapping uses the enum + posture + disposition); T023–T029 block T031 (barrel).
- **Within the kernel**: T030/T032 block T033; T026/T027 block T033/T034; T033 blocks T035.
- **Within the runtime**: T024–T027 block T036; T036 blocks T037/T040; T028 blocks T039; T029 blocks T040.
- **Integration after core impl**: T042 needs T033+T034; T043 needs T036+T037+T042; T044 needs T039+T043; T045 needs T040+T041+T043; T046 needs T032+T039; T047 needs T036.
- **Boundary tasks feeding 047**: T030 (`frameworks` reserved field), T034 (floor-guard tighten-only), T035 (min-tier handshake) deliver the SEAM the `047-compliance-frameworks` registry + packages consume — they deliver the contract/seam, NOT the framework packages.
- **Polish after integration**: T048 needs the full wired path (T042–T047); T049 needs T043; T054 needs T008/T026; T055 (final gate) depends on **all** prior tasks.

---

## Parallel Execution Examples  (concrete `[P]` batches)

**Batch 1 — Setup scaffolding (after T001):** distinct files, no shared state.
```
T002  packages/runtime/src/governance/.gitkeep
T003  packages/{runtime,kernel}/package.json
T004  apps/cli/src/commands/compliance.ts (stub) + command-surface.ts
T005  packages/{core,runtime}/vitest.config.ts + apps/cli/vitest.config.ts
```

**Batch 2 — TDD red corpus (after setup):** all distinct test files.
```
T006  core/governance/__tests__/risk-tier.contract.test-d.ts
T007  core/governance/__tests__/mapping.test.ts
T008  core/governance/__tests__/monotonicity.test.ts
T009  core/governance/__tests__/default-tier.test.ts
T010  core/governance/__tests__/invalid-tier.test.ts
T011  core/governance/__tests__/floor.test.ts
T012  core/onramp/__tests__/compliance-config.test.ts
T013  runtime/governance/__tests__/apply-posture.test.ts
T014  runtime/governance/__tests__/fail-closed.test.ts
T015  runtime/governance/__tests__/tool-scope.test.ts
T016  runtime/governance/__tests__/audit.test.ts
T017  runtime/governance/__tests__/audit-fail-closed.test.ts
T018  runtime/governance/__tests__/kill-switch.test.ts
T019  kernel/lifecycle/__tests__/floor-guard.test.ts
T020  kernel/lifecycle/__tests__/governance-resolve.test.ts
T021  kernel/lifecycle/__tests__/framework-min-tier.test.ts
T022  apps/cli/src/commands/__tests__/compliance.test.ts
```

**Batch 3 — Core governance types (after T006):** sibling type files.
```
T023  core/governance/risk-tier.ts
T024  core/governance/posture.ts
T025  core/governance/gate-disposition.ts
T027  core/governance/provider.ts
T028  core/governance/event.ts
T029  core/governance/kill-switch.ts
```
(then T026 — mapping table + monotonicity — runs after T023–T025; T030 onramp; T031 barrel runs alone after this batch.)

**Batch 4 — Runtime posture application (after core types T023–T031):** independent files.
```
T038  runtime/governance/tool-scope.ts
T039  runtime/governance/audit.ts
T040  runtime/governance/kill-switch.ts
```
(then T036 → T037 run in sequence — `apply-posture` then the gate disposition switch; T041 CLI after T040.)

**Batch 5 — Polish (after the wired path T042–T047):** distinct files.
```
T049  runtime/test/governance-perf.test.ts
T050  runtime/test/governance-edge-cases.test.ts
T051  docs/specs/039-risk-tiers/contracts/{risk-tier.ts, compliance-config.schema.json, governance-seam.contract.md}
T052  docs/specs/039-risk-tiers/spec.md §Clarifications + research.md
T053  docs/operating/risk-tiers.md + packages/core/README.md
T054  core/governance/__tests__/monotonicity.test.ts (export entry)
```
