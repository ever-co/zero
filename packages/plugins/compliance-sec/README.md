# @ever-zero/compliance-sec

**Opt-in SEC compliance-framework plugin for Ever Zero.** It maps the U.S. Securities and Exchange
Commission (SEC) regulatory framework — **Regulation Best Interest (Reg BI)**, **Regulation S-P
(Reg S-P)**, and **Rule 17a-4** — onto Ever Zero's native risk-tier governance engine (`039-risk-tiers`).

> **This package provides mechanical controls only. It does not certify SEC compliance and is not
> legal advice.** It encodes the SEC's *published rule text* as declarative control data and reports
> honestly where a control remains the operator's responsibility (FR-012). `certifiesCompliance` is
> always `false`.

This is an **integration**, framed strictly as integration: Ever Zero *integrates* the SEC framework; it
is its own implementation, and the SEC controls are never a default. The SEC
is a regulator, so it is named directly — and it is the **only** regulator,
and Reg BI / Reg S-P / Rule 17a-4 the **only** rules, this package names (FR-011). The SEC name, the
named rules, and all SEC rule data live **only** in this package; no SEC type crosses `@ever-zero/core` or
the 039 engine seam (NFR-006).

## How it relates to the engine

The native 039 governance engine is always-on and generic — it names no regulator. This package mints
**no** new governance primitive. It registers SEC-specific, tier-conditional controls **behind** the
engine's existing `GovernanceProvider` seam, where they compose with — and may only **tighten** — the
posture the declared `risk_tier` already selects (the 039 kernel floor-guard, FR-014). A loosening
contribution is rejected by the engine; a self-improvement commit can never lower the SEC floor
(Principle 10).

Three SEC-anchored control families, each binding a control the engine already owns:

| Family | SEC rule | Maps to (039) | Behavior |
| --- | --- | --- | --- |
| **Supervision** | Reg BI (supervisory duty) | a minimum `RiskTier` | raises the supervisory floor (proposed `high`); **raise-only** (FR-004) |
| **Recordkeeping** | Rule 17a-4 (WORM) | a profile over `GovernanceEvent` / `AuditSink` | write-once, tamper-evident, retention-tagged, reproducible; a non-conforming/absent sink **fails closed** (FR-005/FR-006) |
| **Disclosures** | Reg BI + Reg S-P | a boot-time presence validation | typed present/missing findings — **presence, never content** (FR-007) |

## Opt-in selection

The framework is selected by listing its token in the 039 `compliance.frameworks` array in `ever.yml`:

```yaml
compliance:
  risk_tier: high
  frameworks: ["@ever-zero/compliance-sec"]
# optional, package-owned options block (validated by src/contract.schema.json):
compliance_sec:
  disclosures:
    present: ["relationship", "conflicts", "privacy-notice"]
```

**Do nothing and nothing changes.** Without the token, the deployment runs on the bare 039 risk-tier
posture with zero SEC controls and no SEC dependency (FR-002; OSS-only defaults; NFR-001). All
`compliance_sec` keys are optional with safe defaults; secrets are referenced **by name** only
(Principle 9, FR-010). The default creds-free path uses an in-memory Rule 17a-4-conforming sink and
needs no network, secret, or filesystem (NFR-008).

## Contract

The authoritative contract surface is vendored from the spec into this package:

- [`src/contract.ts`](./src/contract.ts) — the TypeScript shape surface
  (`SecFrameworkContribution`, `Sec17a4AuditProfile`, `DisclosureRequirement`, `SecPostureReport`, …).
- [`src/contract.schema.json`](./src/contract.schema.json) — the `ever.yml` `compliance_sec`
  options block.

The spec copies under `docs/specs/047-compliance-sec/contracts/` are **authoritative**; the vendored
copies are byte-faithful (the contract's illustrative engine-types import is rebound to the real
`@ever-zero/core/governance` subpath, type-only).

## Public API

The default export is the opt-in `EverPlugin` (`secCompliancePlugin`). The package contributes its
controls **behind** the 039 governance seam via a framework-contribution **adapter** — it never wins
the `GovernanceProviderRef` token (the engine is always-on, FR-001/FR-003), so `provides` is empty.

