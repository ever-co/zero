# Quickstart — Risk tiers & governance engine

**Feature**: `039-risk-tiers` · **Plan**: ./plan.md

How a developer/operator sets a governance posture for an Ever Zero site or agent and verifies it, once the
engine is built (the `compliance:` block on the on-ramp contract, the `GovernanceProvider.resolve`
mapping in `@ever-zero/core`, the boot-time resolution + floor-guard in `@ever-zero/kernel`, the disposition
selection + audit emission + tool-scope tightening in `@ever-zero/runtime`, and the `0 compliance` verb in
`apps/cli`). Everything here maps to an acceptance scenario in `./spec.md`, the canonical contracts
(`./contracts/risk-tier.ts`, `./contracts/compliance-config.schema.json`), and the design /
Constitution anchor (Constitution P6, P9, P10, P1). The goal is to
prove the tier is **one declarative knob that can only TIGHTEN** the controls Ever Zero already enforces — and
that nothing requires credentials, code, or a network to exercise.

> **Creds-free.** No model key, no network, no secrets. `resolve` is a pure function over a fixed table;
> the audit sink defaults to a local/in-memory structured log; the kill-switch flips an in-process gate.
> The whole walkthrough runs offline.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS).
- An Ever Zero site (a data repo with `ever.yml` + `.ever/`).
- `@ever-zero/core` resolvable (the `GovernanceProvider` + governance contracts) and the `0` CLI on PATH.
- No framework package is required — the generic risk-tier engine is **core and always present** (§1);
  compliance frameworks are opt-in and owned by `047-compliance-frameworks` (§9).

> **Illustrative snippets.** The pseudo-helpers (`resolve`, `bootGovernance`, `auditEvents`,
> `effectiveTools`) stand in for the engine + runtime wiring; the contract shapes are in
> `./contracts/risk-tier.ts` and the validated `ever.yml` payload in
> `./contracts/compliance-config.schema.json`. The surfaces the engine SELECTS — the five-mode model
> (`plan | read-only | accept-edits | prompt | bypass`, the `FiveModeGate`), the fail-closed gate
> (`clearGate` / `denyAllGate`), and the sub-agent scope (`isToolInScope`) — are REAL Ever Zero surfaces.

---

## 1. The baseline: no governance block → core engine active, safe default `standard` (FR-002/003, acceptance #1)

A site that sets nothing inherits the safe default. The engine is active with **no plugin installed**.
There is no behavior change versus a site that never heard of risk tiers (additive — no regression).

```yaml
# ever.yml — no compliance: block at all
site:
  name: acme-docs
```

```ts
const posture = resolve("standard", ctx);   // DEFAULT_RISK_TIER === "standard" when risk_tier is absent
expect(posture.tier).toBe("standard");
expect(posture.permissionModeDefault).toBe("prompt");   // a DEFAULT over the REAL five-mode model
expect(posture.gateDisposition).toBe("ask");            // the EXISTING gate's disposition (not a new gate)
expect(posture.auditMandated).toBe(false);
```

---

## 2. Declare a tier in `ever.yml` (FR-001)

The whole governance surface is declarative data — Agent-readable, reviewer-diffable, never code (P1).

```yaml
# ever.yml
compliance:
  risk_tier: high
```

```bash
0 compliance                 # shows the resolved tier + posture (creds-free, no network)
# → risk_tier = high  ·  permission mode default = prompt  ·  gate disposition = ask
#   audit = MANDATED  ·  tool scope = ENFORCED (least-privilege)  ·  kill-switch = off
```

```ts
const posture = resolve("high", ctx);
expect(posture.gateDisposition).toBe("ask");
expect(posture.auditMandated).toBe(true);        // high mandates audit (FR-007/010)
expect(posture.toolScopeEnforced).toBe(true);    // high enforces least-privilege scoping (FR-007/011)
expect(posture.killSwitchEnabled).toBe(false);   // kill-switch is critical-only (FR-008/012)
```

---

## 3. See the fixed, monotonic per-tier mapping (FR-004/005/006/007/008/009, acceptance #2/#8)

One tier value resolves to the whole posture. The mapping is engine-owned, fixed, and **monotonic** —
raising the tier can only tighten; no axis ever loosens.

| `risk_tier` | permission mode default | gate disposition | audit | tool scope | kill-switch |
|---|---|---|---|---|---|
| `low` | `accept-edits` | `allow-by-default` | off | not enforced | off |
| `standard` (default) | `prompt` | `ask` | off | not enforced | off |
| `high` | `prompt` | `ask` | **mandated** | **enforced** | off |
| `critical` | `read-only` | `deny-by-default` | **mandated** | **enforced** | **armed** |

```ts
expect(TIER_POSTURE.low.gateDisposition).toBe("allow-by-default");
expect(TIER_POSTURE.critical.gateDisposition).toBe("deny-by-default");
// monotonicity holds on every axis — a higher tier is never laxer than a lower one (FR-009):
assertTierMonotone(TIER_POSTURE);   // throws if any axis regresses as the tier rises
expect(compareRiskTier("critical", "standard")).toBeGreaterThan(0); // critical is stricter
```

