# Phase 0 — Research: Risk tiers & governance engine

**Feature**: `039-risk-tiers` · **Spec**: ./spec.md · **Plan**: ./plan.md

The decisions to lock before design, all grounded in the **design (the
compliance row "risk-tier module maps to permission modes"; compliance = risk tiers, specific
frameworks ship as separate opt-in packages the risk-tier ENGINE is core
+ frameworks are separate opt-in PACKAGES, ship the `risk_tier → permission-mode` mapping +
defer full SOD) and the **Constitution** (Principle 6 — policy gate before anything executes; Principle 9
— least privilege, selection + secrets by name in `ever.yml`; Principle 10 — reviewable/reversible
commits; Principle 1 — declarative `ever.yml`). Each entry is **Decision / Rationale / Alternatives
considered**, citing the design / principle. Ever Zero-native surfaces that already exist are cited
by real path; anything not yet in the repo is **(proposed)**. Genuine gaps are logged as
`[NEEDS CLARIFICATION]`, not decided.

> **Native phrasing.** Risk tiers, the governance engine, and per-framework rule maps are expressed as a
> NATIVE Ever Zero governance capability in generic terms. No external standard, runtime, or product is named
> or credited (repo rules). A regulator name is named only inside the dedicated framework packages
> (`047-compliance-frameworks`), never here.

---

## D1 — The engine is core; frameworks are opt-in packages

**Decision.** The risk-tier mechanism ships in `@ever-zero/core` (the governance seam + the four-tier→posture
mapping + the `compliance:` config shape). Named compliance **frameworks** are a registry of separate,
opt-in packages selected by token in `ever.yml`, each registering tier-conditional controls behind this
engine's seam — owned by `047-compliance-frameworks`. This feature ships one core seam + the four-tier
mapping; it ships **no** framework and names **no** regulator.

**Rationale.** The design: "compliance frameworks are SEPARATE opt-in
PACKAGES (not embedded); the risk-tier ENGINE is core; v1 ships exactly one framework package." This is
the established plugin/extension-point pattern (P8/P9): the engine defines the seam, frameworks register
against it, selection is by name in `ever.yml`. Keeping frameworks out of the engine keeps the core
OSS-clean and lets new regimes ship as pure data + a small package.

**Alternatives considered.** (a) Embed a fixed set of frameworks in the engine — rejected; the design forbids it
and it couples the core to specific regulators. (b) Make frameworks plain data files with no package
boundary — rejected; a framework needs to contribute validators/controls behind a seam, so a package +
extension point is the right unit (the *rules* it carries are still declarative data, P1).

---

## D2 — Four ordered tiers, fixed monotonic mapping

**Decision.** Ship exactly four tiers `low | standard | high | critical`, ordered by strictness, with a
**fixed monotonic mapping** `low→auto · standard→ask · high→ask+audit · critical→deny-by-default+audit+
kill-switch`, monotone on all four axes (FR-009). The mapping is a fixed table (`TIER_POSTURE`) guarded
by an `assertTierMonotone` invariant. `standard` is the default when `compliance:`/`risk_tier` is absent
(FR-002).

**Rationale.** the design fixes the enum (Ever Zero deliberately uses `standard`, not `medium`)
and the "maps to permission modes" mapping. Monotonicity (FR-009) mirrors the `016-policy-gate` profile
ordering (`strict ⊇ balanced ⊇ trusted`) and its `assertMonotone` precedent — a reviewer can reason
"raising the tier can only tighten, never loosen." Defaulting to `standard` (ask) keeps the safe-by-default
posture without forcing every greenfield repo to opt out.

**Alternatives considered.** (a) Free-form per-axis config instead of a fixed table — rejected; loses the
single-declaration value and the monotone floor guarantee. (b) A five-value enum with `medium` —
rejected; the design fixes the four-value `standard` spelling. (c) Default `low` — rejected; silently
weakens the out-of-the-box posture.

---

## D3 — Select-and-tighten the EXISTING controls, never fork

**Decision.** Map the tier to a *disposition* of the existing fail-closed primitive-access gate
(`packages/runtime/src/agentic/gate.ts` — `clearGate` / `ALLOW_ALL_GATE` / `denyAllGate`), a *default*
over the existing five-mode permission model, and *enforcement* of the existing per-sub-agent tool scope.
The engine produces a typed `GovernancePosture` that those existing surfaces CONSUME (FR-019); it
introduces no second enforcement path.

**Rationale.** `027-agentic-primitives` already routes **every** tool call / skill-script exec / memory
write through the fail-closed gate (Principle 6); `006-cli-console` owns the five modes + `FiveModeGate`;
the per-sub-agent scope (`tools: string[]`, `isToolInScope`) already exists. Reusing them keeps a single
trust boundary (one place to audit, one place to bypass) and honors "improve additively, never remove"
(NFR-005).