```ts
import secCompliancePlugin, {
  // Supervision (Reg BI)
  SEC_MINIMUM_TIER, meetsSecMinimum, supervisedTighten,
  // Supervision (Reg BI) — the canonical named control module (U4)
  REG_BI_MINIMUM_TIER, regBiSupervisedTighten, raiseToSecMinimum,
  // Recordkeeping (Rule 17a-4)
  defaultSec17a4Profile, sinkConformsTo17a4, recordableUnder17a4, inMemorySec17a4Sink,
  // Recordkeeping (Rule 17a-4) — the canonical named profile + apply/verify handshake (U4)
  RULE_17A4_REF, RULE_17A4_RETENTION_FLOOR_YEARS, rule17a4Profile,
  verify17a4Conformance, assert17a4Conformance,
  // Disclosures (Reg BI + Reg S-P)
  validateDisclosures,
  // Disclosures — the canonical named family sets + the union validate module (U4)
  REG_BI_DISCLOSURES, REG_SP_DISCLOSURES, SEC_REQUIRED_DISCLOSURES, validateSecDisclosures,
  // the contribution + the kernel framework-registry adapter + the honest report
  buildSecContribution, toFrameworkContribution, contributeSec, secPostureReport,
  // the honest report module (U5) + the operator-responsibility boundary constant
  SEC_OPERATOR_RESPONSIBILITIES,
  // trace — surface the report + disclosure findings on the host observability seam (U5)
  traceSecPosture,
  // the declarative config parser (secrets by NAME)
  parseSecConfig,
  // the SEC rule registry (the ONLY place SEC rule DATA lives) + the least-privilege needs manifest
  SEC_RULE_REGISTRY, secRule, SEC_NEEDS, secNeedsFor,
  // the exportable eval-harness regression gate (U6) — feature 017 runs these (floor-guard injected)
  assertSecFloorInvariant, assertSec17a4FormInvariant, assertSecDisclosureInvariant, runSecEvalRegressionGate,
} from "@ever-zero/compliance-sec";
```

`SEC_RULE_REGISTRY` is the single confinement point for SEC rule **data** — each fixed `SecRuleRef`
(Reg BI / Reg S-P / Rule 17a-4) mapped to its title, published citation, and the control families it
grounds (provenance for the honest report, FR-012; no SEC string crosses the seam, NFR-006). `secRule`
looks one up by token. `SEC_NEEDS` is the **empty-by-default** frozen least-privilege manifest — the
creds-free in-memory path needs no network/secret/filesystem (NFR-008); `secNeedsFor(config, transport)`
derives a widened manifest **only** for an opt-in external WORM/archive transport (a network host + the
by-name transport secret; never the data repo, P1).

`toFrameworkContribution(buildSecContribution(config?))` projects the SEC contribution onto the
kernel's existing generic framework placeholder `{ name, minTier?, tighten? }`; the kernel's
`resolveGovernance` / `floorGuard` then run the real minimum-tier handshake (FR-018) and tighten-only
floor (FR-014) — no kernel edit required (additive-later when the kernel threads `frameworks` from the
selection). The `Sec17a4` conformance check and the disclosure presence validation are
package-internal checks layered around the engine; a non-conforming/absent 17a-4 sink **fails closed**.

`parseSecConfig` reads the package's own `compliance_sec` block and treats `audit.transportSecret` as
a **name only** — a blank/whitespace value is absent (fail loud) and an inlined secret value is
rejected (Principle 9). `secPostureReport(...)` is honest: `certifiesCompliance` is always `false`
and `operatorResponsibilities` is non-empty.

