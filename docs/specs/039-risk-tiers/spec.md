# Feature Specification: Risk tiers & governance engine

**Feature Key**: `039-risk-tiers` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: Principle 6 (sandboxed execution; policy gate before anything executes), Principle 9 (plugins install at runtime, least privilege, selected by token in `ever.yml`, secrets by name), Principle 10 (self-improvement lands as reviewable, reversible, eval-gated commits). **Sibling spec (cross-referenced):** `047-compliance-frameworks` (the registry of opt-in compliance-FRAMEWORK packages — this engine is the core mechanism; the named frameworks are plugins that register against it).

## Summary

Ever Zero gains a native, declarative **risk-tier governance engine**: a `compliance:` block in `ever.yml` whose central field is `risk_tier`, one of four ordered tiers — `low | standard | high | critical`. The tier is a single, reviewable declaration that the framework **resolves once at boot** into a coordinated *strictness posture* across the controls Ever Zero already owns: the default **permission mode** the agentic console / served agent runs under, the **policy gate** disposition every tool call / skill-script execution / memory write clears before anything executes, and the **least-privilege tool scope** an agent is granted. The mapping is fixed and monotonic — a higher tier is never laxer than a lower one on any axis:

- **`low` → auto.** Permissive permission mode (auto-apply); the policy gate runs in allow-by-default; the tool scope is the repo's full declared set. The fast, low-friction posture for low-consequence work.
- **`standard` → ask.** A confirm-each-action permission mode (the gate asks before a consequential capability runs); standing allow-rules may short-circuit. The sensible default.
- **`high` → ask + audit.** As `standard`, plus **mandatory audit**: every gate decision (allow *and* deny), tool call, skill-script execution, and memory write is recorded as an attributable, reviewable governance event; least-privilege tool scoping is enforced (the agent gets only the tools its task declares).
- **`critical` → deny-by-default + audit + kill-switch.** The gate is **deny-by-default** (a capability runs only if explicitly allowed for the tier); full audit as in `high`; and a **kill-switch** posture — a single declarative control (and a CLI verb) that flips the active gate to deny-everything so a running agent can be halted without code changes or a redeploy.

The engine is **core and always present** (no plugin needed to *have* a tier; the default tier is `standard`). It is **additive**: it composes with — never replaces — the existing policy gate (the fail-closed primitive-access gate every tool/skill/memory access already clears) and the existing five-mode permission model; the tier simply *selects and tightens* their defaults from one declaration. Compliance **frameworks** (named regulatory rule-sets) are explicitly **NOT** part of this engine: they are a **registry of separate, opt-in packages** selected by token in `ever.yml`, each registering additional tier-conditional controls behind the same governance seam — owned by `047-compliance-frameworks`. This feature ships the engine, the four-tier mapping, the `compliance:` config contract, the governance-event (audit) record, and the kill-switch; it does **not** ship any specific framework, the full **segregation-of-duties (SOD)** role/conflict machinery (deferred — only the tier→mode mapping ships now), nor name any specific regulator (that is a framework-package concern). The rule is absolute: the declared tier is the floor, resolved once at boot, and a higher tier MUST NOT be silently weakened by any plugin, mode override, or self-improvement commit.

## User Scenarios & Testing

### Primary user story

As an operator deploying an Ever Zero site or agent into a setting with governance obligations, I want to declare a single **risk tier** in `ever.yml` and have the framework automatically run the agent under the matching strictness — the right permission mode, an audit trail when the tier needs one, least-privilege tools, and a kill-switch for the highest tier — so that I get a defensible, reviewable governance posture from one declarative line, without writing code, without forking the core, and without having to wire each control by hand or remember to keep them consistent.

### Acceptance Scenarios

1. **Given** an `ever.yml` with no `compliance:` block, **When** the kernel resolves configuration at boot, **Then** the effective risk tier MUST be `standard` (the safe default) and the engine MUST be active without any plugin installed.

2. **Given** an `ever.yml` declaring `compliance: { risk_tier: low }`, **When** the engine resolves the tier, **Then** the default permission mode MUST be the permissive (auto-apply) mode and the policy gate MUST be allow-by-default, while the absolute floor (below) still holds.