**Alternatives considered.** (a) A bespoke parallel governance gate — rejected; NFR-001/FR-019; it would
create a second, divergent choke point and a bypass surface. (b) New tier-specific permission modes —
rejected; duplicates the five-mode model, and the design says tiers "map to" the existing one.

---

## D4 — `critical` = deny-by-default reusing `denyAllGate`

**Decision.** `critical` runs the existing gate in a **deny-by-default** disposition, and the kill-switch
engages the SAME primitive. The existing runtime gate already ships `denyAllGate`, whose documented use
literally includes "kill-switches." A denied capability **degrades** (the run proceeds without it,
attributably) rather than crashing or bypassing (FR-013).

**Rationale.** FR-008/012/013. Reusing `denyAllGate` for both `critical`'s default disposition and the
kill-switch means there is exactly one deny-everything primitive — no new mechanism, no drift. Degrade-on-
deny matches Ever Zero's "deny degrades, never bypasses" posture (the agentic gate `deny(reason)` is always
attributable).

**Alternatives considered.** (a) A new deny primitive for `critical` — rejected; `denyAllGate` already
exists and is the documented kill-switch primitive. (b) Hard-fail (crash) on a denied capability —
rejected; FR-013 requires a graceful, attributable degrade so the visitor/agent still gets a usable
result.

---

## D5 — Audit as an attributable, append-only `GovernanceEvent` through a swappable sink

**Decision.** At `high`/`critical`, record a `GovernanceEvent { actor, capability, decision, reason, at }`
for every gate decision (allow AND deny), tool call, skill-script exec, memory write, and kill-switch
engagement, emitted through a swappable `AuditSink`. The default sink ships in core as a local structured
log (OSS); immutable/WORM/external sinks are opt-in plugins. Mirror the `016` `GateEvent`/`GateEventSink`
clock-injectable precedent. Transport secrets are by name (FR-020).

**Rationale.** Principle 10 (reviewable). `016`'s `GateEvent` is "a traced anomaly signal, not a silent
failure," emitted through a swappable sink — the governance audit is the same pattern, made *mandatory* by
tier (FR-010). Keeping the sink a seam (P8) and secrets-by-name (P9) keeps the default OSS-clean while
allowing hosted deployments to plug in an external store.

**Alternatives considered.** (a) Hard-wire audit to OpenTelemetry — rejected; that's one sink, not the
contract; the `ObservabilityPoint` already carries OTel and the audit composes with it. (b) Make audit
always-on for all tiers — rejected; `low`/`standard` deliberately leave it off by default (cost + noise),
though an operator may raise it.

---

## D6 — Fail-closed everywhere

