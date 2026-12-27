---
title: Risk tiers & governance
sidebar_position: 56
description: "Declare one risk tier in ever.yml and Ever Zero resolves a coordinated strictness posture — permission mode, policy-gate disposition, audit, and least-privilege tools — with compliance frameworks as opt-in packages."
---

# Risk tiers & governance

Ever Zero has a native **risk-tier governance engine**: a single declarative line in `ever.yml`
sets a **risk tier**, and the framework resolves it — once, at boot — into a coordinated
*strictness posture* across the controls Ever Zero already owns. The tier selects the default
**permission mode** an agent runs under, the disposition of the **policy gate** every tool
call, skill-script execution, and memory write clears before anything executes, whether
**audit** is mandated, and whether **least-privilege tool scoping** is enforced.

This is governance as **facts, not code** (Constitution Principle 1): the posture is a
reviewable, diffable block of YAML, never an `ever.config.ts`. It is **additive** — the
engine *selects and tightens* the existing policy gate and permission model rather than
forking or replacing them. And it is the floor for the trust model described in
[Agent security & trust](./agent-security-and-trust.md): untrusted-by-default output,
gate-before-execute, sandbox-with-no-secrets, and secrets-by-name all apply at every tier.

The deep contract for this engine lives at `docs/specs/039-risk-tiers/` (spec, data model,
quickstart, and the illustrative TypeScript/JSON contracts under `contracts/`).

## The four tiers

The tier is one of exactly four ordered values:

```
low  <  standard  <  high  <  critical
```

| Tier | Posture | When to use |
|---|---|---|
| `low` | **auto** — allow-by-default gate, permissive permission mode, the repo's full tool set, audit off | Fast, low-friction, low-consequence work. |
| `standard` | **ask** — confirm each consequential action; standing allow-rules may short-circuit | The sensible default (and the value when nothing is declared). |
| `high` | **ask + audit** — `standard`, plus mandatory governance audit and enforced least-privilege tool scoping | Work with real consequences or a review obligation. |
| `critical` | **deny-by-default + audit + kill-switch** — only explicitly-allowed access runs; full audit; a one-command halt | The strictest setting, for the highest-consequence environments. |

The engine is **core and always present**: you do not install a plugin to *have* a tier.
When `ever.yml` carries no `compliance:` block (or no `risk_tier`), the effective tier is
`standard` — the safe default — and behavior is identical to a site that never heard of risk
tiers (purely additive, no regression).

## One knob, a coordinated posture

A tier resolves into a typed **governance posture** the existing gate and permission model
*consume* — it is not a parallel enforcement path. The mapping is **fixed, engine-owned, and
monotonic**: raising the tier can only tighten; no axis ever loosens as the tier rises.

| Axis | `low` | `standard` | `high` | `critical` |
|---|---|---|---|---|
| permission-mode default *(proposed map)* | `accept-edits` | `prompt` | `prompt` | `read-only` |
| policy-gate disposition | `allow-by-default` | `ask` | `ask` | `deny-by-default` |
| audit mandated | off | off | **on** | **on** |
| least-privilege tool scope enforced | off | off | **on** | **on** |
| kill-switch armed | off | off | off | **on** |

The permission-mode default is selected over Ever Zero's existing five-mode permission model
(the `plan | read-only | accept-edits | prompt | bypass` axis); the exact tier→mode map is
**proposed** and tracked as an open item in `docs/specs/039-risk-tiers/`. The gate
disposition is selected over the *existing* fail-closed policy gate — there is deliberately
**no "no-gate" disposition**, so the absolute floor (below) is unrepresentable by
construction.

> A per-session permission-mode change is still possible, but it may only be **stricter**
> than the tier's default — never laxer. Per-route or per-sub-agent overrides follow the
> same rule: most-restrictive-wins (an override may tighten, never loosen). The exact
> precedence is a tracked clarification in the spec.

## Declaring a tier

The whole governance surface is declarative data — Agent-readable, reviewer-diffable, never
code.

```yaml
# ever.yml
compliance:
  risk_tier: high
```

Inspect the resolved posture from the `0` CLI (creds-free, no network):

```bash
0 compliance
# → risk_tier = high · permission mode default = prompt · gate disposition = ask
#   audit = MANDATED · tool scope = ENFORCED (least-privilege) · kill-switch = off
```

An invalid `risk_tier` (anything other than the four values) is **rejected at config
validation** with a clear error — never silently defaulted or admitted as unknown.

## The absolute floor

A tier relaxes the policy gate's *disposition*; it never relaxes its *existence*. This floor
holds for **every** tier, including `low`:

- the policy gate always runs and is never bypassable;
- the Principle-6 sandbox and no-iframe invariants always hold;
- a misconfiguration must never become an accidental allow.

So `low` makes the gate allow-by-default — it does **not** remove the gate. Every mandated
control **fails closed**: a gate that throws is a deny; an audit-write failure on a
mandated-audit tier is a governance failure (degrade or deny), never a silent drop; and a
tier that mandates audit with no resolvable sink refuses to run unaudited rather than
running blind.

