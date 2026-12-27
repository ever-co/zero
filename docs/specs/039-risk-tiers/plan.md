# Implementation Plan: Risk tiers & governance engine

**Spec**: ./spec.md · **Repo**: ever

> Scope: the native, declarative **risk-tier governance engine** — a `compliance:` block in
> `ever.yml` with `risk_tier` (`low|standard|high|critical`) that the kernel resolves **once at
> boot** into a coordinated **governance posture** the existing policy gate and five-mode
> permission model **consume**: permission-mode default + gate disposition
> (`allow-by-default → ask → deny-by-default`) + mandatory audit (`high`/`critical`) +
> least-privilege tool scope (`high`/`critical`) + a kill-switch (`critical`). This feature owns:
> the governance seam + the four-tier→posture mapping + the `compliance:` config contract in
> `@ever-zero/core`; the governance-event (audit) record + the swappable audit-sink seam; the
> boot-time resolution + floor-enforcement wiring in `@ever-zero/kernel`/`@ever-zero/runtime`; and the
> kill-switch control + `0` CLI verb in `apps/cli`.
>
> It is **purely additive**: it SELECTS and TIGHTENS the existing `016-policy-gate` gate and the
> `006-cli-console` five-mode permission model — it does **not** fork or replace either. It does
> **not** own: any specific compliance **framework** or named regulator, nor the framework
> **registry** (both owned by `047-compliance-frameworks`, which registers tier-conditional
> controls behind THIS engine's seam); the policy gate's internals (banned patterns / allowlists /
> SRI / no-iframe stack — `016`/`027`); the permission modes themselves (`006`); concrete
> audit-sink transports (plugins/config); the self-improvement eval gates (`013`/`017`); or **full
> SOD** (roles/conflict matrix — DEFERRED; only the
> `risk_tier → permission-mode/gate/scope` mapping ships now). Everything traces to the design + the Constitution; genuine gaps are `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, ESM, pnpm 9, Turborepo** | Repo standard (root `tsconfig.base.json`; Constitution Principle 12 — TS-first, one spec across languages). The engine is pure-TS and runtime-agnostic so it resolves wherever the kernel boots (server/edge). |
| Governance seam surface | **A `GovernanceProvider`-shaped core contract** — `resolve(tier, ctx) → GovernancePosture`, plus the `RiskTier` enum, the `CompliancePolicy` (`compliance:`) config shape, and the `GovernanceEvent`/`AuditSink` types — in `@ever-zero/core` | Constitution Principle 8: a typed seam, not a hardwired step. The seam lives in core (the `002-core-contracts` pattern: contracts in core, behavior wired by the runtime). Frameworks (`047`) register tier-conditional controls behind THIS seam (FR-017), so the seam — not a framework — is the stable extension point. |
| Tier → posture mapping | **A fixed, monotonic table** `low→auto · standard→ask · high→ask+audit · critical→deny-by-default+audit+kill-switch`, with a compile-time/asserted **monotonicity invariant** across all four axes | The design (compliance row: "risk-tier module maps to permission modes") + the design. Monotonicity (FR-009) mirrors the `016-policy-gate` profile ordering (`strict ⊇ balanced ⊇ trusted`) and its `assertMonotone` precedent — a higher tier is never laxer on any axis; an `assertTierMonotone` guards it. |
| Permission-mode axis | **Select a DEFAULT over the existing five-mode model** (`plan/read-only/accept-edits/prompt/bypass`, `apps/cli/.../permission/modes.ts`, `FiveModeGate`) — `low→accept-edits/bypass`, `standard`/`high`→`prompt`, `critical`→`read-only`/deny | `006-cli-console` owns the modes + `FiveModeGate`; this engine maps a tier to a mode **default** (CON-002). A per-session mode change stays possible but is bounded by the tier floor (stricter-only). No mode is added; the existing `PERMISSION_MODES` are reused verbatim. [NEEDS CLARIFICATION: exact mode per tier — the proposed map above; routed to Governance.] |
| Gate-disposition axis | **Select the disposition of the EXISTING fail-closed primitive-access gate** (`packages/runtime/src/agentic/gate.ts` — `clearGate`/`ALLOW_ALL_GATE`/`denyAllGate`, gate-throws⇒deny) — `low→`allow-by-default, `standard`/`high→`ask, `critical→`deny-by-default | `027-agentic-primitives` already routes **every** tool call / skill-script exec / memory write through `clearGate` (fail-closed, Principle 6). This engine sets WHICH disposition that gate runs in per tier (FR-005/006/008/013). `critical` reuses the existing `denyAllGate` shape as the deny-by-default + kill-switch primitive (the precedent literally lists "kill-switches" as its use). No second gate is introduced (FR-019, NFR-001). |
| Tool-scope axis | **Enforce the EXISTING sub-agent scoped-tool-set** (`apps/cli/.../console/agents/registry.ts` — `tools: string[]`, `isToolInScope`; "an agent cannot touch a seam its scope does not list") at `high`/`critical` | Principle 9 least privilege. The scope already exists per sub-agent (`027`/`006`); this engine makes its **enforcement** tier-conditional (FR-011, NFR-003) and asserts the scope grants nothing it does not list and never bypasses the mode/gate. |
| Audit record | **A typed, attributable, append-only `GovernanceEvent`** (`{ actor, capability, decision, reason, at }`) emitted through a swappable **`AuditSink`** at `high`/`critical`, reusing the existing observability seam (`ObservabilityPoint`, `runtime/src/trace/*`) | Principle 10 (reviewable). Mirrors the `016` `GateEvent`/`GateEventSink` clock-injectable precedent. The sink is swappable + secrets-by-name (FR-010/020, NFR-004); a missing **mandated** sink fails closed (Acceptance #9, NFR-002). |
| Kill-switch | **A declarative `compliance.kill_switch` control + a `0 compliance kill` CLI verb** that flips the active gate to `denyAllGate(...)` for the environment, recorded as a `GovernanceEvent` | The design. The runtime already has the `denyAllGate` primitive; the kill-switch is the operator-facing way to engage it without a code change/redeploy (FR-012). The verb lives in `apps/cli` (the `0` binary). [NEEDS CLARIFICATION: in-flight already-cleared capability behavior on engage.] |
| Config contract | **A `compliance:` block on the on-ramp config shape** (`packages/core/src/onramp/contract.ts` — pure types, IO-free) validated by the ever.yml emitter/validator in `apps/create-ever-zero`/the kernel `select` phase | Constitution Principle 1/9: declarative `ever.yml`, never `ever.config.ts`; the kernel reads selection at `select`/`resolve` (the `config/select.ts` waterfall). An invalid `risk_tier` is rejected at validation (FR-016). |
| Floor enforcement | **A kernel rule at the `register`/`resolve` phase**: contributions (incl. `047` framework controls) may only **tighten**; a loosening contribution is rejected | Principle 9 (least privilege, kernel-mediated lifecycle). The tier is a floor (FR-014); self-improvement cannot lower it (FR-011/NFR-004). Enforced where the kernel already resolves providers/extensions, not on the hot path. |
| Resolution timing | **Boot-time, in the kernel lifecycle** (load → config → select → **resolve (tier→posture)** → register), logged/observable; never per-request | Principle 4 cache-first ordering; the design (resolved once at boot). The per-request gate already runs on every primitive access, so the tier adds **no new hot-path decision** (NFR-007, FR-015). |
| Testing | **Vitest** — a tier-mapping/monotonicity matrix, a fail-closed suite (gate-throw⇒deny, missing-sink⇒refuse, audit-write-fail⇒governance-failure), a floor-enforcement suite (a loosening contribution is rejected), a kill-switch suite, and a `compliance:` config validation suite; creds-free (no audit sink network) | Repo standard (Vitest everywhere; tests never require live creds — CLAUDE.md). The matrix proves monotonicity + floor like `016`'s adversarial corpus proves the gate. |
| Target / runtime profile | Engine resolves **server/edge-side at boot**; pure-TS, runtime-agnostic; no new hot-path cost; audit recording off the critical render path where not mandated | NFR-007; the gate/permission model already run server-side (`027`/`006`). |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, **types**) — the home of the new governance seam (`GovernanceProvider`, `RiskTier`, `GovernancePosture`, `CompliancePolicy`, `GovernanceEvent`, `AuditSink`) added beside `src/policy/` and `src/onramp/contract.ts`; imported as types so nothing couples to a vendor (the `002`/`027` pattern).
- `@ever-zero/kernel` (workspace) — resolves the declared tier from the `compliance:` selection at the `select`/`resolve` lifecycle phase, builds the posture once at boot, and enforces the floor on contributions (`config/select.ts`, lifecycle `phases.ts`).
- `@ever-zero/runtime` (workspace) — wires the posture into the existing primitive-access gate (`src/agentic/gate.ts`) — selecting the disposition and the `denyAllGate` kill-switch — and emits `GovernanceEvent`s through the observability seam (`src/trace/*`); tightens the tool scope the render Agent receives.
- `ever-zero-cli` (`apps/cli`, the `0` binary) — the `0 compliance` verb surface (show the resolved tier/posture; engage/clear the kill-switch); consumes the core seam, never re-implements it.
- The **existing** sub-agent scoped tool-set (`apps/cli/.../console/agents/registry.ts`, `isToolInScope`) and the five-mode permission model (`apps/cli/.../console/permission/modes.ts`, `FiveModeGate`) — the two axes this engine selects a tier default for (consumed, not forked).

The engine deliberately does **not** depend on: any specific compliance-framework package or regulator SDK (frameworks are `047`, opt-in, behind this seam); a second policy-gate implementation (it reuses the `016`/`027` gate — NFR-001/FR-019); a concrete external audit-log/SIEM client (the sink is swappable + secrets-by-name); or any code in the data repo (Principle 1 — `compliance:` is declarative `ever.yml`). Each is recorded as a deliberate boundary, not an omission.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The tier + `compliance:` block are declarative `ever.yml` (NFR-006); governance needs no `ever.config.ts` and no code in the data repo. The audit trail is data (an attributable event log read like a description), and the posture is configuration, never executable config. The on-ramp `compliance:` shape lives in the IO-free `core/src/onramp/contract.ts`. |
| 2 | The Agent is the request handler | **NA (boundary honored)** | The engine governs *what the Agent may do* (which capabilities clear, under which mode/scope); it does not become the handler nor a build-time step. The Agent stays the request handler; the tier is a runtime governance discipline around it (the `016`/`027` boundary). |
| 3 | Probabilistic planning, deterministic output | **NA (supportive)** | Tier resolution is fully deterministic (a fixed table over a declared enum); it constrains capability execution but does not touch the constrained-decode → typed-Output path. It makes governance *more* deterministic (one declaration → one posture), never less. |
| 4 | Cache-first; inference is the exception | **PASS (boundary)** | The tier is resolved **once at boot** (FR-015) and adds **no new hot-path decision** — the per-request gate already runs on every primitive access (NFR-007). At `critical`, deny-by-default + the cheap degrade path *is* the cache-first backstop (a denied capability degrades, it does not synthesize). |
| 5 | No hallucinated facts — everything grounded | **NA (boundary honored)** | Grounding/provenance of content is `002`/`005`. This engine governs capability execution, not fact provenance; it never executes instructions injected through data (the gate it tightens is precisely the no-injection boundary, Principle 6). |
| 6 | Sandboxed execution; policy gate before anything executes | **PASS (this feature STRENGTHENS Principle 6)** | The engine SELECTS the disposition of the existing fail-closed gate (`clearGate`, gate-throw⇒deny) and ADDS the `critical` deny-by-default + kill-switch postures (FR-008/012/013). The **absolute floor** (NFR-001): no tier — not even `low` — disables the gate's existence, makes it bypassable, or drops the sandbox/no-iframe invariants; `low` relaxes only the *disposition*. Every mandated control fails closed (NFR-002). This is additive hardening on top of P6, never a relaxation. |
| 7 | One source, every audience — bi-modal | **NA (boundary honored)** | Projection per audience is `018`. The tier is audience-agnostic — it governs capability execution before any projection; the same posture applies whether the audience is a human UI or an agent surface. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The governance seam (`GovernanceProvider`) and the `AuditSink` are typed, swappable seams; the tier→posture *mapping* is the fixed core rule (like the fact that *a gate runs* is fixed in `016`). Compliance frameworks (`047`) plug in behind this seam by token in `ever.yml`. The engine itself is core (CON-001) — it is the substrate-adjacent governance contract, not a vendor lock-in. |
| 9 | Plugins install at runtime, least privilege, secrets by name | **PASS (central)** | Compliance **frameworks** are opt-in packages selected by token in `ever.yml`, kernel-loaded, declaring least privilege (FR-017; `047`). The tier expresses least privilege directly (higher tier → narrower grant; tool scope is the declared set and nothing more — FR-011/NFR-003). The tier is a **kernel-enforced floor**: contributions may only tighten (FR-014). Audit/kill-switch transport secrets are **by name** (FR-020). |
| 10 | Self-improvement = reviewable, reversible, eval-gated commits | **PASS (central)** | The posture, the audit trail, and any framework selection are reviewable (declarative `ever.yml` + an append-only attributable event log — NFR-004) and reversible (lowering a tier / removing a framework is a clean config change). Crucially, self-improvement MUST NOT lower the tier floor (FR-011/Acceptance #11): the governance posture is **invariant under self-improvement** — improvement is eval-gated and reversible, never a path around the floor. |
| 11 | Stable, crawlable URLs | **NA (supportive)** | The engine governs capability execution, not the URL space; it does not change routing or crawlability. (The `critical` degrade still serves a usable page via the existing safe-fallback path, preserving URL stability.) |
| 12 | TypeScript first; one spec across languages | **PASS** | The engine ships complete in TS (Node ≥ 24). The governance contract is the one spec any future language binding MUST conform to, never fork. It stays scoped to *governing the framework's own capability execution* — it does NOT take on agent-orchestration scope it cannot ground (Principle 12). |

**Violations / gates:** none. No principle is violated; Principle 6 is *strengthened* (additive deny-by-default + kill-switch + fail-closed floor), Principles 9 and 10 are *fulfilled* by construction. The genuine open items (missing-sink refuse-vs-degrade; kill-switch in-flight semantics; repo-vs-override precedence; framework raise-vs-require tier; tier-selection authority; minimum attributable identity) are carried as `[NEEDS CLARIFICATION]`, not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The **governance contract + tier→posture mapping + `compliance:` config shape** live in `@ever-zero/core` (the seam, `002` pattern); the **boot-time resolution + floor enforcement** are kernel wiring; the **gate-disposition selection + audit emission + tool-scope tightening** are thin runtime wiring over the EXISTING gate; the **kill-switch verb** is in the `0` CLI. No new top-level package is created for the engine (CON-001); the compliance-FRAMEWORK package(s) under `packages/plugins/` are owned by `047` and are NOT created here.

```
packages/
  core/
    src/
      governance/
        risk-tier.ts              # RiskTier = "low"|"standard"|"high"|"critical" + RISK_TIER_ORDER + isRiskTier (FR-001/009/016)
        posture.ts                # GovernancePosture { permissionModeDefault, gateDisposition, auditMandated, toolScopeEnforced, killSwitchEnabled } (FR-004)
        mapping.ts                # the fixed tier→posture table TIER_POSTURE + assertTierMonotone (the monotonicity invariant, FR-005/006/007/008/009)
        provider.ts               # GovernanceProvider { resolve(tier, ctx) → GovernancePosture } — the swappable seam (FR-019, P8); the floor any contribution may only tighten (FR-014)
        gate-disposition.ts       # GateDisposition = "allow-by-default"|"ask"|"deny-by-default" — the disposition the EXISTING gate runs in (FR-005/006/008/013); selection over 016/027's gate, NOT a new gate
        event.ts                  # GovernanceEvent { actor, capability, decision, reason, at } + AuditSink (FR-010/020, NFR-004); a missing MANDATED sink fails closed (Acceptance #9)
        kill-switch.ts            # KillSwitch control type — engages denyAllGate for the env; engagement is itself a GovernanceEvent (FR-012)
        index.ts                  # barrel: re-export the governance seam + types
      onramp/
        contract.ts               # (existing) ADD the CompliancePolicy `compliance:` block: { risk_tier?, kill_switch?, /* frameworks?: owned by 047 */ } — declarative, IO-free (FR-001, NFR-006)
      index.ts                    # (existing) re-export @ever-zero/core/governance on its own subpath (mirrors core/onramp, core/policy)
  kernel/
    src/
      config/
        select.ts                 # (existing) ADD: read the `compliance:` selection into DeclarativeSelection; reject an invalid risk_tier at validation (FR-016)
      lifecycle/
        governance-resolve.ts     # NEW resolve-phase step: build the GovernancePosture from the declared tier ONCE at boot; log the tier + selected postures (FR-015)
        floor-guard.ts            # NEW: enforce the tier as a floor at register/resolve — a contribution (incl. 047 framework controls) may only tighten; reject a loosening one (FR-014, Acceptance #10/#11)
  runtime/
    src/
      agentic/
        gate.ts                   # (existing — clearGate/ALLOW_ALL_GATE/denyAllGate) ADD: select the disposition from the posture (allow-by-default|ask|deny-by-default); critical ⇒ deny-by-default + kill-switch wiring (FR-005/006/008/013, NFR-001/002)
      governance/
        apply-posture.ts          # NEW: apply the resolved posture — set the gate disposition, the permission-mode default, and (high/critical) the tool-scope enforcement (FR-004/007/011, FR-019)
        audit.ts                  # NEW: emit GovernanceEvents through the AuditSink at high/critical (every gate decision/tool/skill-script/memory write); reuse the observability seam; mandated-audit fail-closed (FR-010, NFR-002)
        kill-switch.ts            # NEW: engage/clear the kill-switch → flip the active gate to denyAllGate(...) for the env, audited; no redeploy (FR-012)
        tool-scope.ts             # NEW: tier-conditional least-privilege scoping over the EXISTING sub-agent scoped set (isToolInScope) — high/critical enforce the declared set, nothing more (FR-011, NFR-003)
      trace/                      # (existing observability) GovernanceEvents ride the existing OTel/ObservabilityPoint path (FR-010)