The U5 wiring layer homes the honest report in `src/report.ts` (`secPostureReport` re-exported through
`framework.ts` so both paths share one source of truth) with the named `SEC_OPERATOR_RESPONSIBILITIES`
boundary, and adds `src/trace.ts` — `traceSecPosture(report, sink?)` emits one `posture` event (always
`certifiesCompliance: false`, FR-012) plus one `disclosure` event per finding onto a structural
observability sink (`SecTraceSink` mirrors the host `ObservabilityPoint` `{ name, emit }` shape with **no
hard OTel dependency**; a missing required disclosure is surfaced, never assumed complete, FR-007). It is
a no-op when no sink is supplied. The package-internal integration tests (`test/integration/`) boot the
**real** kernel `resolveGovernance` with the adapted SEC contribution to exercise the genuine FR-018
handshake + FR-014 floor-guard offline, proving the registration, supervision, 17a-4, disclosure, and
clean-removal paths without editing the engine.

The U4 named family modules are the canonical, by-path control definitions tasks.md fixes (T023–T028):
`src/supervision/reg-bi.ts` (the Reg BI supervised posture stated in full — `permissionModeDefault`
defaults to `"prompt"` / confirm-each-action-or-stricter and `gateDisposition` to `"ask"`, plus
`raiseToSecMinimum`, raise-only), `src/recordkeeping/rule-17a4.ts` (the canonical 17a-4 profile builder
+ `RULE_17A4_REF` / `RULE_17A4_RETENTION_FLOOR_YEARS`), the `verify17a4Conformance` / fail-closed
`assert17a4Conformance` apply/verify handshake over a candidate `AuditSink` (an absent sink is
non-conforming on every axis), and `src/disclosures/{reg-bi-disclosures,reg-sp,validate}.ts` (the Reg BI
+ Reg S-P required sets and the union `SEC_REQUIRED_DISCLOSURES` the presence validation runs against).
These delegate to the U2 entries so each shape/algorithm has exactly one source of truth.

## Eval-harness regression gate (feature 017)

`src/eval-harness.ts` exposes the SEC invariants as **pure, throw-on-violation** checkers so feature 017
(eval harnesses) can run them as a regression gate **without** coupling the package to the self-improvement
eval gate and **without** a test-framework dependency — mirroring `@ever-zero/core`'s
`assertGovernanceFloorInvariant`:

- `assertSecFloorInvariant(floorGuard, baseHigh, baseCritical)` — every SEC control is tighten-only; a
  loosening contribution is rejected by the **039 floor-guard the caller injects** (the package adds no
  second guard, NFR-005; the SEC floor is invariant under self-improvement, Principle 10).
- `assertSec17a4FormInvariant()` — the default Rule 17a-4 profile asserts all four axes; the conforming
  in-memory sink conforms; an absent sink fails closed (FR-005/FR-006).
- `assertSecDisclosureInvariant()` — a required disclosure declared present reads `present`; a withheld one
  surfaces a `missing` finding (FR-007).
- `runSecEvalRegressionGate(floorGuard, baseHigh, baseCritical)` — composes all three; throws on the first
  violation (run-it-throws-fails-the-gate).

The 039 `floorGuard` is **injected** (not imported) to keep the package kernel-decoupled — feature 017
passes the real kernel guard. See `test/floor-guard.test.ts` for the in-package run.

## More

Operator guide: [`docs/operating/compliance-sec.md`](../../../docs/operating/compliance-sec.md) — how to
select the framework, read a 17a-4 record + the `SecPostureReport`, and the operator-responsibility
boundary. Open governance items (the seven `[NEEDS CLARIFICATION]` defaults) are recorded in
`docs/specs/047-compliance-sec/spec.md` §Clarifications (Governance checklist) + `research.md`.

## Status

U1 (scaffold + plumbing) + U2 (the three control families, the framework adapter, the config parser,
the honest posture report, and the opt-in plugin entry) + U3 (the SEC rule registry, the config parser,
and the least-privilege `needs` manifest) + U4 (the canonical named control-family modules —
Reg BI supervision, the Rule 17a-4 profile + apply/verify handshake, and the Reg BI/Reg S-P disclosure
sets + union validation — TDD to green) + U5 (the canonical honest report module, the observability
trace, and the end-to-end integration harness driving the real kernel resolve — TDD to green) + U6
(polish: the quickstart end-to-end suite, the perf + edge-case suites, the exportable eval-harness
regression gate for feature 017, the finalized vendored-contract headers, the Governance checklist of
record, and the operator guide — TDD to green). The package surface is complete.