3. **Given** `risk_tier: standard`, **When** the agent attempts a consequential capability (a tool call, a skill-script execution, or a memory write), **Then** the gate disposition MUST be **ask** (confirm-each-action), and a standing allow-rule MAY short-circuit the confirmation.

4. **Given** `risk_tier: high`, **When** any tool call, skill-script execution, memory write, or gate decision occurs, **Then** a governance (audit) event MUST be recorded for it — for **both** allow and deny outcomes — and the event MUST be attributable (who/what, which capability, the decision, the reason, a timestamp).

5. **Given** `risk_tier: high`, **When** an agent is granted its tool set, **Then** least-privilege scoping MUST be enforced: the agent MUST receive only the tools its task/sub-agent definition declares, and a tool outside that scope MUST NOT be reachable.

6. **Given** `risk_tier: critical`, **When** the agent attempts any capability that is not explicitly allowed for the tier, **Then** the gate MUST **deny by default** and the access MUST degrade (the run proceeds without that capability, attributably) rather than executing or crashing.

7. **Given** `risk_tier: critical` and a running agent, **When** the operator engages the kill-switch (a declarative control and/or a CLI verb), **Then** the active gate MUST flip to deny-everything for that environment so no further capability executes, **without** requiring a code change or a redeploy, and the engagement MUST itself be recorded as a governance event.

8. **Given** two tiers `A` and `B` where `A` is lower than `B` in the order `low < standard < high < critical`, **When** the resolved postures are compared, **Then** `B` MUST be at least as strict as `A` on **every** axis (permission mode, gate disposition, audit, tool scope) — monotonicity holds; no axis ever loosens as the tier rises.

9. **Given** a tier that mandates audit (`high`/`critical`) and an environment with no audit sink configured, **When** the engine resolves at boot, **Then** the engine MUST fail closed — refuse to boot the tier (or fall back to the safe deny posture) rather than run a mandated-audit tier with no place to record events. [NEEDS CLARIFICATION: refuse-to-boot vs. degrade-to-deny when a mandated audit sink is absent.]

10. **Given** a plugin (including a compliance-framework package, `047`) loaded under an active tier, **When** that plugin contributes controls, **Then** it MAY **tighten** the posture (add controls / additional denials) but MUST NOT **loosen** any axis the tier set — the tier is a floor the kernel enforces, and a loosening contribution MUST be rejected.

11. **Given** `risk_tier: critical` (deny-by-default) and a self-improvement commit that attempts to widen what the gate permits, **When** the change is evaluated, **Then** it MUST NOT be able to lower the tier's floor; the governance posture MUST be invariant under self-improvement (Principle 10 — improvement is eval-gated and reversible, never a path around the safety floor).

12. **Given** a declared tier, **When** the engine resolves it, **Then** the resolution MUST be logged/observable (which tier, which postures it selected, from which `ever.yml`) so the active posture is auditable — and resolution MUST happen **once at boot**, never re-decided per request on the hot path.

13. **Given** an invalid `risk_tier` value (not one of the four), **When** configuration is validated, **Then** the framework MUST reject it with a clear error rather than silently defaulting or admitting an unknown tier.

14. **Given** a compliance-framework package selected in `ever.yml` (`047`) that declares it requires at least a given tier, **When** the active `risk_tier` is lower than the framework's minimum, **Then** the engine MUST surface this as a configuration error (the framework's controls assume a floor the operator has not set) rather than enabling the framework under an insufficient tier. [NEEDS CLARIFICATION: whether a framework may *raise* the effective tier or only *require* a minimum — coordinated with `047`.]

### Edge Cases

