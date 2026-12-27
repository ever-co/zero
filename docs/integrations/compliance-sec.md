---
title: "Compliance: SEC"
sidebar_position: 6
description: "Opt into the U.S. SEC framework (Reg BI, Reg S-P, Rule 17a-4) via @ever-zero/compliance-sec, which registers supervision, 17a-4 recordkeeping, and disclosure controls behind the native risk-tier engine — tighten-only, never a default."
---

# Compliance: SEC

Ever Zero's **risk-tier governance engine is native** and always present: a deployment declares a
`risk_tier`, and the engine selects a permission-mode / policy-gate posture from it
(`docs/specs/039-risk-tiers/`). A **compliance framework** is a separate, **opt-in package**
that registers framework-specific, tier-conditional controls *behind* that engine — it mints no
new enforcement primitive of its own.

This page documents **`@ever-zero/compliance-sec`**, the integration that maps the **U.S. Securities
and Exchange Commission (SEC)** regulatory framework onto that engine. It is the **first and,
for v1, the only** compliance-framework package; the registry is extensible, so other regulators
are future packages selected the same way. The full contract lives in
`docs/specs/047-compliance-sec/` and the package `README` at
`packages/plugins/compliance-sec/README.md` — cite those for the exact shapes, honest-seams
list, and boundaries.

> **This is an integration page.** The SEC is a **regulator**, so it is
> named directly. Zero **integrates** the SEC framework as an external regulatory standard: the
> package encodes the SEC's **published rule text** as declarative control data. It never claims
> to *be* SEC-compliant on your behalf and is **not a substitute for legal counsel** — it
> provides the mechanical controls a supervised, recordkeeping-obligated deployment needs and
> reports honestly where a control remains your responsibility (047 FR-012).

> **Status: implemented.** The risk-tier governance engine the SEC controls plug into
> (`GovernanceProvider`, live in `packages/core/src/governance/provider.ts`, resolved by
> `packages/kernel/src/lifecycle/governance-resolve.ts`; spec `039-risk-tiers` is **Implemented**) and
> this SEC package (`packages/plugins/compliance-sec`; spec `047-compliance-sec` is **Implemented**)
> are both in this repository. The package remains an opt-in, additive contribution on the kernel — the native path is
> unaffected. Everything below traces to spec `047` / `039`, a named SEC rule (Reg BI / Reg S-P /
> Rule 17a-4), or a Constitution principle.

## What it integrates

`@ever-zero/compliance-sec` maps three U.S. SEC rules — published standards Zero encodes as
declarative control data — onto the native risk-tier engine. It vendors no regulator SDK and
forks no engine; it uses only the rules' public text.

| Rule | What it is | SEC control family it anchors |
|---|---|---|
| **Regulation Best Interest (Reg BI)** | The broker-dealer best-interest standard, incl. the supervisory and disclosure obligations (Exchange Act §15(b)(4)(E) supervisory duty) | **Supervision** + **Disclosures** |
| **Regulation S-P (Reg S-P)** | The privacy / safeguards rule for customer personal information | **Disclosures** (privacy-notice / safeguards posture) |
| **Rule 17a-4** | The Securities Exchange Act recordkeeping rule — write-once, non-rewriteable (WORM) books-and-records | **Recordkeeping & immutable audit** |

The package names **no** regulator other than the SEC. FINRA, the Federal Reserve, the CFPB, the
OCC, the FDIC, BSA/AML, and any non-U.S. regime (EU AI Act, ISO 42001, UK FCA, MAS, GDPR, …) are
explicitly **not** shipped — the mechanism is extensible so they can be added as future packages
(047 FR-011).

## How it composes: controls behind the risk-tier engine

The package ships **no new gate, audit, or kill-switch**. It registers SEC-specific,
**tier-conditional controls** behind the engine's existing **`GovernanceProvider`** seam, where
they compose with — and may only **tighten** — the posture your declared `risk_tier` already
selects (the floor the kernel enforces, `039` FR-014). It is the integration-plugin precedent
applied to compliance: the controls for the SEC framework, behind the governance seam,
**selected by token in `ever.yml` and resolved once at boot by `@ever-zero/kernel`; swap it, never
fork the core** (Principle 8).

