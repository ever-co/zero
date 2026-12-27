# Tasks: Compliance framework — SEC (`@ever-zero/compliance-sec`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

**Feature key**: `047-compliance-sec` · **Repo**: `ever` (pnpm workspace, Node ≥ 24, TypeScript 5.7, Vitest)

> Scope: one **opt-in compliance-framework package** `packages/plugins/compliance-sec`
> (`@ever-zero/compliance-sec`) mapping the U.S. **SEC** framework — **Reg BI**, **Reg S-P**,
> **Rule 17a-4** — onto the native risk-tier governance ENGINE (`039`). It **registers SEC
> tier-conditional controls BEHIND the `039` `GovernanceProvider` seam** (three families:
> supervision → minimum tier + supervised posture; recordkeeping → a 17a-4 audit profile over the
> engine `AuditSink`; disclosures → a boot-time presence validation). Additive: it CONSUMES the
> `039` engine (min-tier handshake, floor-guard, `AuditSink`) and NEVER forks the gate, the engine,
> or the permission modes. SEC controls may ONLY **tighten** the floor. The SEC is a regulator
> (fine to name); the package certifies nothing + substitutes for no counsel (FR-012). Other
> regulators (FINRA/Fed/CFPB/…) are future packages — **SEC only**. Full SOD is DEFERRED with `039`.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel (different files, no shared state); every task names the concrete file path it touches.
> Order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core → Integration → Polish.
> **TDD rule:** every test file is authored to FAIL before its implementation begins.
>
> Packages this feature creates/consumes (per plan §Project Structure):
> - `packages/plugins/compliance-sec` — **the feature** (opt-in, private/restricted): the SEC
>   `ComplianceFramework` contribution + the three families + the `sec:` config + the least-privilege
>   `needs`. The ONLY place SEC rule data lives (NFR-006).
> - `packages/core` — **consumed**: the `039` governance seam (`GovernanceProvider`, `RiskTier`,
>   `GovernancePosture`, `GovernanceEvent`/`AuditSink`). Types only; not edited here.
> - `packages/kernel` — **consumed**: the `039` `governance-resolve` step + the `floor-guard`
>   (SEC controls register as tightenings) + the `select` waterfall (the `frameworks: [sec]` token).
> - `packages/runtime` — **consumed**: the existing fail-closed gate the engine posture rides; not
>   edited here (the SEC controls ride `039`'s wiring).
> - `apps/cli` — **additive edit**: recognize the `ever.yml` `compliance.frameworks: [sec]`
>   selection + the `sec:` options block in the declarative-selection parse (the kernel never opens
>   `ever.yml`).

---

## Phase A — Setup  (package scaffolding, deps, config plumbing)

- **T001** Scaffold the package `packages/plugins/compliance-sec/`: `package.json` (`name: @ever-zero/compliance-sec`, `publishConfig.access: restricted` (`ever-zero-cli` depends on it, so it publishes), `type: module`, build/typecheck/test scripts), `tsconfig.json` (extends `../../../tsconfig.base.json`), and an empty `src/index.ts` barrel stub. Opt-in — NOT added to any default plugin set. (FR-001/FR-002, CON-001.)

- **T002** `[P]` Declare dependencies (types only): `@ever-zero/core` (the `039` governance seam) and `@ever-zero/plugin` (`definePlugin`/`provides`/`needs`/`ObservabilityPoint`) in `packages/plugins/compliance-sec/package.json`. No regulator SDK, no second gate/audit impl, no other framework package. (Plan §Key dependencies; NFR-005/NFR-006.)

- **T003** `[P]` Create the package source tree as real (empty `.gitkeep`-bearing) folders so paths exist before code lands: `packages/plugins/compliance-sec/src/supervision/.gitkeep`, `.../src/recordkeeping/.gitkeep`, `.../src/disclosures/.gitkeep`, `.../src/rules/.gitkeep`, `.../test/live/.gitkeep`. (Single filesystem ops.)

- **T004** `[P]` Recognize the `ever.yml` `compliance.frameworks: [sec]` selection + the `sec:` options block in the CLI declarative-selection parse (additive; the kernel still never opens `ever.yml`): `apps/cli/src/config/` (the selection parser). The `frameworks` field is the one `039` reserved. (FR-001/FR-013.)

- **T005** `[P]` Ensure the Vitest matrix discovers the new suites: confirm `pnpm -r test` globs `packages/plugins/compliance-sec` and add `packages/plugins/compliance-sec/vitest.config.ts` (creds-free defaults; `test/live/` cred-gated). Path: `packages/plugins/compliance-sec/vitest.config.ts`. (NFR-008.)

---

## Phase B — Tests first  (contract/unit/integration tests written to FAIL before impl — TDD)

> All Phase B tests import the **not-yet-implemented** modules from Phase C and MUST fail (red).
> They encode the spec's Acceptance Scenarios (#1–#14), the contracts' invariants, and the
> quickstart steps. Each test file is a distinct path → most are `[P]`. Every test is **creds-free**
> (an in-memory 17a-4-conforming `AuditSink` + a declared disclosure set); the one live test is
> cred-gated and skips cleanly (NFR-008).

### B1 — Plugin registration behind the `039` seam

- **T006** `[P]` Write `packages/plugins/compliance-sec/test/plugin.test.ts` — assert the default export is a `EverPlugin` that **registers the SEC `ComplianceFramework` behind the `039` `GovernanceProvider` seam** (not a new token/gate), is opt-in (absent from any default set), and removes/changes nothing in `@ever-zero/core`/the `039` engine (FR-001/FR-002/FR-003). Must fail.

- **T007** `[P]` Write `packages/plugins/compliance-sec/test/no-vendor-leak.test.ts` — assert SEC rule data + SEC control types are imported ONLY inside this package and nothing SEC-specific crosses `@ever-zero/core` or the `039` engine seam (the contribution exposes only the generic `039` shape) (NFR-006). Must fail.

- **T008** `[P]` Write `packages/plugins/compliance-sec/test/registry-citizen.test.ts` — register a second stand-in framework alongside SEC and assert SEC behaves as one of several (no exclusivity assumption; the union of tightenings composes) and names **no** regulator other than the SEC (FR-011). Must fail.

### B2 — Supervision (Reg BI)

- **T009** `[P]` Write `packages/plugins/compliance-sec/test/reg-bi-supervision.test.ts` — assert the framework declares a `minimumTier`; at/above it the supervised posture holds (permission-mode default confirm-each-action-or-stricter + consequential capabilities clear the gate with attribution); and the framework cannot set ANY axis laxer than the tier floor (Acceptance #4; FR-004; `039` FR-014). Must fail.

- **T010** `[P]` Write `packages/plugins/compliance-sec/test/framework.test.ts` — assert all three families register as `039` floor-guard-visible **tightenings**, and the `039` minimum-tier handshake errors when the active `risk_tier` is below the SEC minimum (Acceptance #3; FR-004/FR-008; `039` FR-018). Must fail.

### B3 — Recordkeeping (Rule 17a-4)

- **T011** `[P]` Write `packages/plugins/compliance-sec/test/rule-17a4.test.ts` — assert the `Rule17a4AuditProfile` constrains the engine `GovernanceEvent`/`AuditSink` to **write-once** (an in-place update is rejected), **tamper-evident** (a mutated record breaks the chain/sequence), **retention-tagged** (each record carries a retention tag), and **reproducible** (a recorded event can be re-read identically) (Acceptance #5; FR-005). Must fail.

- **T012** `[P]` Write `packages/plugins/compliance-sec/test/audit-fail-closed.test.ts` — assert a sink that cannot satisfy the profile (no write-once / no tamper-evidence / too-short retention) OR is absent **fails closed** on an obligated deployment (refuses / degrades-to-deny — carry `[NEEDS CLARIFICATION]`), and an audit-write failure on an obligated deployment is a governance failure, never a silent drop (Acceptance #6; FR-006; NFR-002). Must fail.

- **T013** `[P]` Write `packages/plugins/compliance-sec/test/audit-tier-interplay.test.ts` — assert the SEC minimum tier already raises the floor to an audit-mandated tier, so the 17a-4 profile is never requested at a tier where the engine emits no governance events (Acceptance #5b; FR-004/FR-005 interplay). Must fail.

### Disclosures (Reg BI + Reg S-P)

- **T014** `[P]` Write `packages/plugins/compliance-sec/test/disclosures.test.ts` — assert the boot-time disclosure validation checks the required Reg BI (relationship/Form-CRS-class + conflicts) and Reg S-P (privacy-notice/safeguards) disclosures are **declared**, surfaces typed **present/missing** findings, and never silently assumes a disclosure is present; a missing required disclosure is NOT reported as complete (Acceptance #7/#8; FR-007). Must fail.

### B5 — Floor invariance + reversibility

- **T015** `[P]` Write `packages/plugins/compliance-sec/test/floor-guard.test.ts` — assert every SEC control passes the `039` kernel floor-guard as a **tightening** (a higher min tier, a stricter audit profile, an added disclosure check), and a hypothetical SEC contribution that would **loosen** any axis the tier set is **rejected** by the floor-guard; a self-improvement-style change cannot lower the SEC floor (Acceptance #9/#11; FR-008; `039` FR-014; Principle 10). Must fail.

- **T016** `[P]` Write `packages/plugins/compliance-sec/test/removal.test.ts` — assert removing the SEC framework returns the deployment cleanly to the bare `039` tier posture (the min-tier raise, the audit profile, the disclosure validation all lift; the tier floor remains) and the append-only 17a-4 record already written is NOT rewritten (Acceptance #10; FR-009; Principle 10). Must fail.

### B6 — Config + secrets + honest coverage

- **T017** `[P]` Write `packages/plugins/compliance-sec/test/config.test.ts` — assert `parseSecConfig` reads the declarative `sec:` block (audit-profile knobs, declared disclosure set, recordkeeping transport NAME) from `ever.yml`; a `secretRef` that looks like an inlined value fails loud; a blank/whitespace secret is treated as **absent**; no value appears inline (FR-010/FR-013; NFR-002; Principle 9). Must fail.

- **T018** `[P]` Write `packages/plugins/compliance-sec/test/honest-coverage.test.ts` — assert the `SecPostureReport` lists the mechanical controls added (the min tier, the audit profile, the disclosure findings) AND states the operator-responsibility boundary (disclosure *content*, record *truth*, in-scope determination), and that the package **certifies nothing** ("SEC-compliant" is never asserted) and fabricates no disclosure/record/status (Acceptance edge; FR-012; Principle 5 spirit). Must fail.

### B7 — Live (cred-gated, skips cleanly)

- **T019** `[P]` Write `packages/plugins/compliance-sec/test/live/sec-recordkeeping.live.test.ts` — `it.skipIf(!hasCred(...))`: drive a real external WORM/archive transport and assert it satisfies the 17a-4 audit profile (write-once/tamper-evident/retention/reproduce) end-to-end; skip cleanly when no transport credential is discoverable (NFR-008). Must fail (when creds present).

---

## Phase C — Core implementation  (make Phase B green; implement strictly to data-model + contracts)

> The package carries the SEC rule data + the three family controls + the `sec:` config + the
> least-privilege `needs`. It registers a `ComplianceFramework` contribution behind the `039` seam;
> it mints no primitive and forks nothing. SEC rule data lives ONLY here (NFR-006).

### C1 — SEC rule data + config + needs (the package's own data)

- **T020** `[P]` Implement the SEC rule registry (Reg BI / Reg S-P / Rule 17a-4 as declarative control data) — the ONLY place SEC rule data lives (NFR-006): `packages/plugins/compliance-sec/src/rules/sec-rules.ts`.

- **T021** `[P]` Implement `parseSecConfig` + `SecConfigSchema` (the `sec:` options block: `auditProfile` knobs, `disclosures` declared set, `recordkeeping.transport` NAME) with `assertNoInlineSecret`; declarative + IO-free (FR-010/FR-013; NFR-002): `packages/plugins/compliance-sec/src/config.ts`.

- **T022** `[P]` Implement `SEC_NEEDS` (frozen least-privilege manifest: net recordkeeping/archive host(s), by-name secrets, fs retention/export scope) (FR-010; NFR-002; Principle 9): `packages/plugins/compliance-sec/src/needs.ts`.

### C2 — The three SEC control families

- **T023** `[P]` Implement the Reg BI **supervision** control: the required `minimumTier` + the supervised-posture assertion (raise-only — never lower any axis the tier set) (FR-004): `packages/plugins/compliance-sec/src/supervision/reg-bi.ts`. Depends on T020.

- **T024** `[P]` Implement the `Rule17a4AuditProfile` — the write-once / tamper-evident / retention-tagged / reproducible constraints over the engine `GovernanceEvent`/`AuditSink` (FR-005): `packages/plugins/compliance-sec/src/recordkeeping/rule-17a4.ts`. Depends on T020.

- **T025** Implement `apply/verify` of the 17a-4 profile against a candidate `AuditSink`: conforming ⇒ accept; non-conforming (no write-once / no tamper-evidence / too-short retention) or absent ⇒ **fail closed** (FR-006; NFR-002): `packages/plugins/compliance-sec/src/recordkeeping/audit-profile.ts`. Depends on T024.

- **T026** `[P]` Implement the Reg BI disclosure requirement set (relationship/Form-CRS-class, conflicts) (FR-007): `packages/plugins/compliance-sec/src/disclosures/reg-bi-disclosures.ts`. Depends on T020.

- **T027** `[P]` Implement the Reg S-P privacy-notice/safeguards requirement (FR-007): `packages/plugins/compliance-sec/src/disclosures/reg-sp.ts`. Depends on T020.

- **T028** Implement `validateDisclosures(declared)` → typed present/missing `DisclosureFinding[]`; never assume present (FR-007/FR-012): `packages/plugins/compliance-sec/src/disclosures/validate.ts`. Depends on T026, T027.

### C3 — The framework contribution + report + plugin

- **T029** Implement `SecComplianceFramework` — the `039` `ComplianceFramework`/`GovernanceProvider` contribution assembling the three families into floor-guard-visible **tightenings** (the `minimumTier`, the 17a-4 profile over the `AuditSink`, the disclosure validation); the contribution exposes only the generic `039` shape (FR-004/005/007/008; NFR-006): `packages/plugins/compliance-sec/src/framework.ts`. Depends on T023, T025, T028.

- **T030** `[P]` Implement `SecPostureReport` — the reviewable list of controls added + the explicit operator-responsibility boundary; certifies nothing, fabricates nothing (FR-012; NFR-004): `packages/plugins/compliance-sec/src/report.ts`. Depends on T029.

- **T031** `[P]` Implement `trace.ts` — surface the `SecPostureReport`/disclosure findings against the host `ObservabilityPoint`/`SpanSink` (no hard OTel dep) (FR-007; NFR-004): `packages/plugins/compliance-sec/src/trace.ts`. Depends on T030.

- **T032** Implement `plugin.ts` — `definePlugin` that registers `SecComplianceFramework` behind the `039` seam, declares `SEC_NEEDS`, sets `enforce`/`apply`; mints no token, forks nothing (FR-001/FR-003): `packages/plugins/compliance-sec/src/plugin.ts`. Depends on T029, T022.

- **T033** Re-export the public surface from the package barrel (default plugin, `SecComplianceFramework`, `SEC_NEEDS`, the `sec` config types, the rule registries) (depends on T020–T032): `packages/plugins/compliance-sec/src/index.ts`.

---

## Phase D — Integration  (register behind the `039` engine end-to-end)

- **T034** Wire the package into a test harness that boots the `039` engine with `compliance: { risk_tier, frameworks: [sec] }`: assert the SEC contribution is registered at the `039` `governance-resolve` step and passes the kernel `floor-guard` as tightenings (the engine + kernel wiring is `039`'s; this only exercises the registration path) (FR-001/FR-008; `039` FR-014). Path: `packages/plugins/compliance-sec/test/integration/resolve.test.ts` + `packages/plugins/compliance-sec/src/plugin.ts`. Depends on T032.

- **T035** Wire the Reg BI **supervision** end-to-end: the SEC `minimumTier` raises the supervised floor via the `039` handshake — below it the engine errors; at/above it the supervised permission-mode/gate posture holds; the SEC control can only tighten (FR-004; `039` FR-018). Path: `packages/plugins/compliance-sec/src/supervision/reg-bi.ts` + the integration harness. Depends on T023, T034.

- **T036** Wire the **Rule 17a-4** audit profile end-to-end: at the audit-mandated tier the SEC minimum guarantees, every engine `GovernanceEvent` is recorded in 17a-4 form through the configured (conforming) `AuditSink`; a non-conforming/absent sink fails closed (FR-005/FR-006; NFR-002). Path: `packages/plugins/compliance-sec/src/recordkeeping/audit-profile.ts` + the integration harness. Depends on T025, T034.

- **T037** Wire the **disclosure** validation end-to-end: at boot the SEC framework validates the declared disclosure set and surfaces present/missing findings through `trace.ts`; a missing required disclosure is reported, never assumed complete (FR-007; Acceptance #8). Path: `packages/plugins/compliance-sec/src/disclosures/validate.ts` + `packages/plugins/compliance-sec/src/trace.ts` + the integration harness. Depends on T028, T031, T034.

- **T038** Read the `sec:` block + the recordkeeping transport secret BY NAME from `ever.yml` at boot and resolve it through the secrets provider, never inline; blank ⇒ absent (FR-010; NFR-002; Principle 9). Path: `apps/cli/src/config/` (selection parse) + `packages/plugins/compliance-sec/src/config.ts`. Depends on T021, T004.

- **T039** Wire **clean removal**: removing `sec` from `compliance.frameworks` lifts all SEC controls and returns the deployment to the bare `039` tier posture, with the append-only 17a-4 record intact (FR-009; Principle 10). Path: `packages/plugins/compliance-sec/src/plugin.ts` + the integration harness. Depends on T032, T034.

---

## Phase E — Polish  (docs, perf, edge cases, eval hooks, contracts)

- **T040** Run the full quickstart (`./quickstart.md`) end-to-end against the wired package and assert "Done when" holds: bare engine ⇒ zero SEC cost; `frameworks: [sec]` ⇒ supervised posture holds + 17a-4-form records + present/missing disclosure findings; a tier below the SEC minimum ⇒ the engine errors; a loosening contribution ⇒ floor-guard rejects; removal ⇒ clean return with the prior record intact; the `SecPostureReport` certifies nothing. Path: `docs/specs/047-compliance-sec/quickstart.md` (verification run) + `packages/plugins/compliance-sec/test/sec.e2e.test.ts`.

- **T041** `[P]` Perf assertion (NFR-007): the SEC controls resolve at most once at boot and add NO new per-request decision beyond the disposition the engine's gate already evaluates; the disclosure validation runs once at boot, off the hot path. Path: `packages/plugins/compliance-sec/test/sec-perf.test.ts`.

- **T042** `[P]` Edge-case tests: a capability permitted by the tier but requiring confirmation/denial under the SEC supervisory control (most-restrictive wins, the gate stays authoritative); the active tier already mandates audit with the bare profile and SEC UPGRADES it (never downgrades); a too-short-retention conforming-shaped sink still fails the profile; SEC enabled on a non-regulated surface still applies its controls (governs by selection, not inference). Path: `packages/plugins/compliance-sec/test/sec-edge-cases.test.ts`.

- **T043** `[P]` Author the three contract files referenced by `plan.md` Phase 1: `contracts/compliance-sec.ts` (the typed `SecComplianceFramework` ⊨ the `039` contribution + the `Rule17a4AuditProfile` + the disclosure validation + the `SecPostureReport`; `LOAD-BEARING INVARIANT:` register behind the `039` seam + tighten-only + certify-nothing), `contracts/sec-config.schema.json` (the `compliance.frameworks: [sec]` + `sec:` options block; secrets by name; `$id` under `https://zero.ever.co/schemas/047/…`), and `contracts/rule-17a4-audit-profile.schema.json` (the write-once/tamper-evident/retention/reproduce form over a `GovernanceEvent`/`AuditSink`; `$comment` to Rule 17a-4 + Principle 6). Paths: `docs/specs/047-compliance-sec/contracts/compliance-sec.ts`, `.../contracts/sec-config.schema.json`, `.../contracts/rule-17a4-audit-profile.schema.json`.

- **T044** `[P]` Document the seven open `[NEEDS CLARIFICATION]` items as a Governance checklist (raise-vs-require the SEC minimum tier [shared with `039`]; refuse-vs-degrade on a missing/non-conforming 17a-4 sink [shared with `039`]; hard-vs-advisory on a missing disclosure; deployment-wide vs per-scope SEC; the concrete 17a-4 retention windows + operator-configurability; the declared-disclosure vocabulary; the minimum attributable actor [inherits `039`]) and reference each at the affected module as `TODO: [NEEDS CLARIFICATION]`. Path: `docs/specs/047-compliance-sec/spec.md` §Clarifications (of record) + `research.md`.

- **T045** `[P]` Author the integration-framework docs page + the package README: how to select `compliance-sec` in `ever.yml`, the three families (Reg BI supervision, Rule 17a-4 recordkeeping, Reg BI/Reg S-P disclosures), how to read a 17a-4 record and the `SecPostureReport`, and the honest operator-responsibility boundary — naming the SEC + the named rules, framed strictly as integration (the package certifies nothing). Paths: `docs/operating/compliance-sec.md` (new, with frontmatter) + `packages/plugins/compliance-sec/README.md`.

- **T046** `[P]` Eval-harness hook: expose the floor-invariance + 17a-4-form + disclosure-validation suites so feature `017` (eval harnesses) can run them as a regression gate, asserting the SEC floor is invariant under self-improvement (Principle 10) WITHOUT coupling the package to the self-improvement eval gate. Path: `packages/plugins/compliance-sec/test/floor-guard.test.ts` (exportable suite entry).

- **T047** Final typecheck + full suite: `pnpm -r typecheck && pnpm -r test` green across `@ever-zero/compliance-sec` (+ the `@ever-zero/core`/`@ever-zero/kernel`/`apps/cli` it consumes/touches). Path: repo root (`package.json` scripts). Depends on all prior tasks.

---

## Dependencies  (which tasks block which)

- **Setup before everything**: T001–T005 precede all of Phase B/C.
- **Tests before impl (TDD)**: each Phase B test precedes its Phase C implementation —
  - T006 → T032/T033 (plugin + barrel); T007 → T029/T020 (no-vendor-leak / rule data confinement); T008 → T029/T032 (registry citizen)
  - T009 → T023 (Reg BI supervision); T010 → T029 (framework contribution + min-tier handshake)
  - T011 → T024 (17a-4 profile); T012 → T025 (audit fail-closed); T013 → T023/T024 (tier interplay)
  - T014 → T026/T027/T028 (disclosures)
  - T015 → T029 (floor-guard tighten-only); T016 → T032/T039 (removal)
  - T017 → T021 (config); T018 → T030 (honest report)
  - T019 → T025 (17a-4 profile over a real transport)
- **Package data before the families**: T020 (rule data) blocks T023/T024/T026/T027; T021 (config) + T022 (needs) feed T032.
- **Families before the contribution**: T023 + T025 + T028 block T029; T024 blocks T025; T026/T027 block T028.
- **Contribution before plugin/report/trace**: T029 blocks T030/T031/T032; T030 blocks T031; T029+T022 block T032; T020–T032 block T033 (barrel).
- **Integration after core impl**: T034 needs T032; T035 needs T023+T034; T036 needs T025+T034; T037 needs T028+T031+T034; T038 needs T021+T004; T039 needs T032+T034.
- **Boundary with `039`**: T029 (the `ComplianceFramework` contribution), T034 (registration at `governance-resolve`), T035 (the min-tier handshake), T036 (the 17a-4 profile over the engine `AuditSink`) all CONSUME the `039` seam/kernel wiring — they exercise the engine's contract, they do NOT edit the engine.
- **Polish after integration**: T040 needs the full wired path (T034–T039); T041 needs T034; T046 needs T015/T029; T047 (final gate) depends on **all** prior tasks.

---

## Parallel Execution Examples  (concrete `[P]` batches)

**Batch 1 — Setup scaffolding (after T001):** distinct files, no shared state.
```
T002  packages/plugins/compliance-sec/package.json (deps)
T003  packages/plugins/compliance-sec/src/{supervision,recordkeeping,disclosures,rules}/.gitkeep + test/live/.gitkeep
T004  apps/cli/src/config/ (frameworks + sec selection parse)
T005  packages/plugins/compliance-sec/vitest.config.ts
```

**Batch 2 — TDD red corpus (after setup):** all distinct test files.
```
T006  compliance-sec/test/plugin.test.ts
T007  compliance-sec/test/no-vendor-leak.test.ts
T008  compliance-sec/test/registry-citizen.test.ts
T009  compliance-sec/test/reg-bi-supervision.test.ts
T010  compliance-sec/test/framework.test.ts
T011  compliance-sec/test/rule-17a4.test.ts
T012  compliance-sec/test/audit-fail-closed.test.ts
T013  compliance-sec/test/audit-tier-interplay.test.ts
T014  compliance-sec/test/disclosures.test.ts
T015  compliance-sec/test/floor-guard.test.ts
T016  compliance-sec/test/removal.test.ts
T017  compliance-sec/test/config.test.ts
T018  compliance-sec/test/honest-coverage.test.ts
T019  compliance-sec/test/live/sec-recordkeeping.live.test.ts
```

**Batch 3 — Package data (after the red corpus):** sibling data/config files.
```
T020  compliance-sec/src/rules/sec-rules.ts
T021  compliance-sec/src/config.ts
T022  compliance-sec/src/needs.ts
```

**Batch 4 — The three families (after T020):** independent family files.
```
T023  compliance-sec/src/supervision/reg-bi.ts
T024  compliance-sec/src/recordkeeping/rule-17a4.ts
T026  compliance-sec/src/disclosures/reg-bi-disclosures.ts
T027  compliance-sec/src/disclosures/reg-sp.ts
```
(then T025 — the 17a-4 apply/verify — after T024; T028 — validateDisclosures — after T026/T027; then T029 the contribution after T023+T025+T028; then T030/T031/T032 and T033 barrel.)

**Batch 5 — Polish (after the wired path T034–T039):** distinct files.
```
T041  compliance-sec/test/sec-perf.test.ts
T042  compliance-sec/test/sec-edge-cases.test.ts
T043  docs/specs/047-compliance-sec/contracts/{compliance-sec.ts, sec-config.schema.json, rule-17a4-audit-profile.schema.json}
T044  docs/specs/047-compliance-sec/spec.md §Clarifications + research.md
T045  docs/operating/compliance-sec.md + packages/plugins/compliance-sec/README.md
T046  compliance-sec/test/floor-guard.test.ts (export entry)
```
