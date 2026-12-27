# Contract: the risk-tier governance seam — invariants & boundaries

**Feature** `039-risk-tiers` · Spec `../spec.md` · Plan `../plan.md` · Types `./risk-tier.ts` · Config `./compliance-config.schema.json`.
**Design refs:** The design (the compliance row — risk-tier module maps to permission modes; compliance = risk tiers only; frameworks are separate opt-in packages; engine core; frameworks separate opt-in packages; ship the tier→mode mapping; defer full SOD). **Constitution:** Principle 6 (gate before execution), Principle 9 (least privilege, secrets by name, runtime-selected), Principle 10 (reviewable, reversible, eval-gated).

This file states, in prose, the invariants the governance seam (`GovernanceProvider`) MUST uphold and the exact boundaries with the features it composes with. The typed shapes are in `./risk-tier.ts`; the `ever.yml` block is in `./compliance-config.schema.json`. These are illustrative design contracts, not an implementation.

---

## I. The seam invariants (every governance implementation MUST uphold)

1. **Resolve once at boot.** A declared `risk_tier` resolves to exactly one `GovernancePosture` during the kernel resolve phase (load → config → select → **governance-resolve** → register). The posture is built once and reused; it is **never** re-decided per request on the hot path (FR-015, NFR-007, Principle 4). The resolution is logged/observable (the tier, the selected postures, the source `ever.yml`).

2. **The mapping is fixed and monotonic.** The tier → posture map (`TIER_POSTURE`) is fixed: `low→auto` · `standard→ask` · `high→ask+audit+least-privilege` · `critical→deny-by-default+audit+least-privilege+kill-switch`. Under the order `low < standard < high < critical`, a higher tier is **at least as strict on every axis** (permission-mode default, gate disposition, audit, tool scope, kill-switch) — `assertTierMonotone` guards this (the `016-policy-gate` `assertMonotone` precedent). No axis loosens as the tier rises (FR-009).

3. **The absolute floor (Principle 6) holds for every tier.** No tier — **not even `low`** — may disable the *existence* of the policy gate, make it bypassable, or drop the Principle-6 sandbox/no-iframe invariants. A tier selects the gate's **disposition** (`allow-by-default | ask | deny-by-default`), never its presence. There is deliberately **no** `GateDisposition` value meaning "no gate" (NFR-001). The gate-before-execution rule is invariant across all four tiers.

4. **Select-and-tighten, never fork.** The engine produces a `GovernancePosture` the **existing** controls consume — it does not introduce a second enforcement path (FR-019, NFR-005):
   - the gate **disposition** is applied to the existing fail-closed primitive-access gate (`packages/runtime/src/agentic/gate.ts` — `clearGate`/`ALLOW_ALL_GATE`/`denyAllGate`), preserving its fail-closed contract (a gate that throws is a deny);
   - the **permission-mode default** is a selection over the existing five-mode model (`apps/cli/.../console/permission/modes.ts` — `FiveModeGate`/`PERMISSION_MODES`); the modes are not changed;
   - **tool scope** enforces the existing sub-agent scoped set (`apps/cli/.../console/agents/registry.ts` — `isToolInScope`), not a new scoping model.

5. **Fail closed for every mandated control (NFR-002).** A gate that throws is a deny (inherited from `clearGate`). A `high`/`critical` tier with no resolvable `AuditSink` fails closed (refuses the tier, or degrades to the deny posture — `[NEEDS CLARIFICATION]`). An audit-write failure on a mandated-audit tier is a **governance failure** (degrade/deny), never a silent drop of the record. A misconfiguration MUST never become an accidental allow.