**Decision.** Every mandated control fails closed. A gate that throws is a deny (the existing behavior). A
**missing mandated audit sink** at `high`/`critical` refuses the tier (or degrades to the safe deny
posture) rather than running unaudited (Acceptance #9). An **audit-write failure** on a mandated tier is a
governance failure (degrade/deny), never a silent drop of the record. A misconfiguration must never become
an accidental allow.

**Rationale.** NFR-002 + Principle 6. This is the universal Ever Zero safety posture (the gate is fail-closed;
`016` rejects on resolver failure rather than emitting an empty manifest). Governance must inherit it:
the whole point of a mandated-audit tier is that decisions are recorded, so an unrecordable decision is a
failure, not a pass.

**Open — `[NEEDS CLARIFICATION]`.** Whether a mandated-audit tier with a missing sink **refuses to boot**
or **degrades to deny** at runtime. The design names fail-closed but not which of the two. Recorded;
routed to Governance.

**Alternatives considered.** (a) Warn-and-continue on a missing/failing sink — rejected; that silently
runs a mandated-audit tier unaudited. (b) Buffer events in memory indefinitely on sink failure — rejected;
unbounded buffering hides a governance failure and risks loss.

---

## D7 — The tier is a kernel-enforced floor

**Decision.** The tier is a **floor the kernel enforces** at the `register`/`resolve` lifecycle phase: any
contribution — including a `047` framework package's controls — may only **tighten** the posture; a
loosening contribution is rejected (`floor-guard`, FR-014). Self-improvement cannot lower it (FR-011 /
Acceptance #11) — the governance posture is invariant under self-improvement.

**Rationale.** Principle 9 (least privilege, kernel-mediated lifecycle) + Principle 10. The kernel already
resolves providers/extensions in a typed lifecycle; floor-enforcement is a guard at that phase, off the
hot path. A floor that a plugin or a self-improvement commit could quietly lower would defeat the entire
governance guarantee.

**Alternatives considered.** (a) Trust contributions to self-police — rejected; a governance floor must be
mechanically enforced, not advisory. (b) Enforce the floor per-request — rejected; it is a boot-time
property (the posture is resolved once at boot, D8); per-request enforcement would add hot-path cost for
no benefit.

---

## D8 — Resolve once at boot, observable

**Decision.** The tier→posture resolution is a **resolve-phase** step in the kernel lifecycle (load →
config → select → **resolve (tier→posture)** → register), logged/observable (the tier, the selected
postures, the source `ever.yml`). It is **never re-decided per request** on the hot path (FR-015).

**Rationale.** Principle 4 (cache-first ordering) + the design ("resolved once at boot"). The
per-request gate already runs on every primitive access, so the tier adds **no new hot-path decision**
beyond the disposition the gate already evaluates (NFR-007). Observability of the resolution makes the
active posture auditable (Acceptance #12).

**Alternatives considered.** (a) Re-resolve per request to allow live tier changes — rejected; adds
hot-path cost and contradicts "resolved once at boot"; a tier change is an `ever.yml` diff + a reboot/
reload, which is the reviewable path anyway. (b) Resolve lazily on first capability — rejected; a
mandated-audit tier must fail closed at boot if its sink is missing (D6), so resolution must be eager.

---

## D9 — Declarative `compliance:` block, validated

**Decision.** Governance is a declarative `compliance: { risk_tier, kill_switch, audit, overrides, /*
frameworks (047) */, /* sod (reserved) */ }` block on the IO-free on-ramp contract
(`packages/core/src/onramp/contract.ts`), validated at the kernel `select` phase / the `ever.yml`
emitter-validator. An invalid `risk_tier` (not one of the four) is rejected at validation (FR-016). The
kernel continues to receive only its `DeclarativeSelection`; the host/CLI parses `compliance:` (the
kernel never opens `ever.yml` itself).

**Rationale.** Principle 1 ("Configuration MUST be declarative YAML (`ever.yml`), never a
`ever.config.ts`") + Principle 9. The placement-policy precedent (`026`) is identical — a declarative
`ever.yml` opt-in that is "the SELECTION surface only." Validating at `select` rejects a bad tier before
boot, not at request time.

**Alternatives considered.** (a) A governance config module in code — rejected; violates P1. (b) Put the
tier only on each route — rejected; the tier is a site/deployment-level posture with optional per-route
TIGHTENING (overrides, D7), so the primary home is the top-level `compliance:` block.

---

## The kill-switch is operator-facing + declarative

**Decision.** Provide a `compliance.kill_switch` declarative control AND a `0 compliance kill` / `0
compliance resume` CLI verb that flips the active gate to `denyAllGate(...)` for the environment WITHOUT a
code change or redeploy. Engaging (and resuming) is itself recorded as a `GovernanceEvent` (FR-012). The
verb lives in `apps/cli` (the `0` binary) and changes posture, never code (P1).

**Rationale.** The design. The runtime already has the `denyAllGate` primitive (D4); the kill-switch is the
operator-facing way to engage it live. A redeploy-free halt is the operational requirement for a
`critical` incident.

**Open — `[NEEDS CLARIFICATION]`.** The behavior for an **in-flight, already-cleared** capability when the
switch engages — abandon it, or let it complete, with only NEW clearances denied. The switch governs
future clearances by construction; the in-flight policy is unspecified. Recorded; routed to Governance.

**Alternatives considered.** (a) A code/redeploy-based halt — rejected; FR-012 requires no code change/
redeploy. (b) A resume that is not audited — rejected; a silent un-halt defeats the audit guarantee.

---

## D11 — Permission-mode default per tier (proposed map)

**Decision.** Map each tier to a DEFAULT over the existing five modes (`plan | read-only | accept-edits |
prompt | bypass`, `apps/cli/src/console/permission/modes.ts`, `FiveModeGate`): **proposed**
`low→accept-edits`, `standard`/`high→prompt`, `critical→read-only`. No mode is minted; the existing
`PERMISSION_MODES` are reused verbatim. A per-session mode change stays possible but is bounded by the
tier floor (**stricter-only**).

**Rationale.** `006-cli-console` owns the modes + `FiveModeGate`; this engine maps a tier to a mode
*default* (CON-002), it does not own the modes. Reusing the five real modes keeps governance consistent
with the shipped console gate and avoids a second permission vocabulary. The stricter-only session bound
preserves the floor (D7).

**Open — `[NEEDS CLARIFICATION]`.** The exact mode per tier and the tier-selection authority (operator-
only via `ever.yml` vs a hosted control plane; whether a per-session change is bounded — proposed:
stricter-only). The design names the auto/ask/deny intent but not the precise mode mapping. Recorded;
routed to Governance.

**Alternatives considered.** (a) `low→bypass` — kept as a candidate but `accept-edits` is the proposed
default (still auto-apply, but retains the P1 code-shaped-write rejection that `bypass` also retains; the
exact pick is the open item). (b) Mint tier-specific modes — rejected; duplicates the five-mode model (D3).

---

## D12 — Full SOD is deferred

**Decision.** Ship only the `risk_tier → permission-mode/gate/scope` mapping now. Full **Segregation of
Duties** (maker/checker/executor/auditor roles, a conflict matrix, role attribution, the git-host
structural enforcement model) is **deferred** to a later feature behind the same governance seam. The
`compliance:` schema reserves an OPTIONAL, advisory `sod` sub-block (validated-but-not-enforced) so the
later addition is additive, not a breaking change.

**Rationale.** The design: "defer full SOD; ship risk_tier→permission-
mode mapping." Designing the seam so SOD can be added additively (and reserving the shape now) avoids a
later breaking change while keeping the engine honest about what it does and does not yet enforce.

**Alternatives considered.** (a) Implement SOD now — rejected; out of scope per the design and a large surface
(role model + git-host enforcement) that deserves its own spec. (b) Omit the `sod` shape entirely —
rejected; reserving the advisory block makes the later addition additive rather than breaking.

---

## D13 — Framework minimum-tier handshake

**Decision.** A `047` framework package MAY declare a **minimum required tier**; when the active
`risk_tier` is below that minimum, the engine surfaces a **configuration error** rather than enabling the
framework under an insufficient tier (FR-018). A framework contribution may only TIGHTEN the posture
(D7/D1).

**Rationale.** Acceptance #14. A framework's controls assume a floor; running it under a laxer tier would
silently under-enforce. Erroring at boot (the resolve/register phase) makes the mismatch explicit and
fail-closed.

**Open — `[NEEDS CLARIFICATION]`.** Whether a framework may *raise* the effective tier or only *require* a
minimum (and error otherwise). Coordinated with `047`. Recorded; routed to Governance.

**Alternatives considered.** (a) Silently raise the tier to the framework's minimum — rejected (pending
the open item); raising governance silently surprises the operator. (b) Ignore the minimum and run anyway
— rejected; defeats the framework's assumed floor.

---

## Open clarifications (six genuine gaps — routed to Governance, not decided)

1. **Missing mandated audit sink** — refuse-to-boot vs degrade-to-deny when a `high`/`critical` tier has
   no resolvable sink (D6 / Acceptance #9 / NFR-002).
2. **Kill-switch in-flight semantics** — abandon vs let-complete an already-cleared capability when the
   switch engages; only NEW clearances are denied by construction (Edge case / FR-012).
3. **Repo-tier vs override precedence** — proposed **most-restrictive-wins** (an override may be stricter,
   never laxer) (D7 / Edge case / FR-014).
4. **Framework raise-vs-require tier** — may a framework raise the effective tier or only require a
   minimum (D13 / FR-018, coordinated with `047`).
5. **Tier-selection authority + per-session mode bound** — operator-only via `ever.yml` vs a hosted
   control plane; per-session change bounded STRICTER-only (D11 / FR-015).
6. **Minimum attributable identity** for a `GovernanceEvent` when no authenticated principal exists (e.g.
   an anonymous render) — actor = the agent/sub-agent id vs a richer principal (D5 / FR-010).

---

## Implementation status & known gaps / follow-ups (recorded; nothing shipped yet)

- **Engine is new (proposed).** No `compliance:` block, `GovernanceProvider`, `GovernancePosture`,
  `TIER_POSTURE`, `floor-guard`, `AuditSink`, or `KillSwitch` exists in the repo today. This spec proposes
  them as additive seams in `@ever-zero/core` (`src/governance/`) + kernel resolution/floor-guard + thin
  runtime wiring over the EXISTING gate + a `0 compliance` verb. Nothing existing is removed (NFR-005).
- **The surfaces it SELECTS are REAL.** The five modes + `FiveModeGate`
  (`apps/cli/src/console/permission/modes.ts`), the fail-closed gate + `denyAllGate`
  (`packages/runtime/src/agentic/gate.ts`), and the sub-agent scope + `isToolInScope`
  (`apps/cli/src/console/agents/registry.ts`) all exist; the engine consumes them, it forks none.
- **Frameworks + SOD live elsewhere.** The engine names no framework; `047-compliance-frameworks` owns the
  registry and the one v1 framework package. Full SOD is deferred (D12) with an advisory `sod` shape
  reserved. Six open items (above) are routed to Governance before implementation.
