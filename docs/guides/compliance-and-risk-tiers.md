---
title: "Compliance & risk tiers"
sidebar_position: 56
description: "A task guide: set a risk_tier in ever.yml, see how it gates permissions and tool access, and add an opt-in compliance-framework package."
---

# Compliance & risk tiers

This guide is the practical, step-by-step version of governance in Ever Zero: how to **declare a
risk tier** in `ever.yml`, what it does to **permissions and the policy gate**, and how to
**add a compliance-framework package** when a specific regulatory regime applies. For the
conceptual model behind it (the engine, the floor, monotonicity), see the
*Risk tiers & governance* concept page; the full contract lives at the spec directory
`docs/specs/039-risk-tiers/`.

Two things are true everywhere in Ever Zero and frame everything below:

- **Governance is facts, not code** (Principle 1). The whole posture is a reviewable,
  diffable block of YAML in `ever.yml` — never an `ever.config.ts`.
- **It is additive** (Principle 6, Principle 9). The risk-tier engine *selects and tightens*
  the controls Ever Zero already owns — the fail-closed **policy gate**, the **five-mode
  permission model**, and per-sub-agent **tool scoping** — it does not fork or replace them.

The engine is **core and always present**: you do not install a plugin to *have* a tier.

## Step 1 — Set a risk tier in `ever.yml`

Add a `compliance:` block. Its central field is `risk_tier`, one of exactly four ordered
values:

```
low  <  standard  <  high  <  critical
```

```yaml
# ever.yml
compliance:
  risk_tier: high
```

When `ever.yml` carries no `compliance:` block (or no `risk_tier`), the effective tier is
**`standard`** — the safe default — and behavior is identical to a site that never declared a
tier (purely additive, no regression). An invalid `risk_tier` (anything other than the four
values) is **rejected at config validation** with a clear error; it is never silently
defaulted or admitted as unknown.

The tier value lives in Git, so the **policy itself has a review trail**: `git log -p ever.yml`
shows who changed `risk_tier` and when — reviewable and revertible (Principle 10).

### What each tier means

| Tier | Posture | When to use |
|---|---|---|
| `low` | **auto** — allow-by-default gate, permissive permission mode, the repo's full tool set, audit off | Fast, low-friction, low-consequence work. |
| `standard` | **ask** — confirm each consequential action; standing allow-rules may short-circuit | The sensible default (and the value when nothing is declared). |
| `high` | **ask + audit** — `standard`, plus mandatory governance audit and enforced least-privilege tool scoping | Work with real consequences or a review obligation. |
| `critical` | **deny-by-default + audit + kill-switch** — only explicitly-allowed access runs; full audit; a one-command halt | The strictest setting, for the highest-consequence environments. |

## Step 2 — See the resolved posture

The tier resolves **once at boot** into a coordinated *strictness posture*. Inspect it from
the `0` CLI (creds-free, no network):

```bash
0 compliance
# → risk_tier = high · permission mode default = prompt · gate disposition = ask
#   audit = MANDATED · tool scope = ENFORCED (least-privilege) · kill-switch = off
```

The mapping is **fixed, engine-owned, and monotonic** — raising the tier can only tighten; no
axis ever loosens as the tier rises:

| Axis | `low` | `standard` | `high` | `critical` |
|---|---|---|---|---|
| permission-mode default *(proposed map)* | `accept-edits` | `prompt` | `prompt` | `read-only` |
| policy-gate disposition | `allow-by-default` | `ask` | `ask` | `deny-by-default` |
| audit mandated | off | off | **on** | **on** |
| least-privilege tool scope enforced | off | off | **on** | **on** |
| kill-switch armed | off | off | off | **on** |

> The exact tier→permission-mode map above is marked **proposed**: it is tracked as an open
> clarification in `docs/specs/039-risk-tiers/`. The disposition and audit/scope/kill-switch
> axes are fixed.

## Step 3 — How the tier gates permissions

The tier does not introduce a new enforcement path. It **selects the disposition** of the
controls Ever Zero already runs on every primitive access:

**The policy gate.** Every tool call, skill-script execution, and memory write clears the
fail-closed policy gate before anything executes (Principle 6). The tier selects the gate's
disposition:

- `low` → **allow-by-default** (unlisted access clears, subject to the floor below);
- `standard` / `high` → **ask** (confirm each consequential access; a standing allow-rule may
  short-circuit);
- `critical` → **deny-by-default** (only explicitly-allowed access runs; an unlisted access
  **degrades** — the render proceeds without that capability, attributably — rather than
  crashing or bypassing the gate).

**The five-mode permission model.** The tier selects a **default** over Ever Zero's existing
permission modes (the `plan | read-only | accept-edits | prompt | bypass` axis). A per-session
mode change is still possible, but it may only be **stricter** than the tier's default — never
laxer. Per-route or per-sub-agent overrides follow the same rule: **most-restrictive-wins** (an
override may tighten, never loosen). The exact precedence is a tracked clarification in the
spec.

**Least-privilege tool scoping.** At `high` and `critical`, the engine **turns on** the
existing per-sub-agent tool scope: an agent receives only the tools its definition lists, and a
tool outside that set is unreachable. The tier **never grants** a tool — there is no new scope
configuration; it simply enforces the declared set. Scope membership is necessary but not
sufficient: the gate decision is still authoritative, so at `critical` deny-by-default compounds
the scope enforcement.

### The absolute floor (every tier, including `low`)