6. **The tier is a kernel-enforced floor; contributions tighten-only (FR-014).** Any contribution behind this seam — including a `047` compliance-framework control — may **add** controls/denials (tighten the posture) but MUST NOT loosen any axis the tier set. The kernel `floor-guard` rejects a loosening contribution. The floor is **invariant under self-improvement**: a self-improvement commit may never lower it (Principle 10, Acceptance #11).

7. **`critical` = deny-by-default + audit + kill-switch.** At `critical`, the gate disposition is deny-by-default: a capability runs only if explicitly allowed for the tier; an unlisted/denied access **degrades** (the render proceeds without the capability, attributably) rather than crashing or bypassing the gate (FR-013). The kill-switch (`FR-012`) flips the active gate to deny-everything for the environment (the existing `denyAllGate` shape) — engaged declaratively or via `0 compliance kill`, with **no code change or redeploy** — and its engagement is itself a `GovernanceEvent`.

8. **Audit is attributable, append-only, and reviewable (FR-010, NFR-004).** At `high`/`critical`, every gate decision (**allow and deny**), tool call, skill-script execution, memory write, and kill-switch engagement is recorded as a `GovernanceEvent` `{ actor, capability, decision, reason, at }` through the swappable `AuditSink`. The trail reads like a description of what happened, never a codebase; it is append-only and never silently rewritten.

9. **Declarative + secrets by name (Principles 1 & 9).** The `compliance:` block is declarative `ever.yml` data (no `ever.config.ts`); any audit/kill-switch transport secret is referenced **by name** and resolved through the secrets provider, never inline (FR-020, NFR-006).

---

## II. Boundaries (what this seam owns vs. what owns it)

- **`016-policy-gate` — EXTENDED, not forked.** That feature owns the gate machinery (banned patterns, allowlists, SRI, the no-iframe hardening stack) and the fail-closed primitive-access gate. This engine **selects the gate's disposition** per tier and **adds** the `critical` deny-by-default + kill-switch postures. It MUST consume the existing gate; it MUST NOT re-implement banned-pattern/allowlist/SRI logic.

- **`027-agentic-primitives` — TIGHTENED.** That feature routes every tool call / skill-script execution / memory write through the fail-closed gate and defines the sub-agent scoped tool-set. This engine tightens the per-primitive clearance (the disposition) and enforces the tool scope at `high`/`critical`. It consumes `clearGate` and `isToolInScope`; it does not change their contracts.

- **`006-cli-console` — DEFAULTED.** That feature owns the five permission modes and `FiveModeGate`. This engine selects a tier **default** for the mode axis; a per-session mode change stays possible but is bounded by the tier floor (stricter-only). The modes themselves are unchanged.

- **`047-compliance-frameworks` — the REGISTRY that extends this seam.** That feature owns the registry of opt-in compliance-FRAMEWORK packages (the named regulators) and the one package shipped first. Each framework registers tier-conditional controls **behind this engine's `GovernanceProvider` seam** and may only tighten the floor (FR-014/017). A framework may declare a minimum required tier; selecting it under a lower active `risk_tier` is a configuration error (FR-018). This engine defines the seam + the `frameworks` reserved config field; it defines **no** framework and names **no** regulator.

- **Full SOD — DEFERRED.** Roles (maker/checker/executor/auditor), the conflict matrix, assignments, isolation, and handoffs are out of scope. Only the `risk_tier → permission-mode/gate/scope` mapping ships now. The seam is designed so SOD can be added additively later behind the same `GovernanceProvider`, without changing the tier contract.

---

## III. Open clarifications (routed to Governance; carried in `../spec.md` §Clarifications)

- Missing mandated audit sink on `high`/`critical`: refuse-to-boot vs. degrade-to-deny.
- Kill-switch semantics for an in-flight, already-cleared capability: abandon vs. let-complete (only **new** clearances are denied either way).
- Precedence between a repo-level `risk_tier` and a per-sub-agent/per-route override: proposed **most-restrictive-wins** (an override may be stricter, never laxer).
- Whether a `047` framework may **raise** the effective tier or only **require** a minimum.
- Tier-selection authority (operator-only via `ever.yml` vs. a hosted control plane) + whether a per-session mode change is bounded by the floor (proposed: bounded — stricter only).
- The minimum attributable identity (`actor`) for a `GovernanceEvent` when no authenticated principal exists.
