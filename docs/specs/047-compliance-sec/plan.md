# Implementation Plan: Compliance framework — SEC (`@ever-zero/compliance-sec`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: one **opt-in compliance-framework package** `packages/plugins/compliance-sec`
> (`@ever-zero/compliance-sec`) that maps the U.S. **SEC** regulatory framework — **Reg BI**,
> **Reg S-P**, **Rule 17a-4** — onto the native risk-tier governance ENGINE (`039`). **Delta**: a
> new plugin package only; it **registers SEC tier-conditional controls BEHIND the `039`
> `GovernanceProvider` seam** and breaks nothing. Three control families: **supervision** (Reg BI →
> a required minimum tier + the engine's supervised permission-mode/gate posture), **recordkeeping**
> (Rule 17a-4 → a write-once / tamper-evident / retention-tagged / reproducible **audit profile**
> over the engine's swappable `AuditSink`), **disclosures** (Reg BI + Reg S-P → a boot-time
> **disclosure-presence validation**). **Integration, never derivation**: Ever Zero integrates the SEC's
> **published rule text** as declarative control data; the SEC is a regulator (fine to name); the
> package never claims to *be* compliant for the operator and never substitutes for counsel
> (FR-012). **Out of scope**: the engine + seam itself (`039`), the policy gate internals
> (`016`/`027`), the permission modes (`006`), the concrete 17a-4 audit-sink *transport* (a
> swappable plugin/config), any **other regulator** (FINRA/Fed/CFPB/… are future packages — SEC
> only), and full **SOD** (deferred with `039`). **Opt-in / OSS-default-preserving**: the
> bare risk-tier engine stays the zero-cost default; SEC code loads only when the framework token is
> selected in `ever.yml`. Every claim traces to the design, a named
> SEC rule, or a Constitution principle; nothing invented. Genuine gaps are `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM, pnpm 9, Turborepo** | Matches the monorepo (`tsconfig.base.json`, ES2023/NodeNext, `"type":"module"`, `.js` import specifiers) every package extends; the package is pure-TS, runtime-agnostic, resolved wherever the kernel boots (Principle 12). |
| Package | **`@ever-zero/compliance-sec` under `packages/plugins/` (dir `compliance-sec/`), private/`restricted`, opt-in** | Mirrors every other plugin package; never in the default plugin set. The compliance-framework analogue of the `@ever-zero/deploy-vercel` integration-plugin precedent (CON-001). The SEC is a regulator, so naming it is allowed. |
| Engine attached behind | **`provides`/registers SEC controls behind the `039` `GovernanceProvider` seam — it does NOT mint a token or a gate** | the risk-tier ENGINE is core; FRAMEWORKS are separate opt-in packages registering controls behind its seam (`039` FR-017). This package implements a `ComplianceFramework` contribution the `039` floor-guard consumes; it never forks the gate or the engine (FR-003; `039` FR-014/FR-019). |
| Selection | **A `frameworks` token on the `ever.yml` `compliance:` block (`compliance: { risk_tier, frameworks: [sec] }`)** | `039` reserved the `frameworks` field for exactly this (`039` contract `compliance-config.schema.json`); the kernel reads the selection through the existing declarative-selection waterfall (`config/select.ts`), never opening `ever.yml` itself (Principle 1/9; FR-001/FR-013). |
| Supervision (Reg BI) | **Declare a `minimumTier` the framework requires; reuse the engine's supervised posture (permission-mode default + gate disposition + tool scope) — raise the floor, never lower an axis** | Reg BI / Exchange Act supervisory duty maps onto the tier→mode/gate/scope mapping that already ships. The framework adds a minimum-tier handshake (`039` FR-018) so the supervised posture cannot be configured away (FR-004). No new mode/gate is introduced. |
| Recordkeeping (Rule 17a-4) | **A `Rule17a4AuditProfile` constraining the engine's `GovernanceEvent`/`AuditSink`: write-once, tamper-evident (hash-chained / sequence-numbered), retention-tagged, reproducible — a PROFILE over the existing audit, not a new sink** | Rule 17a-4 is the WORM books-and-records rule; the engine already emits `GovernanceEvent`s through a swappable `AuditSink` at audit-mandated tiers (`039` FR-010). The framework constrains the sink's *form*; a non-conforming/absent sink fails closed (FR-005/FR-006; NFR-002). The concrete WORM transport is a swappable plugin/config (out of scope). |
| Disclosures (Reg BI + Reg S-P) | **A boot-time `validateDisclosures(declared)` over a declared SEC disclosure set → typed present/missing findings; never a silent assumption** | Reg BI's disclosure obligation + Reg S-P's privacy-notice/safeguards posture become a presence validation run once at boot (off the hot path, NFR-007); findings are attributable + reviewable (FR-007; honest-seams, Principle 5 spirit). The validation checks **presence/declaration**, not disclosure *content* (out of scope, FR-012). |
| Floor invariance | **Every SEC control is a TIGHTENING the `039` kernel floor-guard accepts; a loosening one is rejected; self-improvement cannot lower it** | `039` FR-014 makes the tier a kernel-enforced floor where contributions may only tighten; the SEC controls (higher min tier, stricter audit profile, added checks) are tightenings by construction; the floor is invariant under self-improvement (Principle 10; FR-008). |
| Resolution timing | **Boot-time, with the engine's tier resolution (the `039` resolve phase); never per-request** | `039` resolves the posture once at boot; the SEC contribution is registered + resolved there. No new hot-path decision beyond the disposition the engine's gate already evaluates (NFR-007; inherits `039` NFR-007/FR-015). |
| Honest coverage | **A `SecPostureReport` listing the controls added (min tier, audit profile, disclosure findings) + an explicit operator-responsibility boundary; the package certifies NOTHING** | FR-012 / honest-seams: the package provides mechanical controls and reports what remains the operator's/counsel's responsibility (disclosure *content*, record *truth*, in-scope determination); it never fabricates a "compliant" status (Principle 5 spirit; Principle 10 reviewability). |
| Config contract | **An `sec`-scoped options block under `compliance:` (audit-profile knobs, declared disclosure set, recordkeeping transport NAME) — declarative, IO-free** | Principle 1/9: declarative `ever.yml`, never `ever.config.ts`; secrets by name (FR-010/FR-013). Validated at the kernel `select` phase alongside the `039` `risk_tier`. |
| No vendor/standard edge | **SEC rule data + SEC control shapes imported ONLY in this package; nothing crosses `@ever-zero/core` or the `039` engine** | Mirrors `043` NFR-005: the core + engine stay regulator-free; they see only the generic `ComplianceFramework`/`GovernanceProvider` contribution shape (NFR-006). |
| Secrets | **By name, least-privilege `needs` manifest** | The package declares `needs { net: [recordkeeping/archive host], secrets: [archive/attestation transport names], fs: [retention/export dir] }`; blank credential ⇒ ABSENT; mirrors `@ever-zero/deploy-vercel`'s by-name posture (FR-010; NFR-002; Principle 9). |
| Testing | **Vitest** — a creds-free suite over an in-memory 17a-4-conforming `AuditSink` + a declared disclosure set: the supervised-posture raise, the 17a-4 record form (write-once/tamper-evident/retention/reproduce), the disclosure validation, the floor-guard tighten-only behavior, clean removal; a cred-gated `test/live/` MAY drive a real WORM/archive transport | Vitest is the monorepo runner; the green suite needs no live creds (`CLAUDE.md` "creds-free by design"); live tests `it.skipIf(!hasCred(...))` like `@ever-zero/deploy-vercel`'s `test/live/`. COMPLETENESS-PROGRAM = REAL-tested (NFR-008). |
| Storage | **None of its own** | The package persists nothing; the 17a-4 record lives in the swappable conforming sink (a transport plugin/config); the framework only constrains its form (NFR-002). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, **types**) — the `GovernanceProvider`/`GovernancePosture`/`RiskTier`/`GovernanceEvent`/`AuditSink` governance seam slice (`core/src/governance/`, added by `039`) the SEC controls contribute behind, and the `Untrusted<T>` brand. Imported as types only — no SEC type crosses it (NFR-006).
- `@ever-zero/plugin` (workspace) — `definePlugin`, the `provides`/`needs`/`PluginContext` surface, and `ObservabilityPoint` for surfacing the `SecPostureReport`/findings (`plugin/src/{define-plugin,types,points}.ts`). The package is a normal `EverPlugin` selected by token.
- The **`039-risk-tiers` engine** (workspace, via `@ever-zero/core`/`@ever-zero/kernel`) — the `ComplianceFramework`/minimum-tier handshake (`039` FR-018), the kernel **floor-guard** (`packages/kernel/src/lifecycle/floor-guard.ts` — SEC controls tighten only, `039` FR-014), and the boot-time `governance-resolve` step (`packages/kernel/src/lifecycle/governance-resolve.ts`) the SEC contribution registers into. Consumed at its public seam; the engine is not edited.
- `@ever-zero/kernel` (workspace) — reads the `frameworks: [sec]` selection at `select` (`config/select.ts`) and resolves the SEC contribution at the `039` resolve phase; the framework registers behind the seam, the kernel wiring is the engine's (`039`).

The package deliberately does **not** depend on: any other framework package or regulator data set (SEC only — FR-011); a second policy-gate or audit implementation (it reuses the `039`/`016` gate + `AuditSink` — NFR-003/NFR-005); a concrete external WORM/SIEM/archive client (the conforming sink is a swappable transport, secrets-by-name); or any code in the data repo (Principle 1 — `compliance:` is declarative `ever.yml`). Each is recorded as a deliberate boundary, not an omission.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The SEC selection + the `sec`-scoped options (audit-profile knobs, declared disclosure set, recordkeeping transport NAME) are declarative `ever.yml` (FR-013, NFR-004); the framework needs no `ever.config.ts` and no code in the data repo. The SEC rule data ships **inside the package** (the package is plugin code, not the data repo); the audit trail it constrains is data (an attributable, append-only 17a-4 record read like a description), and the posture is configuration, never executable config. |
| 2 | The Agent is the request handler | **NA (boundary honored)** | The framework governs *what the Agent may do under SEC rules* (which capabilities clear, under which supervised mode/scope, with which record form); it does not become the handler nor a build-time step. The Agent stays the request handler; the SEC controls are a runtime governance discipline around it, registered behind the `039`/`016`/`027` boundary. |
| 3 | Probabilistic planning, deterministic output | **NA (supportive)** | The SEC controls are fully deterministic (a fixed minimum tier, a fixed audit-profile form, a presence check over a declared set); they constrain capability execution + record form, never touching the constrained-decode → typed-`Output` path. They make governance *more* deterministic (one selection → a fixed set of tightenings), never less. |
| 4 | Cache-first; inference is the exception | **PASS (boundary)** | The SEC controls resolve **once at boot** with the engine's tier resolution and add **no new hot-path decision** (NFR-007) — the per-request gate already runs on every primitive access (`039` NFR-007). The 17a-4 profile adds form constraints to records already written at audit-mandated tiers; the disclosure validation runs once at boot. No inference is introduced on the default path. |
| 5 | No hallucinated facts — everything grounded | **NA (boundary honored — anti-fabrication spirit upheld)** | Fact provenance is `002`/`005`. This package governs capability execution + record form, not fact provenance; its honest-coverage rule (FR-012) is the same anti-fabrication discipline — it never fabricates a disclosure, a record, or a "SEC-compliant" status, and surfaces present/missing findings + the operator-responsibility boundary truthfully (honest-seams). It never executes instructions injected through data (the gate it tightens is precisely that boundary, Principle 6). |
| 6 | Sandboxed execution; policy gate before anything executes | **PASS (this feature STRENGTHENS Principle 6)** | The SEC framework only **tightens** the existing fail-closed gate's posture (a higher supervised floor, deny/confirm contributions the gate enforces) — it adds no second gate and no bypass (FR-003/FR-004; `039` FR-019/NFR-001). Every SEC-mandated control **fails closed** (NFR-002): a 17a-4-non-conforming or absent audit sink refuses the obligated deployment; an audit-write failure is a governance failure, never a silent drop; a too-short retention is non-conforming. The absolute floor (the gate always exists, never bypassable, sandbox/no-iframe invariant) holds — the SEC controls can only raise it. Additive hardening on top of P6, never a relaxation. |
| 7 | One source, every audience — bi-modal | **NA (boundary honored)** | Projection per audience is `018`. The SEC controls are audience-agnostic — they govern capability execution + record form before any projection; the same posture applies whether the audience is a human UI or an agent surface. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The SEC framework is a token-selected, runtime-installed package registering behind the swappable `039` `GovernanceProvider` seam — not the fixed substrate. Selecting/removing it touches neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor the `039` engine nor any other plugin (FR-003; NFR-003). Compliance frameworks are exactly the "opt-in package behind a seam" pattern the design prescribes; the registry is extensible (other regulators are future packages, FR-011). |
| 9 | Plugins install at runtime, least privilege, secrets by name | **PASS (central)** | The SEC framework is an opt-in package selected by token in `ever.yml`, kernel-loaded, declaring a least-privilege `needs` manifest (the recordkeeping/archive host, the by-name secrets, the retention/export fs scope) — granted exactly by the kernel (FR-001/FR-010). Its controls express least privilege directly (a higher supervised floor → a narrower default grant) and are a **kernel-enforced tightening** behind the floor-guard (FR-008; `039` FR-014). Recordkeeping/attestation transport secrets are **by name**; blank ⇒ absent (FR-010; NFR-002). |
| 10 | Self-improvement = reviewable, reversible, eval-gated commits | **PASS (central)** | The SEC posture (the minimum tier, the audit profile, the disclosure set) is reviewable (a declarative `ever.yml` selection + a surfaced `SecPostureReport` of the controls added — NFR-004) and reversible (removing the framework returns cleanly to the bare tier posture; the 17a-4 record is append-only and never silently rewritten — FR-009). Crucially, self-improvement MUST NOT lower the SEC floor (FR-008): the SEC posture is **invariant under self-improvement** — improvement is eval-gated + reversible, never a path around the floor. |
| 11 | Stable, crawlable URLs | **NA (supportive)** | The framework governs capability execution + record form, not the URL space; it does not change routing or crawlability. (A SEC-tier deny still serves a usable page via the engine's existing degrade path, preserving URL stability.) |
| 12 | TypeScript first; one spec across languages | **PASS** | The package ships complete in TS (Node ≥ 24); the contract it satisfies is the `039` governance seam expressed once in `@ever-zero/core`, never forked. It stays scoped to *encoding SEC rules as controls behind the engine seam* — it does NOT take on agent-orchestration or legal-judgment scope it cannot ground (Principle 12): it provides mechanical controls + honest reporting, not compliance certification (FR-012). |

**Violations / gates:** none. No principle is violated; Principle 6 is *strengthened* (additive SEC tightenings + fail-closed 17a-4 form on top of the engine's gate), Principles 9 and 10 are *fulfilled* by construction (opt-in token-selected least-privilege package; reviewable/reversible posture invariant under self-improvement). The genuine open items (raise-vs-require the supervisory minimum; refuse-vs-degrade on a missing 17a-4 sink; hard-vs-advisory on a missing disclosure; deployment-wide vs per-scope SEC; the concrete retention windows; the disclosure vocabulary; the minimum attributable actor) are carried as `[NEEDS CLARIFICATION]`, not constitutional conflicts — see Complexity & Risks. Most are shared with / inherited from `039`.

## Project Structure

Real paths this feature adds/touches in the `ever` monorepo. The feature is an **opt-in compliance-framework package** (CON-001): the new package is `packages/plugins/compliance-sec`. It **registers controls behind** the `039` `GovernanceProvider` seam (in `@ever-zero/core`/`@ever-zero/kernel`) and **consumes** the engine's minimum-tier handshake, floor-guard, and `AuditSink` — those packages are touched only at their already-defined seams (no change owned here). `apps/cli` is touched only to recognize the `ever.yml` `compliance.frameworks` selection + the `sec` options block in the declarative-selection parse (the kernel never opens `ever.yml`). Everything is additive — no existing file is removed.

```
packages/
  core/                                       # @ever-zero/core — the 039 governance seam (NOT changed here)
    src/
      governance/
        provider.ts                           # [consumed] GovernanceProvider seam (039) the SEC controls register behind
        risk-tier.ts                          # [consumed] RiskTier + RISK_TIER_ORDER + compareRiskTier — the SEC minimumTier rides (039)
        posture.ts                            # [consumed] GovernancePosture the supervised floor selects/tightens (039)
        event.ts                              # [consumed] GovernanceEvent + AuditSink the 17a-4 profile constrains (039 FR-010)
                                              #   (no edits owned by THIS feature; listed to show the seams used)

  kernel/
    src/
      config/select.ts                        # [consumed] the declarative-selection waterfall the `compliance.frameworks: [sec]` token + `sec:` opts ride (039 reserved `frameworks`)
      lifecycle/
        governance-resolve.ts                 # [consumed] the boot-time resolve step the SEC contribution registers into (039 FR-018 min-tier handshake)
        floor-guard.ts                        # [consumed] rejects any loosening contribution — the SEC controls pass as tightenings only (039 FR-014)

  plugin/
    src/{define-plugin,types,points}.ts       # [consumed] definePlugin / EverPlugin / provides / needs / ObservabilityPoint

  plugins/
    compliance-sec/                           # [+] @ever-zero/compliance-sec — THE FEATURE (opt-in, private/restricted)
      package.json                            # [+] deps: @ever-zero/core, @ever-zero/plugin (types); restricted publish; opt-in (never default set)
      tsconfig.json                           # [+] extends ../../../tsconfig.base.json
      README.md                               # [+] integration-framework README (names the SEC + Reg BI/Reg S-P/Rule 17a-4) — written this task
      src/
        index.ts                              # [+] named exports: default plugin, SecComplianceFramework, SEC_NEEDS, sec config types, the rule registries
        plugin.ts                             # [+] definePlugin: registers the SEC ComplianceFramework behind the 039 seam; enforce/apply; declares SEC_NEEDS (FR-001/FR-003)
        framework.ts                          # [+] SecComplianceFramework: the ComplianceFramework contribution — minimumTier + the three families behind the GovernanceProvider seam (FR-004/005/007/008)
        config.ts                             # [+] parseSecConfig + SecConfigSchema: the `sec:` options block (audit-profile knobs, declared disclosure set, recordkeeping transport NAME); secrets BY NAME (assertNoInlineSecret) (FR-010/FR-013/NFR-002)
        needs.ts                              # [+] SEC_NEEDS (frozen): net recordkeeping/archive host(s), by-name secrets, fs retention/export scope (FR-010/NFR-002)
        supervision/
          reg-bi.ts                           # [+] Reg BI supervisory control: the required minimumTier + the supervised-posture assertion (raise-only) (FR-004)
        recordkeeping/
          rule-17a4.ts                        # [+] Rule17a4AuditProfile: write-once/tamper-evident/retention-tagged/reproducible constraints over the engine AuditSink (FR-005)
          audit-profile.ts                    # [+] apply/verify the 17a-4 profile against a candidate AuditSink; non-conforming/absent ⇒ fail closed (FR-006/NFR-002)
        disclosures/
          reg-bi-disclosures.ts               # [+] Reg BI disclosure requirement set (relationship/Form-CRS-class, conflicts) (FR-007)
          reg-sp.ts                           # [+] Reg S-P privacy-notice/safeguards posture requirement (FR-007)
          validate.ts                         # [+] validateDisclosures(declared) → typed present/missing findings; never assume present (FR-007/FR-012)
        rules/
          sec-rules.ts                        # [+] the SEC rule registry (Reg BI / Reg S-P / Rule 17a-4 as declarative control data) — the ONLY place SEC rule data lives (NFR-006)
        report.ts                             # [+] SecPostureReport: the reviewable list of controls added + the honest operator-responsibility boundary (FR-012/NFR-004)
        trace.ts                              # [+] surface the SEC posture/findings against the host ObservabilityPoint/SpanSink (no hard OTel dep) (FR-007/NFR-004)
      test/
        plugin.test.ts                        # [+] registers behind the 039 seam; opt-in; nothing removed (FR-001/FR-002/FR-003)
        framework.test.ts                     # [+] the three families register as tightenings; minimumTier handshake errors below floor (FR-004/FR-008)
        reg-bi-supervision.test.ts            # [+] supervised posture raise; cannot set any axis laxer than the tier floor (FR-004; 039 FR-014)
        rule-17a4.test.ts                     # [+] the 17a-4 record form: write-once, tamper-evident, retention-tagged, reproducible (FR-005)
        audit-fail-closed.test.ts             # [+] non-conforming/absent/too-short-retention sink ⇒ fail closed (FR-006/NFR-002)
        disclosures.test.ts                   # [+] disclosure validation present/missing findings; never silently assume (FR-007/Acceptance #8)
        floor-guard.test.ts                   # [+] SEC controls pass the floor-guard as tightenings; a loosening one is rejected (FR-008; 039 FR-014)
        removal.test.ts                       # [+] removing the framework returns cleanly to the bare tier posture; record not rewritten (FR-009)
        config.test.ts                        # [+] parse the `sec:` block; secret-by-name; inlined-secret ⇒ fail loud; blank ⇒ absent (FR-010/FR-013/NFR-002)
        registry-citizen.test.ts             # [+] behaves as one of several frameworks; names no other regulator; no exclusivity assumption (FR-011)
        no-vendor-leak.test.ts               # [+] SEC rule data/types imported ONLY here; nothing crosses @ever-zero/core or the 039 engine (NFR-006)
        honest-coverage.test.ts              # [+] the SecPostureReport states the operator-responsibility boundary; certifies nothing; fabricates nothing (FR-012)
        live/
          sec-recordkeeping.live.test.ts     # [+] cred-gated: a real WORM/archive transport satisfies the 17a-4 profile; it.skipIf(!hasCred(...)) (NFR-008)

  apps/
    cli/
      src/config/                             # [~] recognize the `ever.yml` `compliance.frameworks: [sec]` selection + the `sec:` options block in the declarative-selection parse
                                              #     (additive; the kernel still never opens ever.yml) (FR-001/FR-013)

docs/specs/047-compliance-sec/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    compliance-sec.ts                         # [+] SecComplianceFramework ⊨ the 039 ComplianceFramework/GovernanceProvider contribution — Illustrative TS;
                                              #     LOAD-BEARING INVARIANT: SEC controls register behind the 039 seam + may ONLY tighten the floor + the package certifies nothing
    sec-config.schema.json                    # [+] the ever.yml `compliance.frameworks: [sec]` + `sec:` options block (audit-profile knobs, declared disclosure set, recordkeeping transport NAME; secrets by name) (FR-013)
    rule-17a4-audit-profile.schema.json       # [+] the Rule 17a-4 audit-profile form: write-once/tamper-evident/retention/reproduce constraints over a GovernanceEvent/AuditSink (FR-005)
docs/operating/
  compliance-sec.md                           # [+] integration-framework doc (names the SEC, framed as integration) — Phase E / task
```

> **Legend:** `[+]` new file, `[~]` additive edit to an existing file, `[consumed]` an existing
> seam this feature uses without owning a change to it (nothing removed — NFR-005).
> The engine + seam (`039`), the policy gate (`016`/`027`), and the permission modes (`006`) are
> **owned by their own features**; this package only registers controls behind / consumes them at
> their public contracts. SEC rule data + SEC control shapes appear **only** under
> `packages/plugins/compliance-sec/`.

Notes:
- `@ever-zero/core` and the `039` engine carry **no** SEC edge (NFR-006); they MUST NOT depend on this package. SEC rule data is imported ONLY inside `packages/plugins/compliance-sec/`.
- The SEC controls are registered behind the **existing** `039` `GovernanceProvider` seam and pass the kernel **floor-guard** as tightenings — they add no second gate and no bypass (FR-003; `039` FR-014/FR-019).
- The 17a-4 **audit profile** constrains the engine's `GovernanceEvent`/`AuditSink` *form*; the conforming **transport** (a WORM/archive sink) is a swappable plugin/config, not built here (out of scope; NFR-002).
- This plan **supersedes** the `039` spec's forward-reference to a separate generic `047-compliance-frameworks` "registry" feature: per the design the registry ships as exactly one package now — this SEC package — and the registry is the extensible *set* of such packages, not a separate component (CON-002).

## Phase 0 — Research → `research.md`

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / the named SEC rule / the Constitution principle.

1. **Ship SEC as an opt-in package registering controls BEHIND the `039` seam — never a primitive, never a default.** (Decision: a separate opt-in package that registers a `ComplianceFramework` contribution behind the `039` `GovernanceProvider` seam. Rationale: — the engine is core, frameworks are separate opt-in packages; OSS-only-default keeps the bare engine the default. Alternatives: embedding SEC in the engine — rejected (couples the core to a regulator, forbids it); a default SEC posture — rejected (OSS-only-default).)
2. **SEC is the first and only v1 framework; the registry is the extensible set of such packages.** (Decision: ship `@ever-zero/compliance-sec` only; design it as one citizen of an extensible registry. Rationale: + "risk tiers + SEC only; keep the mechanism extensible." Alternatives: shipping FINRA/Fed/CFPB too — rejected (they are not built-ins); a standalone registry component — rejected (the registry is the set of packages behind the seam, not a new component — supersedes the `039` forward-reference).)
3. **Three SEC families, each binding to an engine control.** (Decision: supervision → minimum tier + supervised posture (Reg BI); recordkeeping → a 17a-4 audit profile over `AuditSink` (Rule 17a-4); disclosures → a boot-time presence validation (Reg BI + Reg S-P). Rationale: compliance row maps the risk-tier module to permission modes; the three families are the mechanical SEC obligations expressible over the engine's existing controls. Alternatives: a monolithic "SEC control" — rejected (loses reviewability + per-family reversibility).)
4. **Supervision = raise a minimum tier via the `039` handshake; never lower an axis.** (Decision: the framework declares a `minimumTier`; below it the engine errors (`039` FR-018); at/above it the supervised posture holds. Rationale: Reg BI / Exchange Act supervisory duty maps onto the shipped tier→mode/gate/scope mapping; the floor-guard guarantees tighten-only (`039` FR-014). Alternatives: a bespoke supervisory gate — rejected (forks the engine; NFR-003).)
5. **Recordkeeping = a 17a-4 PROFILE over the engine's `AuditSink`, not a new sink.** (Decision: constrain the engine's `GovernanceEvent`/`AuditSink` to write-once/tamper-evident/retention-tagged/reproducible; a non-conforming/absent sink fails closed. Rationale: Rule 17a-4 is the WORM books-and-records rule; the engine already emits events through a swappable sink (`039` FR-010); the framework constrains form, not enforcement. Alternatives: a second SEC audit pipeline — rejected (duplicates the engine; NFR-005).)
6. **Recordkeeping fail-closed.** (Decision: a sink that cannot guarantee the 17a-4 form — or a too-short retention — is treated as non-conforming and fails closed. Rationale: Rule 17a-4 + NFR-002 (inherits `039` NFR-002 fail-closed). Carries `[NEEDS CLARIFICATION]` on refuse-to-boot vs degrade-to-deny, coordinated with `039`'s same item.)
7. **Disclosures = a boot-time presence validation, honest findings, content out of scope.** (Decision: validate that the required Reg BI relationship/Form-CRS-class + conflicts disclosures and the Reg S-P privacy/safeguards posture are **declared**; surface present/missing findings; never author or verify disclosure *content*. Rationale: Reg BI disclosure obligation + Reg S-P; honest-seams + Principle 5 spirit. Carries `[NEEDS CLARIFICATION]` on hard-vs-advisory + the disclosure vocabulary.)
8. **Every SEC control is a tightening behind the floor-guard; invariant under self-improvement.** (Decision: the min tier, the audit profile, the disclosure checks may only raise the floor; a loosening one is rejected; self-improvement cannot lower it. Rationale: `039` FR-014 + Principle 10. Alternative rejected: letting a framework relax a tier (rejected — breaks the floor guarantee).)
9. **Reversible removal returns to the bare tier posture; the record is append-only.** (Decision: removing the framework lifts all SEC controls cleanly; the tier floor remains; the 17a-4 record is never rewritten. Rationale: frameworks additive + reversible; Principle 10. Alternative rejected: leaving residual SEC state after removal.)
10. **Declarative `compliance.frameworks` selection + `sec:` options; secrets by name.** (Decision: select via the `039`-reserved `frameworks` field; an `sec:` options block carries the audit-profile knobs + declared disclosure set + recordkeeping transport NAME; secrets by name only. Rationale: Principle 1/9; `039` reserved the field. Alternative rejected: `ever.config.ts` / inline secrets (forbidden).)
11. **Honest coverage — the package certifies nothing.** (Decision: a `SecPostureReport` lists the controls added + the operator-responsibility boundary; the package never claims to *be* SEC-compliant. Rationale: honest-seams + Principle 5 spirit + Principle 12 (no ungroundable legal-judgment scope) + FR-012. Alternative rejected: a "SEC-compliant ✓" badge (rejected — fabrication; legal overreach).)
12. **No regulator-edge in the core; SEC rule data confined to the package.** (Decision: SEC rule data + control shapes live only in `packages/plugins/compliance-sec`; the core/engine see only the generic contribution shape. Rationale: NFR-006 mirrors `043` NFR-005. Alternative rejected: SEC constants in `@ever-zero/core` (rejected — couples the core to a regulator).)

The open items are recorded as clarifications, not decisions: raise-vs-require the supervisory minimum (shared with `039`); refuse-vs-degrade on a missing 17a-4 sink (shared with `039`); hard-vs-advisory on a missing disclosure; deployment-wide vs per-scope SEC; the concrete retention windows; the disclosure vocabulary; the minimum attributable actor (inherits `039`).

## Phase 1 — Design

- **`data-model.md`** — the spec's Key Entities as TS-ish interfaces with validation rules: `SecComplianceFramework` (⊨ the `039` `ComplianceFramework`/`GovernanceProvider` contribution — `minimumTier`, the three family contributions, the floor-guard-visible tightenings); `SecConfig` (the `sec:` block — `auditProfile` knobs, `disclosures` declared set, `recordkeeping.transport` NAME, secret **names** only); `RegBiSupervisionControl` (the supervisory minimum tier + supervised-posture assertion); `Rule17a4AuditProfile` (`writeOnce`, `tamperEvident`, `retention`, `reproducible` — the constraint over `GovernanceEvent`/`AuditSink`); `DisclosureRequirement` + `DisclosureFinding` (Reg BI + Reg S-P presence checks → present/missing); `SecPostureReport` (the reviewable controls list + the operator-responsibility boundary); `SecNeeds` (the least-privilege manifest). Validation rules: the framework may only **tighten** the engine floor (raise the min tier, strict the audit profile, add a disclosure check); a non-conforming/absent 17a-4 sink fails closed; the disclosure validation never assumes present; the package names no regulator but the SEC; resolution is boot-time; removal returns cleanly to the bare tier posture.
- **`contracts/`**:
  - `compliance-sec.ts` — the typed `SecComplianceFramework` (the `039` contribution: `minimumTier`, `contributeControls()`, the `Rule17a4AuditProfile`, the `DisclosureRequirement[]`, `validateDisclosures()`, the `SecPostureReport`) and how each binds to an engine control. **Illustrative TypeScript, not an implementation.** `LOAD-BEARING INVARIANT:` the SEC controls register behind the `039` `GovernanceProvider` seam and may ONLY tighten the floor; the package certifies nothing and substitutes for no counsel (FR-008/FR-012).
  - `sec-config.schema.json` — the `ever.yml` `compliance.frameworks: [sec]` selection + the `sec:` options block (audit-profile knobs, declared disclosure set, recordkeeping transport NAME); secrets referenced by name only (never a value); `$id` under `https://zero.ever.co/schemas/047/…`; `$comment` tying to Principle 1/9 + FR-010/FR-013.
  - `rule-17a4-audit-profile.schema.json` — the Rule 17a-4 audit-profile form (write-once / tamper-evident / retention-tagged / reproducible) as constraints over a `GovernanceEvent`/`AuditSink`, descriptions citing FR-005/FR-006; `$comment` tying to Rule 17a-4 + Principle 6 (fail-closed).
- **`quickstart.md`** — how a dev/operator exercises the feature once built (creds-free where possible): (1) a deployment on the bare `039` engine with **no** framework renders with zero SEC cost; (2) `pnpm add @ever-zero/compliance-sec` and set `compliance: { risk_tier: high, frameworks: [sec] }` in `ever.yml`; (3) boot creds-free with an in-memory 17a-4-conforming sink — watch the supervised posture hold, a non-conforming sink fail closed, and governance events recorded in 17a-4 form (write-once/tamper-evident/retention/reproduce); (4) declare the SEC disclosure set and watch the disclosure validation report present/missing; (5) declare a `risk_tier` below the SEC minimum and watch the engine error (the `039` handshake); (6) try (in a test) a loosening contribution and watch the floor-guard reject it; (7) remove `sec` from `frameworks` and confirm the deployment returns cleanly to the bare tier posture with the prior record intact; (8) read the `SecPostureReport` and confirm it states the operator-responsibility boundary and certifies nothing. All creds-free (an in-memory conforming sink + a declared disclosure set).

## Complexity & Risks

- **The SEC controls must never become a bypass of the engine's gate.** FR-003 / NFR-003 / `039` FR-019: the framework registers **behind** the `039` seam and only tightens; it MUST NOT introduce a second enforcement path or a way to weaken the floor. Risk: a future SEC control re-implements the gate/audit and drifts. Mitigation: the framework produces only tightening **contributions** the existing engine consumes; there is no SEC contribution that yields a laxer axis — the floor-guard rejects loosening; `floor-guard.test.ts`/`reg-bi-supervision.test.ts` assert it.
- **17a-4 audit form is load-bearing and easy to get wrong.** FR-005/FR-006: write-once/tamper-evident/retention/reproduce must all hold, and a too-short retention or a non-conforming sink must fail closed. Risk: a sink silently accepts in-place updates or a short retention. Mitigation: the `Rule17a4AuditProfile` verifies the sink against the form at boot; non-conforming/absent ⇒ fail closed; `rule-17a4.test.ts`/`audit-fail-closed.test.ts` cover it; the concrete WORM transport is out of scope (a swappable conforming sink).
- **Honest coverage / no legal overreach.** FR-012 / Principle 12: the package must not certify compliance or author disclosure content. Risk: the surfaced report implies "you are SEC-compliant." Mitigation: the `SecPostureReport` lists only the *mechanical* controls added + an explicit operator-responsibility boundary; `honest-coverage.test.ts` asserts the report certifies nothing and the validation checks **presence**, not content.
- **Keeping the SEC edge out of the core/engine.** NFR-006: a SEC type leaking across the `039`/core seam would couple them to a regulator. Mitigation: SEC rule data + control shapes imported ONLY in this package; the contribution exposes only the generic `039` shape; `no-vendor-leak.test.ts` asserts it.
- **Registry-citizenship.** FR-011: the package must behave as one of several frameworks (future ones) and assume no exclusivity. Risk: SEC assumes it is the only framework and conflicts when a second is added. Mitigation: register behind the shared seam; every contribution is a tightening so the union of denials composes; `registry-citizen.test.ts` exercises a second stand-in framework.
- **Shared open items with `039`.** Several gaps are inherited (raise-vs-require the minimum tier; refuse-vs-degrade on a missing mandated sink; the minimum attributable actor). Mitigation: track them as the **same** open items open; do not decide them unilaterally here.
- **Seven genuine open items (carried as `[NEEDS CLARIFICATION]`), most shared with/inherited from `039`:**
  - *Raise-vs-require the SEC supervisory minimum tier* (FR-004; shared with `039` FR-018).
  - *Refuse-to-boot vs degrade-to-deny on a missing/non-conforming 17a-4 sink* (FR-006 / NFR-002; shared with `039`).
  - *Hard boot-failure vs recorded advisory finding for a missing required disclosure* (FR-007 / Acceptance #8).
  - *Deployment-wide vs per-route/per-sub-agent SEC scope* (Edge case; proposed deployment-wide for v1).
  - *The concrete Rule 17a-4 retention window(s)* per record class + operator-configurability within the rule's floor (FR-005).
  - *The canonical declared-disclosure vocabulary* (the recognized Reg BI/Reg S-P disclosure keys + where the operator declares them) (FR-007).
  - *The minimum attributable `actor`* on a 17a-4 record when no authenticated principal exists (inherits `039`).

## Progress

- [ ] Spec drafted; every FR/NFR traced to the design, a named SEC rule (Reg BI/Reg S-P/Rule 17a-4), or a Constitution principle (P6/P9/P10/P1)
- [ ] Phase 0 research complete (`research.md`) — 12 decisions with rationale + alternatives; 7 gaps logged (most shared with `039`)
- [ ] Constitution Check passed (Principle 6 strengthened; P9/P10 fulfilled; P1 declarative; no unjustified violation)
- [ ] The package registers a `ComplianceFramework` contribution BEHIND the `039` `GovernanceProvider` seam — it mints no primitive and is opt-in / token-selected (FR-001/FR-002/FR-003)
- [ ] Supervision (Reg BI): a required minimum tier raises the supervised floor via the `039` handshake; below it the engine errors; the framework can only tighten (FR-004)
- [ ] Recordkeeping (Rule 17a-4): a write-once/tamper-evident/retention-tagged/reproducible audit profile over the engine `AuditSink`; non-conforming/absent ⇒ fail closed (FR-005/FR-006)
- [ ] Disclosures (Reg BI + Reg S-P): a boot-time presence validation surfaces present/missing findings honestly; content is out of scope (FR-007)
- [ ] Every SEC control passes the kernel floor-guard as a tightening; a loosening one is rejected; self-improvement cannot lower the SEC floor (FR-008; `039` FR-014; Principle 10)
- [ ] Removing the framework returns cleanly to the bare tier posture; the append-only 17a-4 record is never rewritten (FR-009)
- [ ] The package is a citizen of an extensible registry, names no regulator but the SEC, assumes no exclusivity (FR-011)
- [ ] Honest coverage: the `SecPostureReport` states the operator-responsibility boundary and certifies nothing; nothing is fabricated (FR-012)
- [ ] Secrets for any recordkeeping/attestation transport are by name; blank ⇒ absent; a least-privilege `needs` manifest is declared (FR-010; NFR-002)
- [ ] No SEC type/rule-data crosses `@ever-zero/core` or the `039` engine; SEC data confined to the package (NFR-006)
- [ ] OSS-only default preserved: no SEC cost on the bare-engine path; the package + any conforming sink are opt-in (NFR-001)
- [ ] REAL-tested creds-free + cred-gated live; the green suite needs no credentials (NFR-008)
- [ ] Seven `[NEEDS CLARIFICATION]` items open (most shared with `039`) before implementation
- [ ] Plan reviewed
