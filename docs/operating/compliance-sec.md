---
title: "Compliance framework: SEC (integration)"
sidebar_position: 7
description: "An OPT-IN integration package that maps the U.S. SEC framework — Reg BI, Reg S-P, Rule 17a-4 — onto the native risk-tier governance engine. It tightens only, certifies nothing, and is never a default."
---

# Compliance framework: SEC (`@ever-zero/compliance-sec`)

`@ever-zero/compliance-sec` is an **opt-in integration package** that maps the U.S. **Securities and Exchange
Commission (SEC)** regulatory framework onto Ever Zero's native [risk-tier governance engine](./risk-tiers.md).
It registers SEC-specific, **tier-conditional, tighten-only** controls *behind* the engine's existing
`GovernanceProvider` seam — it mints no governance primitive, forks no gate, ships no audit sink, and is
**never selected by default**.

:::caution Honest framing — this is an integration, not a certification
Zero **integrates** the SEC framework by encoding its **published rule text** as declarative control data.
It provides **mechanical controls only** — a supervised-posture floor, 17a-4-form recordkeeping, and
disclosure-*presence* validation. It does **not** certify SEC compliance, is **not** legal advice, and
never substitutes for counsel. `SecPostureReport.certifiesCompliance` is always `false`. The **content and
truth** of every disclosure and record, and the **legal determination** of in-scope status, remain your
responsibility.
:::

The SEC is a **regulator**, so it is named directly. This package names **no**
regulator other than the SEC and **no** SEC rule beyond **Regulation Best Interest (Reg BI)**, **Regulation
S-P (Reg S-P)**, and **Rule 17a-4**. All SEC rule data and control shapes live **only** in this package —
nothing SEC-specific crosses `@ever-zero/core` or the governance engine seam.

## Select it in `ever.yml`

The package is selected by listing its token in the engine's `compliance.frameworks` list. Not selected ⇒
the deployment runs on the bare risk-tier posture with **zero** SEC cost (byte-identical to a site that
never heard of the SEC).

```yaml
compliance:
  risk_tier: high                    # the engine resolves this on its own
  frameworks:
    - "@ever-zero/compliance-sec"         # opt INTO the SEC framework (one citizen of an extensible registry)

# (optional) the SEC package's OWN options block — separate from the engine's `compliance:` block
compliance_sec:
  audit:
    # sink: "@acme/audit-worm"       # an opt-in 17a-4-conforming external sink
    # transportSecret: SEC_WORM_TOKEN  # a NAME only — resolved via the secrets provider (never inlined)
    retention: { years: 6 }          # within the Rule 17a-4 floor
  disclosures:
    present: [ relationship, conflicts, privacy-notice ]   # PRESENCE keys (not content)
```

## The three control families

### Supervision (Reg BI)

Pins a **minimum risk tier** — the supervisory floor (proposed `high`) — so the supervised posture cannot
be configured away. Selecting SEC under a **lower** tier is a configuration error (the engine's minimum-tier
handshake). The framework may only **raise** the floor, never lower an axis. `high` couples Supervision to
Recordkeeping: it is exactly where the engine mandates audit, so a 17a-4 deployment is never un-audited.

### Recordkeeping (Rule 17a-4)

At audit-mandated tiers the framework **upgrades** the engine's audit to the **Rule 17a-4 form** —
**write-once**, **tamper-evident**, **retention-tagged**, **reproducible on demand**. It is a *profile over*
the engine's swappable `AuditSink` (it constrains the form), never a new sink or record type. A conforming
sink advertises these capabilities; a **non-conforming or absent** sink, or one with a too-short retention
window, **fails closed** at boot — never a silent downgrade.

### Disclosures (Reg BI + Reg S-P)

Validates, **once at boot**, that the required SEC disclosures are **declared/present** — the Reg BI
relationship + conflicts disclosures, and the Reg S-P privacy-notice / safeguards posture. It surfaces a
typed finding per disclosure (`present` / `missing`); it checks **presence only**, never the *content or
truth* of a disclosure.

## How to read a 17a-4 record and the `SecPostureReport`

- **A 17a-4 record** is an ordinary governance event written through a conforming sink: every decision
  (allow **and** deny; tool / skill / memory / kill-switch) is recorded **append-only** (write-once),
  tamper-evident, retention-tagged, and reproducible. The append-only record already written is **never**
  rewritten — removing the framework leaves prior records intact.
- **The `SecPostureReport`** describes the posture in force: the supervisory floor, the 17a-4 form over the
  sink (with the conforming-sink verdict), the disclosure findings, the named rules — **and** the honest
  operator-responsibility boundary. `certifiesCompliance` is always `false`; `operatorResponsibilities` is
  always non-empty.

## The operator-responsibility boundary

The framework provides mechanical controls and reports honestly what remains yours:

- Authoring the actual **content + truth** of every SEC disclosure (the framework checks presence only).
- Ensuring the configured audit transport is a **genuine WORM/archive** that meets Rule 17a-4 in practice.
- Determining whether **Reg BI / Reg S-P / Rule 17a-4 apply** to the deployment, and obtaining counsel.
- Operating the controls (review, attestation, retention administration) over their full lifecycle.

## Reviewable + reversible

Selecting (or removing) the SEC framework is an ordinary `ever.yml` diff — Git history is the audit of the
**posture**; the 17a-4 record is the audit of the **decisions**, kept write-once outside the data repo.
Removing the token returns the deployment cleanly to the bare tier posture.

## Open governance items

Seven `[NEEDS CLARIFICATION]` items are **routed to Governance** (not decided unilaterally); the package
ships the **proposed defaults** and carries each as a `TODO` at the affected module. See
`docs/specs/047-compliance-sec/spec.md` §Clarifications (Governance checklist) and `research.md`.

## See also

- [Risk tiers & governance](./risk-tiers.md) — the native engine this package integrates with.
- [Security](./security.md) — secrets by name, least privilege, fail-closed.
- The package README: `packages/plugins/compliance-sec/README.md`.