---

## 4. The tier is a kernel-enforced FLOOR — contributions may only tighten (FR-014, NFR-001, acceptance #10/#11)

A loaded plugin (including a `047` framework package) may add controls / denials but may **not** loosen
any axis the tier set; a loosening contribution is rejected at the kernel floor-guard. Self-improvement
cannot lower the floor either.

```ts
// a contribution that would loosen an axis the tier set is rejected at register/resolve:
expect(() => floorGuard(resolve("high", ctx), looseningContribution))
  .toThrow(/may only tighten/);

// a self-improvement commit cannot lower the floor (the posture is invariant under self-improvement):
expect(governanceFloorAfterSelfImprovement("critical")).toBe("critical");
```

> Per-route / per-sub-agent overrides are **most-restrictive-wins** — an override may be stricter, never
> laxer (spec Edge case; `[NEEDS CLARIFICATION]` on exact precedence). `compareRiskTier` decides the
> winner.

---

## 5. The tier feeds the SAME gate + permission model Ever Zero already uses (FR-013/019, acceptance #4, #6)

The engine produces a posture the EXISTING gate and five-mode model consume — it does not add a second
permission system. A tier narrows what the system may DO; it never widens what it may BYPASS. At
`critical`, deny-by-default reuses the existing `denyAllGate`; a denied capability **degrades** (the run
proceeds without it, attributably) rather than crashing or bypassing.

```ts
const gov = await bootGovernance(resolve("critical", ctx));  // wires posture into the EXISTING clearGate/denyAllGate

// critical = deny-by-default: a non-allowed capability is denied and the run degrades attributably.
const d = await gov.clear({ kind: "tool", tool: "deploy.run" });
expect(d.allow).toBe(false);
expect(d.reason).toBeTruthy();           // attributable — never a silent crash, never a bypass (FR-013)

// The absolute floor holds even at `low`: the gate still EXISTS and is never bypassable (NFR-001).
expect(TIER_POSTURE.low.gateDisposition).toBe("allow-by-default"); // relaxes the DEFAULT, not the gate's existence
// GateDisposition has NO "no-gate" member — the floor is unrepresentable by construction.
```

---

## 6. Least-privilege tool scoping enforces, never grants (FR-011, NFR-003, acceptance #5)

At `high`/`critical` the engine ENFORCES the per-sub-agent declared scope (`isToolInScope`) — a tool
outside the declared set is unreachable. The tier never adds a tool (there is no new scope config; the
declared set is the EXISTING sub-agent `tools: string[]`).

```ts
const declared = ["docs.read", "docs.write"];          // the sub-agent's declared scope

// high: enforcement ON — a tool outside the declared set is unreachable.
const high = resolve("high", ctx);
expect(high.toolScopeEnforced).toBe(true);
expect(effectiveTools(declared, high)).toEqual(declared);      // exactly the declared set, nothing more
expect(isToolInScope("deploy.run", declared)).toBe(false);     // outside scope ⇒ unreachable (FR-011)

// low: not enforced — the declared set passes through; the tier added nothing either way (never grants).
expect(resolve("low", ctx).toolScopeEnforced).toBe(false);
```

---

## 7. Audit is MANDATED at `high`/`critical`, through a swappable sink (FR-010/020, acceptance #4, #9)

At audit-mandated tiers every gate decision (allow AND deny), tool call, skill-script exec, and memory
write becomes a `GovernanceEvent` written to a swappable `AuditSink`. The default sink is a local
structured log (OSS, creds-free); concrete transports are plugins/config; transport secrets are by name.

```yaml
# ever.yml — default OSS local sink (no config); or name an opt-in sink (secret by name):
compliance:
  risk_tier: high
  audit:
    sink: "@ever-zero/audit-log"        # a provider-style selector; absent on high/critical ⇒ fail closed
    # transport_secret: AUDIT_ENDPOINT_TOKEN   # NAME only — resolved via the secrets provider (P9)
```

```ts
const posture = resolve("high", { auditSink });
// a denied tool call AND an allowed one are both recorded attributably — never a silent drop (FR-010).
await runUnderGovernance(posture, [allowedCall, deniedCall]);
const events = auditEvents();
expect(events.map(e => e.decision)).toEqual(expect.arrayContaining(["allow", "deny"]));
expect(events.every(e => e.actor && e.reason && e.at)).toBe(true); // attributable: actor, capability, decision, reason, at

// a MANDATED-audit tier with no resolvable sink fails CLOSED at boot — not at request time (Acceptance #9).
await expect(bootGovernance(resolve("critical", { auditSink: undefined })))
  .rejects.toThrow(/mandated audit sink/);
```

---

## 8. The kill-switch (critical only): one verb halts everything, no redeploy (FR-012, acceptance #7)