- A capability is *statically* permitted by the tool scope but the **gate** would deny it at the active tier (e.g. `critical` deny-by-default) — the gate decision is authoritative; scope membership is necessary but not sufficient. The gate runs regardless of scope.
- The kill-switch is engaged while a tool call is mid-flight — the switch governs *future* gate clearances; an in-flight, already-cleared call completes (or is abandoned by the runtime), but no **new** access clears. [NEEDS CLARIFICATION: required behavior for an in-flight already-cleared capability when the kill-switch engages — abandon vs. let-complete.]
- A tier mandates audit but the audit sink throws/at-capacity at runtime — consistent with the fail-closed gate, an audit-write failure on a mandated-audit tier MUST be treated as a governance failure (degrade/deny), never a silent drop of the record.
- The repo declares both a `compliance:` tier and a per-sub-agent posture — precedence MUST be defined: the **most restrictive** wins (a sub-agent may be stricter than the repo tier, never laxer). [NEEDS CLARIFICATION: exact precedence between a repo-level tier and a per-agent/per-route override — most-restrictive-wins is the proposed rule.]
- `low` is selected for genuinely low-consequence work but the absolute floor still applies — even `low` MUST NOT disable the *existence* of the gate, drop the no-iframe/sandbox invariants of Principle 6, or make the policy gate bypassable; `low` only relaxes the *disposition* (allow-by-default), never removes the gate.
- A compliance-framework package is enabled but later removed — the engine MUST return cleanly to the bare tier posture (the framework's extra controls lift; the tier's own floor remains). Frameworks are additive and reversible (Principle 10).
- Two compliance-framework packages contribute conflicting tier-conditional controls — resolution is the framework registry's concern (`047`); from this engine's view, every contribution may only tighten, so the union of denials applies. [Pointer: `047` owns multi-framework conflict resolution.]

## Requirements

### Functional Requirements