## The tier is a kernel-enforced floor

The declared tier is a **minimum** the kernel enforces. Any contribution — a plugin, a
compliance-framework package, a mode override — may **tighten** the posture (add controls or
denials) but may **not loosen** any axis the tier set; a loosening contribution is rejected.
Self-improvement is bound by the same rule: an eval-gated, reversible improvement commit
(Principle 10) can never lower the governance floor. The posture is invariant under
self-improvement.

## Audit at `high` and `critical`

At audit-mandated tiers, the engine records a **governance event** for every gate decision
(both allow *and* deny), tool call, skill-script execution, memory write, and kill-switch
engagement. Each event is **attributable** — the acting agent or sub-agent, the capability,
the decision, the reason, and an ISO timestamp — and **reviewable**.

Events are written to a **swappable audit sink**. The default sink is a local structured log
(OSS, creds-free); concrete transports (an external log endpoint, a SIEM exporter, a signed
immutable store) are plugins or config, and any transport secret is referenced **by name**
through the secrets provider — never inlined in `ever.yml`.

```yaml
# ever.yml — default OSS local sink (no config), or name an opt-in sink (secret by name):
compliance:
  risk_tier: high
  audit:
    sink: "@ever-zero/audit-log"            # absent on a high/critical tier ⇒ fail closed
    # transport_secret: AUDIT_ENDPOINT_TOKEN   # NAME only — resolved via the secrets provider
```

The audit log records **decisions** and lives outside the data repo (the audit trail is not
a fact). The tier *value* itself lives in Git, so the **policy** has its own review trail:
`git log -p ever.yml` shows who changed `risk_tier` and when — reviewable and revertible.

## Least-privilege tool scoping

At `high` and `critical`, the engine **enforces** the per-sub-agent declared tool scope: an
agent receives only the tools its definition lists, and a tool outside that set is
unreachable. The tier **never grants** a tool — there is no new scope configuration; the
declared set is the existing sub-agent tool list, and the posture simply turns its
enforcement on. Scope membership is necessary but not sufficient: the gate decision is still
authoritative, so at `critical` deny-by-default compounds the scope enforcement.

## The kill-switch (`critical` only)

At `critical`, the engine arms a **kill-switch**: a declarative control (and a CLI verb)
that flips the active policy gate to **deny-everything** for the environment, so no further
capability executes — **without a code change or a redeploy**. Engaging it is itself recorded
as a governance event.

```bash
0 compliance kill --reason "incident-1234: suspected prompt injection"
# → flips the active gate to deny-everything · governance event recorded · no redeploy
0 compliance                  # shows: kill-switch ENGAGED (deny-everything)
0 compliance resume           # operator-facing clear; itself audited
```

The switch governs *future* gate clearances: once engaged, no **new** access clears
(fail-closed). The treatment of an in-flight, already-cleared capability is a tracked
clarification in the spec.

## Compliance frameworks are opt-in packages

The risk-tier engine is generic and names no regulator. A specific compliance regime — a
named regulatory rule-set — is a **separate, opt-in package** selected by token in
`ever.yml`, each registering tier-conditional controls behind the engine's governance seam.
Frameworks can only **tighten** the posture, and a framework may declare a **minimum
required tier** (selecting it under a lower active tier is a configuration error).

```yaml
# ever.yml — opt INTO a framework package (none by default):
compliance:
  risk_tier: high
  frameworks:
    - "@ever-zero/compliance-sec"   # an opt-in package; contributes controls, may require ≥ a tier
```

The engine treats `frameworks` as opaque pass-through and does not interpret it — the
framework registry, the package schema, and the minimum-tier handshake are owned by a
separate feature (`docs/specs/047-compliance-frameworks/`). The generic engine is fully
functional with **zero** frameworks selected; the first shipped framework package is the
Securities and Exchange Commission (SEC) rule-set (`@ever-zero/compliance-sec`). Full
**segregation-of-duties** role machinery (maker/checker/executor/auditor and a conflict
matrix) is *proposed* for a later feature behind the same seam — only the
`risk_tier → permission-mode / gate / tool-scope` mapping ships in the engine today.

## How it composes with the rest of Ever Zero

- It **extends the policy gate** — selecting its disposition and adding the deny-by-default
  and kill-switch postures — without forking it.
- It **selects a default** for the existing five-mode permission model (a per-session change
  may only be stricter).
- It **turns on** the existing per-sub-agent least-privilege tool scoping at the higher
  tiers; it never grants a capability.
- Resolution happens **once at boot**, alongside the other config/select/resolve lifecycle
  phases, and is **logged and observable** (which tier, which postures, from which
  `ever.yml`). It adds **no new hot-path decision** — the gate already runs on every
  primitive access; the tier only selects the disposition it runs in.

This is the same uniform discipline across the web and agent surfaces and across every
runtime, built-in or opt-in: governance is a property of the host, declared in one
reviewable line, enforced as a floor that nothing — not a plugin, not a mode override, not a
self-improvement commit — may quietly lower.