apps/
  cli/
    src/
      commands/
        compliance.ts             # NEW `0 compliance` verb: show the resolved tier/posture; `0 compliance kill` engages the kill-switch; `0 compliance resume` clears it (FR-012). Declarative — changes posture, never code (P1)
      console/
        permission/
          modes.ts                # (existing — FiveModeGate/PERMISSION_MODES) consumed: the tier selects a mode DEFAULT; a per-session change is bounded by the tier floor (stricter-only). NOT modified beyond reading the tier default.
        agents/
          registry.ts             # (existing — tools: string[]/isToolInScope) consumed by runtime tool-scope.ts; the scoped set is enforced at high/critical. NOT forked.

docs/specs/039-risk-tiers/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    risk-tier.ts                  # the typed RiskTier + GovernancePosture + GateDisposition + the tier→posture mapping + GovernanceProvider + GovernanceEvent/AuditSink + KillSwitch (illustrative TS)
    compliance-config.schema.json # the ever.yml `compliance:` block JSON Schema (risk_tier enum + kill_switch; frameworks ref points at 047)
    governance-seam.contract.md   # the seam invariants: resolve-once-at-boot, monotonic floor, fail-closed, frameworks-tighten-only, the boundary with 016/027/006/047
```

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded + Constitution P6/P9/P10):

1. **The engine is core; frameworks are opt-in packages** — the risk-tier mechanism ships in `@ever-zero/core`; named compliance frameworks are a registry of opt-in packages (`047`) behind this engine's seam. Decision: one core seam + the four-tier mapping here; no framework here. Alternative rejected: embedding frameworks in the engine (rejected — couples the core to specific regulators; forbids it).
2. **Four ordered tiers, fixed monotonic mapping** — `low→auto · standard→ask · high→ask+audit · critical→deny-by-default+audit+kill-switch`, monotonic on all four axes (FR-009). Decision: a fixed table + `assertTierMonotone` (the `016` `assertMonotone` precedent). Alternative rejected: free-form per-axis config (rejected — loses the single-declaration value and the floor guarantee).
3. **Select-and-tighten the EXISTING controls, never fork** — map the tier to a disposition of the existing fail-closed gate (`clearGate`/`denyAllGate`), a default over the existing five-mode model, and enforcement of the existing sub-agent tool scope (FR-019, NFR-005). Decision: the engine produces a posture the existing gate/permission model consume. Alternative rejected: a second parallel governance gate (rejected — NFR-001/FR-019; would create a bypass surface).
4. **`critical` = deny-by-default reusing `denyAllGate`** — the existing runtime gate already ships `denyAllGate` whose documented use literally includes "kill-switches." Decision: `critical` deny-by-default and the kill-switch both engage that primitive (FR-008/012/013).
5. **Audit as an attributable, append-only `GovernanceEvent` through a swappable sink** — at `high`/`critical`, record every gate decision (allow+deny)/tool/skill-script/memory write/kill-switch engagement; mirror the `016` `GateEvent`/`GateEventSink` clock-injectable precedent; secrets by name (FR-010/020). Decision: reuse the observability seam; the sink is swappable.
6. **Fail-closed everywhere** — gate-throw⇒deny (existing); a missing MANDATED audit sink refuses the tier (or degrades to deny); an audit-write failure on a mandated tier is a governance failure, not a silent drop (NFR-002). Carries `[NEEDS CLARIFICATION]` on refuse-to-boot vs. degrade-to-deny.
7. **The tier is a kernel-enforced floor** — contributions (incl. `047` controls) may only tighten; a loosening one is rejected at register/resolve (FR-014). Decision: a `floor-guard` at the kernel lifecycle. Self-improvement cannot lower it (FR-011/Acceptance #11).
8. **Resolve once at boot, observable** — the tier→posture resolution is a resolve-phase step, logged; no per-request re-decision (FR-015, NFR-007). Decision: the kernel `governance-resolve` step.
9. **Declarative `compliance:` block, validated** — a `compliance: { risk_tier, kill_switch }` block on the IO-free on-ramp contract; an invalid `risk_tier` rejected at validation (FR-001/016, NFR-006). Decision: extend `core/src/onramp/contract.ts` + the ever.yml validator.
10. **The kill-switch is operator-facing + declarative** — a `compliance.kill_switch` control and a `0 compliance kill`/`resume` verb that flip the active gate without a code change/redeploy; engagement audited (FR-012). Carries `[NEEDS CLARIFICATION]` on in-flight already-cleared semantics.
11. **Permission-mode default per tier** — map each tier to one of the existing five modes (proposed: `low→accept-edits/bypass`, `standard`/`high→prompt`, `critical→read-only`); a per-session change is bounded by the floor (stricter-only). Carries `[NEEDS CLARIFICATION]` on the exact map + selection authority.
12. **Full SOD is deferred** — only the `risk_tier → permission-mode/gate/scope` mapping ships now; SOD (roles/conflict matrix) is a later feature behind the same seam. Decision: design the seam so SOD can be added additively without changing the tier contract.
13. **Framework minimum-tier handshake** — a framework (`047`) may declare a minimum required tier; the engine errors if the active tier is below it (FR-018). Carries `[NEEDS CLARIFICATION]` on raise-vs-require, coordinated with `047`.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / Constitution principle. The open items are recorded as clarifications, not decisions.

## Phase 1 — Design

- **`data-model.md`** — the spec's Key Entities as TS-ish interfaces: `RiskTier` (the ordered enum) + `RISK_TIER_ORDER`; `GovernancePosture` (`permissionModeDefault`, `gateDisposition`, `auditMandated`, `toolScopeEnforced`, `killSwitchEnabled`); `GateDisposition`; the `TIER_POSTURE` mapping table + the monotonicity rule; `CompliancePolicy` (the `compliance:` block); `GovernanceProvider` (the seam); `GovernanceEvent` + `AuditSink`; `KillSwitch`; `ToolScope` (the tier-conditional least-privilege view over the existing sub-agent scoped set). Validation rules: tiers ordered with a fixed monotonic mapping; every mandated control fails closed; the tier is a floor (contributions tighten-only); resolution is total + boot-time; `low` never disables the gate's existence (the absolute floor).
- **`contracts/`**:
  - `risk-tier.ts` — the typed `RiskTier` + `GovernancePosture` + `GateDisposition` + the `TIER_POSTURE` table + `GovernanceProvider` + `GovernanceEvent`/`AuditSink` + `KillSwitch` (commented to the FRs; the seam any governance impl / framework satisfies). Illustrative TS, not an implementation.
  - `compliance-config.schema.json` — the `ever.yml` `compliance:` block: `risk_tier` (enum, default `standard`), `kill_switch` (declarative engage flag + named-secret transport), and a `frameworks` field documented as **owned by `047`** (this schema reserves it but does not define framework values).
  - `governance-seam.contract.md` — the seam invariants in prose: resolve-once-at-boot; the monotonic floor; fail-closed for every mandated control; frameworks-tighten-only; and the explicit boundaries with `016-policy-gate` (the gate whose disposition this selects), `027-agentic-primitives` (the per-primitive clearance + tool scope this tightens), `006-cli-console` (the permission modes this defaults), and `047-compliance-frameworks` (the registry that registers controls behind this seam).
- **`quickstart.md`** — how a dev/operator exercises the feature once built: declare `compliance: { risk_tier: standard }` in `ever.yml` and observe the ask posture; raise to `high` and watch governance events appear for each tool/skill/memory access and least-privilege scoping bite; set `critical` and watch a non-allowed capability deny-by-default + degrade; run `0 compliance kill` and confirm the active gate flips to deny-everything (audited) with no redeploy, then `0 compliance resume`; declare an invalid `risk_tier` and watch validation reject it; load a (mock) framework requiring a higher tier than declared and watch the engine error. All creds-free (a local/in-memory audit sink).

## Complexity & Risks

- **The tier must never become a bypass of the existing gate.** NFR-001/FR-019: the engine SELECTS the existing gate's disposition; it MUST NOT introduce a second enforcement path or a way to disable the gate. Risk: a future control re-implements the gate and drifts. Mitigation: the engine produces a *posture* the existing `clearGate`/`denyAllGate` consume; there is no `GovernancePosture` that yields "no gate" — the absolute floor (gate always exists, fail-closed) is type-/assert-enforced.
- **Monotonicity is load-bearing and easy to break.** FR-009: a higher tier must never loosen any axis. Risk: an edit makes `high` laxer than `standard` on some axis. Mitigation: a fixed `TIER_POSTURE` table guarded by `assertTierMonotone` (the `016` `assertMonotone` precedent), tested across all four axes.
- **Floor enforcement vs. frameworks.** FR-014/Acceptance #10: `047` framework packages may only tighten. Risk: a framework contribution loosens an axis (or a self-improvement commit does — Acceptance #11). Mitigation: the kernel `floor-guard` at register/resolve rejects any loosening contribution; the floor is invariant under self-improvement (Principle 10).
- **Fail-closed on audit.** NFR-002/Acceptance #9: a mandated-audit tier with a missing/failing sink must not run unaudited. Risk: an audit-write failure silently drops records. Mitigation: a mandated-audit tier treats a sink absence as a refuse-to-boot (or degrade-to-deny) and a runtime write failure as a governance failure — never a silent drop. Open: refuse-vs-degrade (`[NEEDS CLARIFICATION]`).
- **Kill-switch timing.** FR-012/Edge case: engaging the switch governs future clearances; an in-flight already-cleared call is ambiguous. Mitigation: the switch flips the gate so no NEW access clears; the in-flight policy is `[NEEDS CLARIFICATION]` (abandon vs. let-complete), routed to Governance.
- **Precedence between repo tier and per-agent/route override.** Edge case: a sub-agent may be stricter, never laxer. Mitigation: proposed most-restrictive-wins; carried as `[NEEDS CLARIFICATION]`.
- **Six genuine open items (carried as `[NEEDS CLARIFICATION]`):**
  - *Missing mandated audit sink* — refuse-to-boot vs. degrade-to-deny (Acceptance #9 / NFR-002).
  - *Kill-switch in-flight semantics* — abandon vs. let-complete an already-cleared capability (FR-012 / Edge case).
  - *Repo-tier vs. override precedence* — most-restrictive-wins is proposed (Edge case).
  - *Framework raise-vs-require tier* — may a framework raise the effective tier or only require a minimum (FR-018, coordinated with `047`).
  - *Tier-selection authority + per-session mode bound* — operator-only via `ever.yml` vs. a hosted control plane; per-session change bounded by the floor (proposed: stricter-only).
  - *Minimum attributable identity* for a governance event when no authenticated principal exists (FR-010).

## Progress

- [ ] Spec drafted; every FR/NFR traced to the design or a Constitution principle (P6/P9/P10)
- [ ] Phase 0 research complete (`research.md`) — 13 decisions with rationale + alternatives; 6 gaps logged
- [ ] Constitution Check passed (Principle 6 strengthened; P9/P10 fulfilled; no unjustified violation)
- [ ] `GovernanceProvider` seam + `RiskTier`/`GovernancePosture`/`GateDisposition`/`CompliancePolicy` defined in `@ever-zero/core` (types only)
- [ ] The four-tier mapping is fixed + monotonic (`assertTierMonotone`) across all four axes
- [ ] The engine is core + always present (default `standard`; no plugin required to have a tier)
- [ ] The engine SELECTS the existing gate disposition + permission-mode default + tool scope — additive, never a fork (NFR-005/FR-019)
- [ ] `critical` deny-by-default + kill-switch engage the existing `denyAllGate`; the kill-switch verb lands in `apps/cli` with no redeploy
- [ ] Audit `GovernanceEvent`s emit through a swappable, secrets-by-name `AuditSink` at `high`/`critical`; mandated-audit fails closed
- [ ] The tier is a kernel-enforced floor (`floor-guard`): contributions/frameworks tighten-only; self-improvement cannot lower it
- [ ] Compliance frameworks are an opt-in registry behind this seam (boundary with `047` stated); no regulator named here
- [ ] Full SOD explicitly deferred; only the `risk_tier → permission-mode/gate/scope` mapping ships
- [ ] Six `[NEEDS CLARIFICATION]` items routed to Governance before implementation
- [ ] Plan reviewed