```bash
0 compliance kill --reason "incident-1234: suspected prompt injection"   # flips the active gate to deny-everything
# → governance event recorded: capability { kind: "kill-switch", action: "engage" }  ·  no code change, no redeploy
0 compliance                                                            # shows: kill-switch ENGAGED (deny-everything)
0 compliance resume                                                     # operator-facing clear; itself audited
```

```ts
const gov = await bootGovernance(resolve("critical", { auditSink: immutableSink }));
expect(gov.killSwitch.isEngaged()).toBe(false);

await gov.killSwitch.engage("incident-1234");
expect(gov.killSwitch.isEngaged()).toBe(true);
expect((await gov.clear({ kind: "tool", tool: "any" })).allow).toBe(false); // no NEW access clears (fail-closed)

await gov.killSwitch.resume();
expect(auditEvents().map(e => e.capability.kind)).toEqual(
  expect.arrayContaining(["kill-switch"]),  // both engage and resume recorded
);
```

---

## 9. Frameworks are separate opt-in packages — the engine names none (FR-017/018, acceptance #10, #14)

The core engine stands alone. A specific compliance regime is a SEPARATE package (owned by `047`) listed
by name in `frameworks`; the engine treats that field as opaque pass-through and does not interpret it.
A framework registers tier-conditional controls behind the governance seam and can only TIGHTEN (and may
require a minimum tier). v1 ships exactly one such package; selecting zero frameworks is valid.

```yaml
# ever.yml — opt INTO a framework package (none by default); 047 owns the `frameworks` schema
compliance:
  risk_tier: high
  frameworks:
    - "@ever-zero/compliance-sec"   # an opt-in package (owned by 047); contributes controls, may require ≥ a tier
```

```ts
// with no frameworks, the engine is fully functional (core + always present):
expect(resolve("high", ctx).auditMandated).toBe(true);

// a framework that requires a higher tier than declared is a configuration error (FR-018):
await expect(bootWithFrameworks({ risk_tier: "low", frameworks: ["@ever-zero/compliance-sec"] }))
  .rejects.toThrow(/requires at least/);   // [NEEDS CLARIFICATION: raise-vs-require — coordinated with 047]
```

---

## 10. The governance posture itself is reviewable + reversible in Git (P10, FR-015, acceptance #12)

Changing the tier is an ordinary `ever.yml` diff — Git history is the audit of the POLICY; the runtime
audit log (§7) is the audit of the DECISIONS. Resolution happens once at boot and is observable.

```bash
0 compliance                 # explains the active posture + which ever.yml it resolved from (creds-free)
git log -p ever.yml          # the policy history: who changed risk_tier, when — reviewable + revertible
```

```ts
// resolution is boot-time + observable (the tier, the selected postures, the source) — FR-015:
const { tier, posture, source } = bootResolveGovernance(cfg);
expect(source).toMatch(/ever\.yml$/);
// an invalid risk_tier is rejected at validation, never silently defaulted (FR-016):
expect(isRiskTier("medium")).toBe(false);   // not one of the four → validation error
```

---

## Done — what you have proven

- The engine is **core and always present** — no plugin needed to have a tier; absent ⇒ safe default
  `standard`, no regression (§1, FR-002/003).
- One tier value resolves to the whole **`GovernancePosture`** — permission-mode default (over the REAL
  five-mode model), gate disposition (the EXISTING gate), audit, tool-scope, kill-switch — via a fixed,
  **monotonic** `TIER_POSTURE` table guarded by `assertTierMonotone` (§2, §3, FR-004/009).
- The tier is a **kernel-enforced floor** — a loosening contribution/override is rejected; a framework
  may only tighten / require a minimum; self-improvement cannot lower it (§4, §9, FR-014/017/018).
- The tier feeds the **same** fail-closed gate and five-mode permission model Ever Zero already enforces — it
  SELECTS-and-TIGHTENS, never forks; `critical` deny-by-default reuses `denyAllGate` and a denial
  **degrades** attributably; the absolute floor holds even at `low` (no "no-gate" disposition exists)
  (§5, FR-013/019, NFR-001).
- Least-privilege scoping **enforces the declared set, never grants** (§6, FR-011, NFR-003).
- Audit is **mandated + attributable** at `high`/`critical` through a **swappable, secrets-by-name** sink
  (OSS default); a missing mandated sink **fails closed** at boot (§7, FR-010/020, NFR-002).
- The `critical` **kill-switch** flips the active gate to deny-everything via `0 compliance kill` with
  **no redeploy**, is fail-closed, and audits both engage and resume (§8, FR-012).
- Compliance **frameworks are separate opt-in packages** (owned by `047`) the engine never names; the
  generic engine is fully functional with zero frameworks (§9, FR-017).
- Tier resolution is **boot-time + observable**, the posture is **reviewable + reversible** in Git
  (distinct from the runtime decision audit), and an invalid tier is **rejected** (§10, FR-015/016, P10).

These collectively satisfy the spec's Review & Acceptance Checklist for `039-risk-tiers`.
