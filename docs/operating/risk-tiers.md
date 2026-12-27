---
title: Risk tiers & governance
sidebar_position: 6
description: "One declarative knob — risk_tier — resolves once at boot into a coordinated governance posture that can only TIGHTEN the controls Zero already enforces."
---

# Risk tiers & governance

Ever Zero's governance is **one declarative knob**. You set a `risk_tier` in `ever.yml` and the framework
resolves it — **once, at boot** — into a coordinated posture over the controls Zero *already*
enforces: the fail-closed policy gate, the five-mode permission model, the per-sub-agent tool scope,
the audit trail, and the kill-switch. Raising the tier can only **tighten**; no axis ever loosens.

The engine is **core and always present**. A site that declares nothing inherits the safe default
`standard` — no plugin, no behavior change versus a site that never heard of risk tiers.

:::info Native capability — not a regulator
This is a generic governance engine. It names **no** specific compliance regime. Named compliance
frameworks are **separate opt-in packages** (owned by feature `047-compliance-frameworks`) that
register tier-conditional controls *behind* this engine's seam and can only tighten it. See
[Frameworks](#frameworks-opt-in-packages) below.
:::

## Declaring a tier

The whole governance surface is declarative data — Agent-readable, reviewer-diffable, never code.

```yaml
# ever.yml
compliance:
  risk_tier: high
```

An absent `compliance:` block (or an absent `risk_tier`) resolves to `standard`. An **unknown** value
(`medium`, a typo, a non-string) is **rejected at validation** — never silently defaulted.

```bash
0 compliance                 # show the resolved tier + posture (creds-free, no network)
```

## What each tier maps to

One tier value resolves to the whole posture. The mapping is engine-owned, fixed, and **monotonic** —
a higher tier is never laxer than a lower one on any axis.

| `risk_tier` | permission mode default | gate disposition | audit | tool scope | kill-switch |
|---|---|---|---|---|---|
| `low` | `accept-edits` | `allow-by-default` | off | not enforced | off |
| `standard` (default) | `prompt` | `ask` | off | not enforced | off |
| `high` | `prompt` | `ask` | **mandated** | **enforced** | off |
| `critical` | `read-only` | `deny-by-default` | **mandated** | **enforced** | **armed** |

- **gate disposition** is the disposition of the **existing** gate — never a second permission system.
  At `critical`, deny-by-default reuses the existing deny-all gate; a denied capability **degrades**
  (the run proceeds without it, attributably) rather than crashing or bypassing.
- **The absolute floor holds even at `low`.** `low` only relaxes the *default*; the gate still exists
  and is never bypassable. There is no "no-gate" disposition by construction.
- **tool scope** at `high`/`critical` enforces the per-sub-agent declared `tools` set — a tool outside
  the set is unreachable. The tier never *grants* a tool; it only narrows.

## Reading a governance event

At `high`/`critical`, audit is **mandated**: every gate decision (allow **and** deny), tool call,
skill-script execution, and memory write becomes an attributable `GovernanceEvent` written to a
swappable `AuditSink`. The default sink is a local structured log (OSS, creds-free); concrete
transports are config; **transport secrets are referenced by name**, never inlined.

```jsonc
// a GovernanceEvent
{
  "actor": "agent",                              // the acting principal
  "capability": { "kind": "tool", "tool": "deploy.run" },
  "decision": "deny",                            // "allow" | "deny"
  "reason": "deny-by-default: access not explicitly allowed",
  "at": "2026-06-21T00:00:00.000Z"              // ISO timestamp
}
```

A `high`/`critical` tier with **no resolvable audit sink fails closed at boot** — not at request time.
An audit-write failure on a mandated tier is a governance failure, never a silent drop.

## The kill-switch (critical only)

At `critical` the kill-switch is armed. One verb halts everything — **no code change, no redeploy**:

```bash
0 compliance kill --reason "incident-1234: suspected prompt injection"   # flip to deny-everything
0 compliance                                                            # shows: kill-switch ENGAGED
0 compliance resume                                                     # operator-facing clear (audited)
```

Engaging flips the **active** gate to deny-everything so no NEW access clears; both `engage` and
`resume` are recorded as `GovernanceEvent`s.

## The tier is a kernel-enforced floor

The declared tier is a **floor**. A loaded plugin (including a framework package) may add controls or
denials but may **not** loosen any axis the tier set — a loosening contribution is rejected at the
kernel floor-guard. A per-route / per-sub-agent override may be **stricter**, never laxer
(most-restrictive-wins). Self-improvement cannot lower the floor either: the posture is invariant
under self-improvement.

## Frameworks (opt-in packages)

The core engine stands alone and names no regulator. A specific compliance regime is a **separate
opt-in package** owned by `047-compliance-frameworks`, listed by name under `frameworks`. The engine
treats that field as **opaque pass-through** and does not interpret it; a framework registers
tier-conditional controls behind the seam, can only tighten, and may require a **minimum tier** (a
framework requiring a higher tier than declared is a configuration error). Selecting zero frameworks
is valid — the generic engine is fully functional without any.

## Reviewable & reversible

Changing the tier is an ordinary `ever.yml` diff — Git history is the audit of the **policy**; the
runtime audit log (above) is the audit of the **decisions**. Resolution happens once at boot and is
observable (`0 compliance` explains the active posture and which `ever.yml` it resolved from).

## See also

- The seam contracts: `docs/specs/039-risk-tiers/contracts/risk-tier.ts` and
  `compliance-config.schema.json` (authoritative).
- [Security & Threat Model](./security.md) — the never-trust invariants this engine tightens.
- The `@ever-zero/core` governance API: the `@ever-zero/core/governance` subpath.