```
DIAGRAM: ever.yml risk_tier|+ frameworks => 039 governance engine|GovernanceProvider => @ever-zero/compliance-sec|SEC controls => policy gate + AuditSink|tighten-only
```

Three properties make the composition safe:

- **Tighten-only (the hard rule).** Every SEC control is a **tightening** the kernel
  **floor-guard** accepts — a higher minimum tier, a stricter audit profile, an added disclosure
  check. A hypothetical contribution that would **loosen** any axis the tier set is **rejected**,
  and a self-improvement commit can never lower the SEC floor. The SEC posture is **invariant
  under self-improvement** (047 FR-008; Principle 10).
- **No second gate.** The SEC supervisory control rides the engine's existing gate decision; it
  never introduces a parallel gate. The engine's disposition stays authoritative — the SEC
  control may add a denial/confirmation the bare tier did not, never remove one (047 Edge case).
- **No SEC type in the core.** SEC rule data and SEC control shapes live **only** inside
  `packages/plugins/compliance-sec`. Neither `@ever-zero/core` nor the `039` engine depends on this
  package; they see only the generic `GovernanceProvider` contribution shape (047 NFR-006).

## The three SEC control families

Each family binds to a control the engine already owns and contributes only added strictness.

### Supervision (Reg BI)

A SEC-regulated agent acting in a retail context must run **supervised**. The framework declares
a **minimum required `risk_tier`** (the supervisory floor — *proposed* `high`) so the supervised
posture cannot be configured away: the permission-mode default is held at **confirm-each-action
(or stricter)** and consequential capabilities clear the policy gate with attribution. When the
active tier is **below** this minimum, the engine surfaces a **configuration error** via the
`039` minimum-tier handshake (FR-018) — rather than enabling SEC under an insufficient tier. The
control may only **raise** the floor (047 FR-004).