- **FR-001**: The framework MUST recognize a declarative `compliance:` block in `ever.yml` whose `risk_tier` field is one of exactly `low | standard | high | critical`.
- **FR-002**: When no `compliance:` block (or no `risk_tier`) is present, the effective tier MUST default to `standard`. (Safe default)
- **FR-003**: The risk-tier engine MUST be **core and always present** — having and resolving a tier MUST NOT require installing any plugin. ("the risk-tier ENGINE is core".)
- **FR-004**: The engine MUST resolve the declared tier into a coordinated posture across three axes: the default **permission mode**, the **policy-gate disposition**, and the **least-privilege tool scope**. (compliance row)
- **FR-005**: `low` MUST map to an **auto** posture: the permissive (auto-apply) permission mode and an allow-by-default policy-gate disposition (subject to the absolute floor, NFR-001).
- **FR-006**: `standard` MUST map to an **ask** posture: a confirm-each-consequential-action permission mode and an ask-before-execute gate disposition; standing allow-rules MAY short-circuit.
- **FR-007**: `high` MUST map to **ask + audit**: the `standard` posture PLUS mandatory governance auditing (FR-010) AND enforced least-privilege tool scoping (FR-011).
- **FR-008**: `critical` MUST map to **deny-by-default + audit + kill-switch**: a deny-by-default gate disposition, mandatory auditing, enforced least-privilege scoping, AND a kill-switch (FR-012).
- **FR-009**: The four-tier mapping MUST be **monotonic** across every axis under the order `low < standard < high < critical`: a higher tier MUST be at least as strict as a lower tier on permission mode, gate disposition, audit, and tool scope; no axis MAY loosen as the tier rises. (Acceptance #8.)
- **FR-010**: At tiers that mandate audit (`high`/`critical`), the engine MUST record a **governance (audit) event** for every gate decision (allow AND deny), tool call, skill-script execution, and memory write; each event MUST be **attributable** (the acting agent/sub-agent, the capability, the decision, the reason, an ISO timestamp) and **reviewable**. (Principle 10 — reviewable)
- **FR-011**: At tiers that enforce it (`high`/`critical`), least-privilege **tool scoping** MUST be applied: an agent/sub-agent MUST receive only the tools its definition declares, and a tool outside that scope MUST NOT be reachable (the scope grants nothing it does not list, and never bypasses the active mode or the gate). (Principle 9)
- **FR-012**: At `critical`, the engine MUST provide a **kill-switch**: a declarative control (and a CLI verb) that flips the active policy gate to deny-everything for the environment so no further capability executes, **without** a code change or redeploy; engaging the kill-switch MUST itself be recorded as a governance event (FR-010).
- **FR-013**: At `critical`, the policy-gate disposition MUST be **deny-by-default**: a capability runs only if explicitly allowed for the tier; an unlisted/denied access MUST **degrade** (the render proceeds without the capability, attributably) and MUST NOT crash or bypass the gate. (Principle 6; the existing fail-closed gate behavior.)
- **FR-014**: The tier MUST be a **floor the kernel enforces**: a plugin (including any `047` compliance-framework package) MAY tighten the posture (add controls / denials) but MUST NOT loosen any axis the tier set; a loosening contribution MUST be rejected. (Principle 9; Acceptance #10.)
- **FR-015**: Tier resolution MUST happen **once at boot** (with the other config/select/resolve lifecycle phases), be **logged/observable** (the tier, the selected postures, the source), and MUST NOT be re-decided per request on the hot path. (Principle 4 cache-first ordering)
- **FR-016**: An invalid `risk_tier` (not one of the four) MUST be rejected at configuration validation with a clear error — never silently defaulted or admitted as unknown. (Acceptance #13.)
- **FR-017**: Compliance **frameworks** MUST be modeled as a **registry of separate, opt-in packages** selected by token in `ever.yml` (owned by `047-compliance-frameworks`), each registering tier-conditional controls behind this engine's governance seam; this engine MUST NOT embed any specific framework or name any specific regulator. (Principle 9.)
- **FR-018**: A compliance-framework package MAY declare a **minimum required tier**; when the active `risk_tier` is below that minimum, the engine MUST surface a configuration error rather than enabling the framework under an insufficient tier. (Acceptance #14; coordinated with `047`.)
- **FR-019**: The engine MUST expose the resolved posture to the runtime as a typed value the existing policy gate and permission model **consume** (select/tighten their defaults from), not as a parallel enforcement path — it composes with, and never replaces, the existing gate and five-mode permission model. (Additive rule)
- **FR-020**: Secrets needed by any audit sink or kill-switch transport (e.g. an external audit log endpoint) MUST be referenced **by name** in `ever.yml` and resolved through the secrets provider, never stored inline. (Principle 9.)

### Non-Functional Requirements & Constraints

- **NFR-001 (Absolute floor — Principle 6)**: No tier — not even `low` — MAY disable the *existence* of the policy gate, make it bypassable, or drop the Principle-6 sandbox/no-iframe invariants. A tier relaxes the gate's *disposition* (allow-by-default at `low`), never its presence. The gate-before-execution rule is invariant across all four tiers.
- **NFR-002 (Fail-closed — Principle 6)**: Every mandated control MUST fail closed: a gate that throws is a deny; an audit-write failure on a mandated-audit tier is a governance failure (degrade/deny), not a silent drop; a missing mandated audit sink refuses the tier rather than running it unaudited (Acceptance #9). A misconfiguration MUST never become an accidental allow.
- **NFR-003 (Least privilege — Principle 9)**: The tier posture MUST express least privilege: the higher the tier, the narrower the default grant; tool scope is the declared set and nothing more, and the scope never grants a capability nor bypasses the active mode/gate.
- **NFR-004 (Reviewable & reversible — Principle 10)**: The governance posture, the audit trail, and any framework selection MUST be reviewable (a declarative `ever.yml` block + an attributable event log read like a description, not a codebase) and reversible (removing a framework or lowering a tier is a clean config change; the audit record is append-only and never silently rewritten). Self-improvement MUST NOT lower the floor.
- **NFR-005 (Additive — never remove)**: This engine MUST be purely additive: it introduces a new core seam and an `ever.yml` block; it MUST NOT remove or break the existing policy gate, the five-mode permission model, sub-agent tool scoping, or any public API. It *selects and tightens* existing controls.
- **NFR-006 (Declarative, facts-not-code — Principle 1)**: The tier and the `compliance:` block MUST be declarative `ever.yml`/data; governance MUST NOT require an `ever.config.ts` or any code in the data repo. The posture is configuration, never executable config.
- **NFR-007 (Performance)**: Tier resolution is a boot-time step; per-request the gate already runs on every primitive access, so the tier adds **no new hot-path decision** beyond the disposition the gate already evaluates. Audit recording MUST be off the critical render path where the tier does not mandate it.
- **CON-001 (Packaging)**: The engine ships in `@ever-zero/core` (the governance seam + the tier→posture mapping + the `compliance:` contract) with the runtime wiring in `@ever-zero/runtime` and the kill-switch verb in the `0` CLI (`apps/cli`). No new top-level package is created for the engine itself. Compliance-FRAMEWORK packages live under `packages/plugins/` and are owned by `047` (v1 ships exactly one such package; this spec ships none).
- **CON-002 (Relationship to existing features)**: This feature **extends** `016-policy-gate` (it selects the gate's disposition and adds the deny-by-default + kill-switch postures; it does not fork the gate) and `027-agentic-primitives` (it tightens the per-primitive gate clearance and the tool scope the render Agent receives). It is **extended by** `047-compliance-frameworks` (the framework registry registers tier-conditional controls behind this engine's seam). The five-mode permission model (`006-cli-console`) is the permission-mode axis this engine selects a default for. Full **SOD** (maker/checker/executor/auditor roles + conflict matrix) is **out of scope** here and deferred.

### Key Entities

- **Risk tier** — the ordered enum `low | standard | high | critical`; the single declared governance level that selects a coordinated posture. The order defines monotonicity (FR-009).
- **`compliance:` config block** — the declarative `ever.yml` section carrying `risk_tier` (and, via `047`, an opt-in `frameworks` selection); the reviewable source of the posture (FR-001, NFR-006).
- **Governance posture** — the resolved, typed bundle the engine produces from a tier: `{ permissionMode default, gateDisposition, auditMandated, toolScopeEnforced, killSwitchEnabled }`. Consumed by the existing gate and permission model (FR-004/019).
- **Gate disposition** — the tier-selected mode the existing policy gate runs in: `allow-by-default` (`low`) → `ask` (`standard`/`high`) → `deny-by-default` (`critical`). A selection over the *existing* gate, not a new gate (CON-002).
- **Permission-mode default** — the tier-selected default for the existing five-mode permission model (the auto/ask axis); a per-session mode change is still possible but may only be *stricter* than the tier floor (Edge case precedence).
- **Tool scope (least privilege)** — the declared set of tools an agent/sub-agent receives; enforced at `high`/`critical` so a tool outside the set is unreachable and the scope grants nothing it does not list (FR-011, NFR-003).
- **Governance (audit) event** — the attributable, append-only record written at audit-mandated tiers for every gate decision / tool call / skill-script execution / memory write / kill-switch engagement: `{ actor, capability, decision, reason, at }` (FR-010, NFR-004).
- **Audit sink** — the swappable destination governance events are written to (secrets by name, NFR-002/FR-020); a missing mandated sink fails closed (Acceptance #9).
- **Kill-switch** — the `critical`-tier control (declarative + a CLI verb) that flips the active gate to deny-everything for the environment without a code change/redeploy; its engagement is itself audited (FR-012).
- **Floor enforcement** — the kernel rule that a tier is a minimum: contributions may only tighten, never loosen, any axis (FR-014); self-improvement cannot lower it (FR-011/Acceptance #11).
- **Compliance-framework registry** (boundary — owned by `047`) — the set of opt-in framework packages selected by token in `ever.yml`, each registering tier-conditional controls behind this engine's governance seam; this engine defines the seam, `047` defines the registry and the packages (FR-017).

## Out of Scope

- **Any specific compliance framework / named regulator.** The engine names no regulator and ships no framework; the registry of opt-in framework packages — and the one package shipped first — is owned by `047-compliance-frameworks`. This spec ships the *mechanism*, not a framework.
- **Full segregation-of-duties (SOD).** Roles (maker/checker/executor/auditor), the conflict matrix, role assignments, isolation, and handoffs are **deferred**: only the `risk_tier → permission-mode/gate/scope` mapping ships now. A later feature may add SOD behind the same governance seam.
- **The policy gate's internals** — banned-pattern analysis, allowlists, SRI pinning, the no-iframe hardening stack, and the per-primitive fail-closed gate machinery are owned by `016-policy-gate` and `027-agentic-primitives`; this feature *selects the disposition* of that gate and *adds* the deny-by-default/kill-switch postures, it does not re-implement the gate.
- **The five-mode permission model itself** — the modes, the mode gate, and allow-rule semantics are owned by `006-cli-console`; this feature selects a tier *default* for the mode axis.
- **The audit-sink transport implementations** (a specific external log service, a SIEM exporter, signing/immutability backends) — the engine defines the audit-event shape + the swappable sink seam; concrete sinks are plugins/config (and named-secret transports), not part of this core engine.
- **Self-improvement eval gates / golden-snapshot regression gates** — owned by `013`/`017`; this feature only asserts that self-improvement MUST NOT lower the tier floor (Principle 10).
- **Authentication / RBAC / per-route auth policy** — separate features; the governance tier governs *capability execution*, not request authentication.
- **Any specific file format, wire encoding, audit-log schema dialect, or kill-switch transport** — all such HOW decisions are deferred to the implementation plan and contracts.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design or a Constitution principle (P6, P9, P10) — no invented section numbers.
- [ ] The four tiers `low | standard | high | critical` are present, ordered, and each mapped to its posture (auto / ask / ask+audit / deny-by-default+audit+kill-switch).
- [ ] The mapping is stated as monotonic across all four axes (permission mode, gate disposition, audit, tool scope).
- [ ] The engine is established as **core and always present** (default tier `standard`, no plugin required to have a tier).
- [ ] The engine is **additive**: it selects/tightens the existing policy gate and five-mode permission model rather than forking or replacing them.
- [ ] Compliance **frameworks** are explicitly a registry of separate **opt-in packages** (owned by `047`), not embedded in this engine; no specific regulator is named here.
- [ ] Full SOD is explicitly **deferred**; only the `risk_tier → permission-mode/gate/scope` mapping ships now.
- [ ] The kill-switch (declarative + CLI verb, no redeploy) and `critical` deny-by-default are captured, and engaging the kill-switch is itself audited.
- [ ] The absolute floor (Principle 6: gate always exists, never bypassable, sandbox/no-iframe invariant) holds for **every** tier including `low`.
- [ ] Fail-closed behavior is required for every mandated control (gate throw = deny; audit-write failure = governance failure; missing mandated sink refuses the tier).
- [ ] The tier is a kernel-enforced floor: plugins/frameworks may only tighten; self-improvement cannot lower it.
- [ ] Secrets for any audit/kill-switch transport are by name only (Principle 9).
- [ ] No implementation technology, library, or code appears in the requirements.
- [ ] All genuine ambiguities are marked `[NEEDS CLARIFICATION]` rather than guessed.

## Clarifications

- [NEEDS CLARIFICATION: when a mandated-audit tier (`high`/`critical`) is configured with no audit sink — does the engine refuse to boot the tier, or degrade to the safe deny posture? (Acceptance #9 / NFR-002.)]
- [NEEDS CLARIFICATION: kill-switch semantics for an in-flight, already-cleared capability — is it abandoned by the runtime or allowed to complete, with only *new* clearances denied? (Edge case.)]
- [NEEDS CLARIFICATION: exact precedence between a repo-level `risk_tier` and a per-sub-agent or per-route override — the proposed rule is most-restrictive-wins (an override may be stricter, never laxer). (Edge case.)]
- [NEEDS CLARIFICATION: whether a compliance-framework package (`047`) may *raise* the effective tier or only *require* a minimum tier (FR-018 / Acceptance #14) — coordinated with `047`.]
- [NEEDS CLARIFICATION: who may select/override the active tier — operator-only via `ever.yml`, or may a hosted control plane set it — and whether a per-session mode change is bounded by the tier floor (proposed: bounded — stricter only).]
- [NEEDS CLARIFICATION: the minimum attributable identity for a governance event when no authenticated principal exists (e.g. an anonymous render) — actor = the agent/sub-agent id vs. a richer principal.]