A tier relaxes the gate's *disposition*; it never relaxes its *existence*:

- the policy gate always runs and is never bypassable;
- the sandbox and no-iframe invariants (Principle 6) always hold;
- a misconfiguration must never become an accidental allow.

So `low` makes the gate allow-by-default — it does **not** remove the gate. Every mandated
control **fails closed**: a gate that throws is a deny; an audit-write failure on a
mandated-audit tier is a governance failure (degrade or deny), never a silent drop.

## Step 4 — Audit at `high` and `critical`

At audit-mandated tiers, the engine records an attributable **governance event** for every gate
decision (both allow *and* deny), tool call, skill-script execution, memory write, and
kill-switch engagement. Each event carries the acting agent or sub-agent, the capability, the
decision, the reason, and an ISO timestamp — and is reviewable.

Events go to a **swappable audit sink**. The default sink is a local structured log (OSS,
creds-free); concrete transports (an external log endpoint, a SIEM exporter, a signed immutable
store) are plugins or config, and any transport secret is referenced **by name** through the
secrets provider — never inlined in `ever.yml` (Principle 9).

```yaml
# ever.yml — default OSS local sink (no config), or name an opt-in sink (secret by name):
compliance:
  risk_tier: high
  audit:
    sink: "@ever-zero/audit-log"            # absent on a high/critical tier ⇒ fail closed
    # transport_secret: AUDIT_ENDPOINT_TOKEN   # NAME only — resolved via the secrets provider
```

The audit log records **decisions** and lives **outside the data repo** — the audit trail is
not a fact.

## Step 5 — The kill-switch (`critical` only)

At `critical`, the engine arms a **kill-switch**: a declarative control (and a CLI verb) that
flips the active policy gate to **deny-everything** for the environment, so no further
capability executes — **without a code change or a redeploy**. Engaging it is itself recorded as
a governance event.

```bash
0 compliance kill --reason "incident-1234: suspected prompt injection"
# → flips the active gate to deny-everything · governance event recorded · no redeploy
0 compliance                  # shows: kill-switch ENGAGED (deny-everything)
0 compliance resume           # operator-facing clear; itself audited
```

The switch governs *future* gate clearances: once engaged, no **new** access clears
(fail-closed). The treatment of an in-flight, already-cleared capability is a tracked
clarification in the spec.

## Step 6 — Add a compliance-framework package

The risk-tier engine is **generic and names no regulator**. A specific compliance regime — a
named regulatory rule-set — is a **separate, opt-in package** selected by token in `ever.yml`,
each registering tier-conditional controls behind the engine's governance seam (the
`GovernanceProvider` contract in `docs/specs/039-risk-tiers/contracts/`). The generic engine is
fully functional with **zero** frameworks selected.

Opt into a framework under the `frameworks` key:

```yaml
# ever.yml — opt INTO a framework package (none by default):
compliance:
  risk_tier: high
  frameworks:
    - "@ever-zero/compliance-sec"   # an opt-in package; contributes controls, may require ≥ a tier
```

What a framework package can — and cannot — do:

- A framework may only **tighten** the posture (add controls or additional denials). It can
  **never loosen** an axis the tier set — the tier is a kernel-enforced **floor**.
- A framework may declare a **minimum required tier**. Selecting it under a lower active tier is
  a **configuration error** (the package assumes a floor you have not set), surfaced rather than
  silently enabled.
- The engine treats `frameworks` as **opaque pass-through** and does not interpret it. The
  framework registry, the package schema, and the minimum-tier handshake are owned by a separate
  feature — see the spec directory `docs/specs/047-compliance-sec/`.
- Removing a framework returns cleanly to the bare tier posture (its extra controls lift; the
  tier's own floor remains). Frameworks are additive and reversible (Principle 10).

### The first framework package: SEC (example)

The first — and, for v1, the only — shipped framework package is the U.S. Securities and
Exchange Commission rule-set, `@ever-zero/compliance-sec` (the README lives at
`packages/plugins/compliance-sec/`). It is an example of the pattern, **not** a built-in: it is
opt-in like any other framework, contributes SEC-specific tier-conditional controls behind the
engine's governance seam, and uses only the framework mechanism. The mechanism is **extensible**
— any additional regime can be shipped the same way, as its own package, with no change to the
engine.

> Full **segregation-of-duties** machinery (maker/checker/executor/auditor roles and a conflict
> matrix) is **proposed** for a later feature behind the same seam. Today the engine ships the
> `risk_tier → permission-mode / gate / tool-scope` mapping, the audit record, and the
> kill-switch.

## How it composes with the rest of Ever Zero

- It **extends the policy gate** — selecting its disposition and adding the deny-by-default and
  kill-switch postures — without forking it.
- It **selects a default** for the existing five-mode permission model (a per-session change may
  only be stricter).
- It **turns on** the existing per-sub-agent least-privilege tool scoping at the higher tiers;
  it never grants a capability.
- Resolution happens **once at boot**, alongside the other config/select/resolve lifecycle
  phases, and is **logged and observable** (which tier, which postures, from which `ever.yml`).
  It adds **no new hot-path decision** — the gate already runs on every primitive access; the
  tier only selects the disposition it runs in.

The same governance discipline applies uniformly across Ever Zero's web and agent surfaces and across
every runtime, built-in or opt-in: declared in one reviewable line, enforced as a floor that
nothing — not a plugin, not a mode override, not a self-improvement commit — may quietly lower.