> **Why a `high` floor?** It couples Supervision to Recordkeeping: `high` / `critical` are
> exactly the tiers the `039` engine mandates audit at, so a 17a-4 deployment is **never**
> running un-audited. A SEC deployment can never sit at `low` / `standard`, where no governance
> events are emitted (047 Acceptance #5b).

### Recordkeeping & immutable audit (Rule 17a-4)

At audit-mandated tiers, the framework **upgrades** the engine's audit to the **Rule 17a-4
form**. It contributes an **audit *profile*** over the engine's swappable `AuditSink` — it
constrains the form of every record; it does **not** replace the sink or add a record type.
Every governance event the engine records — **gate decision (allow AND deny)**, tool call,
skill-script execution, memory write, kill-switch engagement — must satisfy:

| 17a-4 requirement | Meaning in the audit profile |
|---|---|
| **Write-once** | No in-place update of a written record |
| **Tamper-evident** | e.g. hash-chained / sequence-numbered; a mutated record breaks the chain |
| **Retention-tagged** | Tagged for the rule's retention period (a too-short window is non-conforming) |
| **Reproducible** | The record is reproducible on demand |

A sink that cannot guarantee the form — or whose retention window is too short — is
**non-conforming and fails closed** on an obligated deployment; an audit-write failure is a
governance failure, never a silent drop (047 FR-005 / FR-006; NFR-002). The conforming sink is a
**swappable transport** (a WORM/archive plugin or config, named-secret) — this package defines
the **profile**, not the transport.

### Disclosures (Reg BI + Reg S-P)

At boot, the framework runs a **disclosure presence validation**: it confirms the required SEC
disclosures are **declared** — the relationship / Form-CRS-class disclosure and the conflicts
disclosure (Reg BI), and the privacy-notice / safeguards posture (Reg S-P) — and surfaces a
typed, attributable **present / missing** finding per disclosure. It checks **presence**, never
the *content or truth* of a disclosure; a missing required disclosure is reported and the
deployment is **never** reported disclosure-complete when one is absent (047 FR-007; Acceptance
#8). The validation runs **once at boot**, never on the hot path (047 NFR-007).

## Select it in `ever.yml`

The SEC framework is **opt-in** and matched against the package's name tokens
(`@ever-zero/compliance-X` / `ever-compliance-X` / `X`) like every other plugin. Omit
`compliance.frameworks` and the deployment runs on the **bare `039` risk-tier engine** (the
default) with **zero** SEC controls active and no SEC dependency loaded (047 FR-002 / NFR-001).

```yaml
# ever.yml — the risk-tier ENGINE (039) is core + always present.
# This package adds SEC controls BEHIND its seam; it is OPT-IN and never a default.
compliance:
  risk_tier: high                  # the engine tier (039); SEC requires AT LEAST its supervisory minimum
  frameworks:
    - "@ever-zero/compliance-sec"       # opt in — the 039 engine treats this token as opaque

# SEC options live in their OWN top-level block (separate from the 039 compliance: block, so NO
# SEC type crosses the core/engine seam — NFR-006). The token with no options uses the defaults.
compliance_sec:
  # minTier: critical              # raise the supervisory floor UPWARD only (never below the default)
  audit:                           # the Rule 17a-4 profile over the engine AuditSink
    # sink: "@acme/audit-worm"     # an opt-in 17a-4-conforming external sink (default: in-memory conforming)
    retention: { years: 6 }        # within the rule's floor (exact period(s) deferred)
    transportSecret: SEC_WORM_ARCHIVE   # NAME of a secret for the archive/WORM transport
  disclosures:                     # the required disclosures the boot validation checks are DECLARED
    present: [relationship, conflicts, privacy-notice]   # Reg BI relationship/Form-CRS + conflicts; Reg S-P privacy

secrets:                           # NAMES only — resolved via the secrets provider (Principle 9)
  SEC_WORM_ARCHIVE: SEC_WORM_ARCHIVE_TOKEN
```

Secrets are **names**, never values: a `transportSecret` that looks like an inlined secret fails
loud, and a blank/whitespace value is treated as **absent** (047 FR-010). The kernel receives
this as one more declarative selection entry — it never opens `ever.yml` itself, and the `039`
engine treats the `compliance-sec` token as opaque (`039` FR-017).

## Inspect the posture

The resolved governance posture is surfaced through the `0 compliance` verb
(`docs/specs/042-cli-agent-verbs/`) — creds-free, no network. Today the verb reports the **native,
generic** posture the risk-tier engine decided at boot — the tier, its posture, the kill-switch state,
and where it came from — using deliberately product-neutral phrasing (no regulator names; CON-001):

```bash
0 compliance
# → { tier: "high", posture: { ... }, killSwitchEngaged: false, source: "boot" }
0 compliance show --json   # the same, machine-readable
```

:::note SEC-specific posture surfacing is a follow-up
The richer SEC-framed read shown in earlier drafts (framework id, supervisory-floor met/unmet, the
Rule 17a-4 audit profile, per-disclosure present/missing, and the responsibility boundary) is **not yet
emitted** by `0 compliance` — `apps/cli/src/compliance-ops.ts` currently returns only the native
`{tier, posture, killSwitchEngaged, source}`. Surfacing the resolved SEC framework posture through the
verb when `@ever-zero/compliance-sec` is selected is a tracked follow-up on spec 047. Until then, the
SEC-specific findings live in the package's own posture report / eval harness, not in the CLI verb.
:::

Because selecting or removing the framework is an ordinary `ever.yml` diff, **Git history is the
audit of the posture**, while the 17a-4 record is the audit of the **decisions**, kept write-once
outside the data repo (047 Acceptance #13; Principle 10).

```bash
git log -p ever.yml   # who selected/removed compliance-sec, when — reviewable + revertible
```

## Lifecycle: opt in, error below the floor, remove cleanly

| Situation | Behavior |
|---|---|
| **Not selected** | Bare `039` posture; zero SEC controls; no SEC dependency loaded; byte-identical to today (FR-002/NFR-001) |
| **Selected at/above the SEC minimum** | Supervised posture holds; at audit-mandated tiers the 17a-4 profile applies; disclosure validation runs (FR-004/FR-005/FR-007) |
| **Selected below the SEC minimum** | The engine surfaces a **configuration error** (the `039` FR-018 handshake) — SEC is not enabled under an insufficient tier (FR-004) |
| **A loosening contribution** | **Rejected** by the kernel floor-guard — SEC may only tighten (FR-008) |
| **A non-conforming / absent 17a-4 sink** | **Fails closed** — never a silent downgrade (FR-006; NFR-002) |
| **Removed from `ever.yml`** | Returns cleanly to the bare `039` tier posture; the minimum-tier raise, the audit profile, and the disclosure validation all lift; the tier's own floor remains; the append-only 17a-4 record already written is **not** rewritten (FR-009) |

> **A few decisions are open.** The spec carries `[NEEDS CLARIFICATION]` items coordinated with
> `039`: whether SEC may **raise** the effective tier automatically vs. only **require** it and
> error; refuse-to-boot vs. degrade-to-deny when a 17a-4 sink is unavailable; whether a missing
> disclosure is a hard boot failure or an advisory finding (proposed: hard for the relationship /
> privacy notice); whether SEC scope can be narrowed per-route (proposed: deployment-wide for
> v1); and the exact 17a-4 retention period(s) by record class. See
> `docs/specs/047-compliance-sec/` for the full list.

## Honest seams (reported, never silently faked)

- **It provides controls; it never certifies compliance.** The posture report lists the
  mechanical controls added and states plainly what remains your responsibility — the
  **content/truth** of a disclosure or record, and the legal determination of in-scope status. It
  never asserts "SEC-compliant," authors disclosure text, or fabricates a record or status (047
  FR-012; Principle 5 spirit). It is not legal advice.
- **Recordkeeping is real 17a-4 form or it fails loud.** The profile is verified against the
  configured `AuditSink` at boot; a sink that cannot meet write-once / tamper-evidence /
  retention — or whose window is too short — is non-conforming and fails closed (047
  FR-005/FR-006; NFR-002).
- **Disclosures are validated for presence, honestly.** Each required disclosure is reported
  **present** or **missing**; a gap is a typed finding, never an assumption (047 FR-007).
- **The framework can only tighten.** Every control passes the floor-guard as a tightening; a
  loosening one is rejected; self-improvement cannot lower the SEC floor (047 FR-008; Principle
  10; `039` FR-014).
- **Removal is clean.** Removing the token lifts all SEC controls; the append-only 17a-4 record
  already written is not rewritten (047 FR-009).
- **REAL-tested, creds-free.** The default suite uses an **in-memory 17a-4-conforming sink** and
  a **declared disclosure set** and is green with no credentials; a cred-gated suite drives a real
  external WORM/archive transport only when one is discoverable, skipping cleanly otherwise (047
  NFR-008).

## Boundaries (by design, not gaps)

- **The governance ENGINE is `@ever-zero/core`'s + `@ever-zero/kernel`'s** (spec `039`) — the four-tier
  mapping, the policy-gate disposition selection, boot-time resolution, the
  `GovernanceEvent`/`AuditSink` shape, the floor-guard, and the kill-switch live there. This
  package only *registers controls behind* the `GovernanceProvider` seam; it mints no primitive
  (047 FR-001/FR-003).
- **The policy gate / sandbox internals are `016`/`027`'s; the permission modes are `006`'s** —
  the SEC supervisory control selects/tightens the engine posture that rides them; it never
  re-implements the gate, the allowlists, or the modes.
- **The 17a-4 audit *transport* is a swappable sink** — a WORM/archive plugin or config
  (named-secret). This package defines the 17a-4 audit **profile**; the conforming sink itself is
  not shipped here (047 FR-005/FR-006).
- **Disclosure *content* and record *truth* are yours** — the framework validates **presence** and
  **form** only; it does not write disclosure text, verify a record's accuracy, or police business
  conduct (047 FR-007/FR-012).
- **SEC only; the registry is extensible** — names no regulator other than the SEC; assumes no
  exclusivity; other regulators are future packages behind the same seam (047 FR-011).
- **Full segregation-of-duties (SOD) is deferred** with the engine (`039`) — the
  supervisory control uses the `risk_tier → permission-mode/gate/scope` mapping that ships now,
  not SOD.
- **OSS-only default** — selecting the SEC framework (and any 17a-4-conforming archive transport)
  is always opt-in; the bare risk-tier engine and the native runtime never require it (047
  NFR-001).

## See also

- **The native engine this consumes:** `docs/specs/039-risk-tiers/` (the risk-tier governance
  engine + the `GovernanceProvider` seam).
- **The full SEC contract:** `docs/specs/047-compliance-sec/` and
  `packages/plugins/compliance-sec/README.md`.
- **The verb that surfaces the posture:** `0 compliance`
  (`docs/specs/042-cli-agent-verbs/`).
- **The integrations philosophy + the full list of opt-in integrations:** the *Optional
  integrations* index page in this section.
