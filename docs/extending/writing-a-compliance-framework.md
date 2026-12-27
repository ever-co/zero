---
title: Writing a compliance framework package
sidebar_position: 52
description: "Author an opt-in compliance-framework package that registers tier-conditional controls behind Ever Zero's native risk-tier governance seam — mapping a regulatory rule-set to permission modes, the policy gate, audit, and tool scope."
---

# Writing a compliance framework package

Ever Zero ships a native **risk-tier governance engine** in the core: one declarative line in
`ever.yml` sets a `risk_tier`, and the framework resolves it — once, at boot — into a
coordinated *strictness posture* across controls Ever Zero already owns (the default permission
mode, the policy-gate disposition, whether audit is mandated, and least-privilege tool
scoping). That engine is generic: it names **no** regulator and ships **no** specific
rule-set. The deep contract lives at `docs/specs/039-risk-tiers/`; the concept overview is
in `docs/concepts/risk-tiers-and-governance.md`.

A **compliance framework** is how you map a *named regulatory regime* onto that engine. It is
**not** part of the engine — it is a **separate, opt-in package** that registers
regime-specific, tier-conditional **controls** behind the engine's governance seam, where
they compose with — and may only **tighten** — the posture the declared tier already selects.
This page is the authoring guide for such a package.

The first (and, for v1, only) shipped framework package is the U.S. Securities and Exchange
Commission rule-set, `@ever-zero/compliance-sec` (see `docs/specs/047-compliance-sec/` and
`packages/plugins/compliance-sec/`). The SEC is a regulator, so it
is named directly; this guide uses it as the worked example. Every other concept here is
generic — your package follows the same shape for any regime.

:::note Where this fits
The risk-tier **engine** is core (`@ever-zero/core` + `@ever-zero/kernel` + `@ever-zero/runtime`); you do
not write it. A compliance-framework **package** is a plugin under `packages/plugins/` that
*consumes* the engine's `GovernanceProvider` seam. If you want to change the four-tier
mapping, the policy gate, the audit-record shape, or the kill-switch, that is engine work
(`039`/`016`/`027`), not a framework package. A framework only **adds tightenings behind the
seam.**
:::

## What a framework package may and may not do

A compliance-framework package is governed by a single load-bearing invariant (`039` FR-014,
Constitution Principle 6/10): **every control it contributes may only RAISE the floor the
declared `risk_tier` set — it may never set any axis laxer.** The kernel's *floor-guard*
enforces this; a loosening contribution is rejected, and a self-improvement commit can never
lower it.

| A framework package MAY | A framework package MUST NOT |
|---|---|
| Register controls behind the engine's `GovernanceProvider` seam (raise a minimum tier, constrain the audit form, add a validation). | Mint a new governance primitive, fork the policy gate, or add a second enforcement path. |
| Require a **minimum risk tier** (a floor below which selecting it is a configuration error). | Lower any axis the tier set, or weaken the absolute floor (the gate always exists; Principle 6). |
| Constrain the **form** of governance events written through the engine's swappable `AuditSink`. | Replace the engine's audit, ship its own gate, or write a parallel record. |
| Run **boot-time validations** and surface typed, attributable findings. | Re-decide anything per request on the hot path (resolution is boot-time). |
| Carry its regime's rule data as its **own declarative data**, confined to the package. | Leak a regime-specific type across `@ever-zero/core`'s or the engine's seams. |
| Declare least-privilege `needs` and reference every secret **by name**. | Be a default — frameworks are always opt-in (OSS-only defaults). |
| Name its regulator and its named rules (the integration-plugin exception). | Name any *other* regulator, or assume it is the only framework installed. |

Two consequences worth internalizing before you start:

- **The bare engine is the default and must stay zero-cost.** With no framework selected, the
  deployment runs on the bare risk-tier posture, your package's code never loads, and the
  build is byte-identical to one that never heard of your regime (`047` NFR-001). You are
  adding an *opt-in* layer, never changing the default path.
- **You are honest by construction.** A framework provides *mechanical* controls (a supervised
  posture, a recordkeeping form, a presence check). It does **not** certify compliance and is
  **not** legal advice. Your posture report must say so and must surface what remains the
  operator's responsibility (`047` FR-012; Principle 5 spirit).

## The seam you build on

The engine exposes one swappable seam your package registers behind (`039`, in `@ever-zero/core`):

```ts
// Owned by 039-risk-tiers / @ever-zero/core — REFERENCED by your package, never redefined.
type RiskTier = "low" | "standard" | "high" | "critical"; // ordered low < standard < high < critical
function compareRiskTier(a: RiskTier, b: RiskTier): number; // strictness comparison — the minimum-tier basis

interface GovernancePosture {
  tier: RiskTier;
  permissionModeDefault: "plan" | "read-only" | "accept-edits" | "prompt" | "bypass";
  gateDisposition: "allow-by-default" | "ask" | "deny-by-default";
  auditMandated: boolean;     // true at high / critical
  toolScopeEnforced: boolean; // true at high / critical
  killSwitchEnabled: boolean; // true at critical
}

interface GovernanceContext {
  auditSink?: AuditSink;                                       // absent on a mandated-audit tier ⇒ fail closed
  resolveSecret?(name: string): Promise<string | undefined>;  // named-secret resolver (Principle 9)
}

// THE SEAM your framework contributes behind. The default impl maps the tier through the fixed
// TIER_POSTURE table; your package wraps it and TIGHTENS the result.
interface GovernanceProvider {
  resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> | GovernancePosture;
}

// The attributable, append-only governance record the engine writes at audit-mandated tiers.
interface GovernanceEvent {
  actor: string;
  capability:
    | { kind: "tool"; tool: string }
    | { kind: "skill"; skill: string }
    | { kind: "memory"; op: "read" | "write" | "update" | "delete"; path: string }
    | { kind: "kill-switch"; action: "engage" | "resume" };
  decision: "allow" | "deny";
  reason: string;
  at: string; // ISO timestamp
}

// The swappable destination for governance events — your audit profile CONSTRAINS this, never replaces it.
interface AuditSink { write(event: GovernanceEvent): Promise<void>; }
```

> Illustrative TypeScript (from `docs/specs/039-risk-tiers/contracts/risk-tier.ts`), not an
> implementation. Your package imports these **types only**; it never redefines them, and no
> regime-specific type may cross back over this boundary (`047` NFR-006).

There are exactly three ways a control can attach to this seam, and every regime maps onto
some subset of them. The SEC package uses all three.

## Mapping controls to the engine's axes

A control is the bridge between a *published rule* and an axis the engine already owns. There
are three control kinds; pick whichever your regime needs.

### 1. A minimum tier (maps a rule to the permission mode + gate)

The simplest, strongest control: declare a **minimum `risk_tier`** the deployment must run at.
Because the tier→posture mapping is fixed and monotonic, requiring a floor of (say) `high`
*automatically* pins the permission-mode default to confirm-each-action-or-stricter, turns on
mandatory audit, and enforces least-privilege tool scope — you do not re-implement any of
those; you raise the floor and the engine does the rest.

The engine provides a **minimum-tier handshake** (`039` FR-018): if the active `risk_tier` is
below your declared minimum, the engine surfaces a **configuration error** rather than enabling
your framework under an insufficient tier. The control is **raise-only** — `compareRiskTier`
is the basis, and a value below the package default is rejected (tighten-only, `039` FR-014).

> **SEC example — Supervision (Reg BI / Exchange Act supervisory duty).** A SEC-regulated agent
> in a retail context must run *supervised*, so `@ever-zero/compliance-sec` declares a minimum tier
> (`SEC_MINIMUM_TIER`, proposed `"high"`). That value is deliberately `≥ high` because `high`
> and `critical` are exactly the tiers the engine mandates audit at — coupling Supervision to
> Recordkeeping so the audit profile (below) is never requested at a tier that emits no
> governance events (`047` Acceptance #5b). Whether a framework may *raise* the effective tier
> automatically or only *require* it and error is a tracked clarification on both specs
> (proposed).

### 2. An audit profile (maps a rule to the governance record's form)

If your regime governs *recordkeeping*, contribute an **audit profile**: a set of form
constraints over the governance events the engine already writes. The profile **does not
replace** the engine's audit and **does not ship a sink** — it constrains the form a configured
`AuditSink` must satisfy, verified by a capability handshake at boot. A sink that cannot meet
the form — or is absent on an audit-mandated tier — **fails closed** (`039`/`047` NFR-002): you
never silently downgrade to a non-conforming sink.

> **SEC example — Recordkeeping (Rule 17a-4, the WORM books-and-records rule).** The package
> contributes a `Sec17a4AuditProfile` requiring every governance event to be **write-once,
> tamper-evident, retention-tagged, and reproducible on demand**, then checks the configured
> sink against that profile (`sinkConformsTo17a4`). A non-conforming or absent sink, or a
> too-short retention window, fails closed; an audit-write failure on an obligated deployment
> is a governance failure, never a silent drop. The *transport* (a real WORM/archive store) is
> a swappable sink — a plugin or config with a by-name secret — **not** shipped in the
> framework package. The profile is a constraint *over* the existing record, never a new record
> type (`047` FR-005/FR-006).

A conforming sink advertises its capabilities; your profile checks them:

```ts
// Illustrative — the form your profile requires vs. what a sink advertises (047 contracts).
interface Sec17a4AuditProfile {
  writeOnce: true; tamperEvident: true; retentionTagged: true; reproducible: true;
  retention: { years: number } | { byRecordClass: Record<string, { years: number }> };
}
interface Sec17a4SinkCapabilities {
  writeOnce: boolean; tamperEvident: boolean;
  retentionWindow: { years: number } | { byRecordClass: Record<string, { years: number }> };
  reproducible: boolean;
}
// Returns the verdict + the failing axes for the honest report; NEVER "conforming" if any axis is unmet.
declare function sinkConformsTo17a4(
  caps: Sec17a4SinkCapabilities | undefined,
  profile: Sec17a4AuditProfile,
): { conforms: boolean; failing: readonly string[] };
```

### 3. A boot-time validation (maps a rule to an attestable check)

If your regime requires that something be *declared* or *present* (a disclosure, an
attestation, a posture), contribute a **boot-time validation** that produces typed,
attributable **findings** (`present`/`missing`, which rule). It runs **once at boot**, never on
the hot path, and it must surface a missing-required finding honestly — never silently assume
the requirement is satisfied. Crucially, a validation checks **presence/declaration only** — it
never inspects the *content or truth* of what is declared; that remains the operator's
responsibility (`047` FR-012).

> **SEC example — Disclosures (Reg BI disclosure obligation + Reg S-P privacy/safeguards).** At
> boot the package runs `validateDisclosures` over the operator's declared set, checking that
> the required disclosures (the relationship / Form-CRS-class disclosure and conflicts under
> Reg BI; the privacy notice / safeguards posture under Reg S-P) are **declared present**, and
> emits one finding per requirement. It validates presence, not the words of the disclosure.

## Authoring the package

A compliance-framework package is an ordinary Ever Zero plugin (`definePlugin`) that lives under
`packages/plugins/<name>/` and is **private / `restricted` publish**, never in the default
plugin set. The SEC package is `@ever-zero/compliance-sec` at `packages/plugins/compliance-sec/`.

### 1. Register behind the seam (never mint a primitive)

Your plugin contributes **behind** the engine's always-on `GovernanceProvider` seam and wins
**no** token — it ships an **empty `provides`** and adds **no** `ProviderRef` of its own. The
governance engine is always-on, so no plugin wins `GovernanceProviderRef`; instead your controls
ride the kernel's existing framework-contribution adapter (see `@ever-zero/compliance-sec`'s
`plugin.ts`, whose `definePlugin` declares only a `name`). The contribution wraps the base
provider: it resolves the tier through the engine, then applies your tightenings (raise the
minimum, upgrade the audit form, attach the validation). It relies on the kernel floor-guard for
the tighten-only guarantee; it adds **no second guard**.

```ts
// Illustrative authoring shape (047 contracts). The contribution is PURE DATA, built once at boot.
import type {
  RiskTier, GovernancePosture, GovernanceContext, GovernanceProvider,
} from "@ever-zero/core"; // the 039 seam types — referenced, never redefined

interface FrameworkContribution {
  framework: "sec";                 // your registry token — names ONLY your regulator
  minimumTier: RiskTier;            // Supervision: raise-only (FR-004)
  auditProfile: Sec17a4AuditProfile; // Recordkeeping: the form over the AuditSink (FR-005)
  disclosures: readonly DisclosureRequirement[]; // Disclosures: the required-presence set (FR-007)
  rules: readonly SecRuleRef[];     // provenance: which published rule each control encodes (FR-012)
}

// Wrap the base 039 provider; tighten its result. Errors if the active tier is below your minimum
// (the 039 FR-018 handshake) or if the audit sink is non-conforming on an obligated deployment.
declare function contributeSec(
  base: GovernanceProvider,
  config?: SecComplianceConfig,
): { base: GovernanceProvider; contribution: FrameworkContribution; resolve: GovernanceProvider["resolve"] };
```

Selection is **opt-in by token**: the framework activates only when its token is listed in the
039 `compliance.frameworks` array (the shipped `@ever-zero/compliance-sec` declares no `apply` at
all — its `definePlugin` carries only a `name`). Nothing in `@ever-zero/core`, the engine, or any
other plugin is touched when your package is not chosen; removing the token returns cleanly to
the bare 039 posture (`047` FR-002/FR-003/NFR-003).

### 2. Carry the rule data as your own declarative data

A framework encodes its regime's **published rule text** as declarative control **data** inside
the package (Principle 1). This data — and every regime-specific type/shape — lives **only**
here (`047` NFR-006); `@ever-zero/core` and the engine see only the generic `GovernanceProvider`
contribution shape and depend on neither. Name your regulator and its named rules in *this*
package's spec/docs/README (the integration-plugin exception), and **no other regulator**.

### 3. Declare least-privilege `needs` and secrets by name

Declare the resources your package needs under least privilege (Principle 9). For most regimes
this is **empty by default** — the creds-free path (an in-memory conforming sink + a declared
validation set) needs no network, secret, or filesystem (`047` NFR-008). A network host and a
**by-name** secret are required only for an *opt-in* external transport (e.g. a WORM/archive
sink); a blank/whitespace secret value is treated as **absent** (fail loud), never sent.

```ts
interface FrameworkNeeds {
  network?: readonly string[];   // empty unless an external recordkeeping transport is enabled
  secrets?: readonly string[];   // NAMES only, for the archive/attestation transport only (P9)
  filesystem?: readonly string[]; // none by default (records go to the sink, not the data repo)
}
```

### 4. Produce an honest posture report

Surface a reviewable description of the controls you added **plus** the explicit
operator-responsibility boundary. The report reads like a description of the regulatory posture
(bi-modal — human + machine, Principle 7), and it **certifies nothing**: a `certifiesCompliance`
flag is always `false`, and `operatorResponsibilities` names the uncovered surface (the content
or truth of what was declared; the legal determination of in-scope status). Never fabricate a
record, a disclosure, or a "compliant" status (`047` FR-012; Principle 5 spirit).

### 5. Keep its options block separate from the engine's

The engine's `compliance:` block carries the generic `risk_tier` (and an opaque `frameworks:`
selection list it never interprets — `039` FR-017). Your package's **own** options live in a
**separate** top-level block so no regime-specific type crosses the engine seam (`047`
NFR-006). All keys are optional with safe defaults; selecting the token with no options uses the
package defaults. Provide a runtime-validated schema for the block
(`compliance-sec.schema.json` is the precedent; `additionalProperties: false`, secrets by name).

## Selecting a framework in `ever.yml`

A framework is selected by listing its token in the engine's `compliance.frameworks` array.
The kernel matches the token against the package's name tokens (the same convention as every
plugin: `@ever-zero/compliance-X`, `ever-compliance-X`, or `X`); the kernel never opens `ever.yml`
itself, and the engine treats the token as opaque pass-through.

```yaml
# ever.yml — the framework is OPT-IN. Omit compliance.frameworks for the bare risk-tier engine (the default).
compliance:
  risk_tier: high                 # the engine tier (039). A framework may require AT LEAST its minimum — below it: a config error.
  frameworks:
    - "@ever-zero/compliance-sec"      # opt in; the 039 engine treats this token as opaque, the kernel matches it to the package

# The framework's OWN options live in a SEPARATE top-level block (no regime type crosses the engine seam).
# Selecting the token with no options block uses the package defaults.
compliance_sec:
  # minTier: critical             # raise the supervisory floor UPWARD only (never below the package default)
  audit:                          # the Rule 17a-4 profile over the engine's AuditSink (write-once / tamper-evident / retained / reproducible)
    # sink: "@acme/audit-worm"    # an opt-in 17a-4-conforming external sink (default: in-memory conforming)
    retention: { years: 6 }       # within the rule's floor (exact period(s) are a tracked clarification)
    transportSecret: SEC_WORM_ARCHIVE  # NAME of a secret for the WORM/archive transport — a name only
  disclosures:                    # the required disclosures the boot-time validation checks are DECLARED (presence, not content)
    present: [relationship, conflicts, privacy-notice]

secrets:
  SEC_WORM_ARCHIVE: SEC_WORM_ARCHIVE_TOKEN  # NAMES only — resolved via the secrets provider (Principle 9)
```

Removing the token from `compliance.frameworks` returns the deployment cleanly to the bare tier
posture: your minimum-tier raise, audit profile, and validations all lift, the tier's own floor
remains, and any append-only record already written is **not** rewritten (`047` FR-009;
frameworks are additive and reversible, Principle 10).

Inspect the resolved posture and the framework's findings from the `0` CLI (creds-free):

```bash
0 compliance
# → risk_tier = high · permission mode default = prompt · gate disposition = ask
#   audit = MANDATED · tool scope = ENFORCED · framework: sec (minimum tier high)
#   recordkeeping sink: conforming · disclosures: relationship ✓ conflicts ✓ privacy-notice ✓
#   certifies compliance: NO — mechanical controls only (operator responsibilities listed)
```

## Testing a framework package

A framework package must be **REAL-tested, not mock-only** (the COMPLETENESS-PROGRAM bar; `047`
NFR-008). The green default suite must need **no credentials**:

- A **creds-free** path exercises the whole contribution: the minimum-tier raise (and the
  below-minimum configuration error), the audit-profile conformance check against an in-memory
  conforming sink (and fail-closed on a non-conforming or absent sink, including a too-short
  retention window), every boot-time validation (present and missing findings), the floor-guard
  tighten-only behavior, and the clean removal. None of this requires a network or a secret.
- A **cred-gated** suite MAY drive a real external transport (e.g. a WORM/archive sink) when one
  is discoverable, skipping cleanly otherwise (`it.skipIf(!hasCred(...))`).

Assert the non-negotiables explicitly: a contribution that would *loosen* any axis is rejected
by the floor-guard; the report's `certifiesCompliance` is always `false`; secrets are names
only (a blank value is treated as absent and fails loud); and no regime-specific type appears in
any export consumed by `@ever-zero/core` or the engine.

## Checklist

Before you ship a compliance-framework package:

- [ ] It is a **separate opt-in package** under `packages/plugins/`, `restricted` publish, never in the default plugin set; the bare engine stays the default (zero-cost when unselected).
- [ ] It **registers controls behind** the engine's `GovernanceProvider` seam and mints **no** governance primitive, forks **no** gate, ships **no** audit sink.
- [ ] Every control is a **tightening** (raise a minimum tier / constrain the audit form / add a validation); a loosening contribution is rejected by the floor-guard, and self-improvement cannot lower the floor.
- [ ] If it governs recordkeeping, it contributes a **profile over** the existing `AuditSink` and **fails closed** on a non-conforming or absent sink.
- [ ] Boot-time validations surface **honest** present/missing findings and check **presence, not content**; resolution is **once at boot**, never on the hot path.
- [ ] Its regime's rule data and every regime-specific type live **only** in the package — **no** such type crosses `@ever-zero/core`'s or the engine's seam.
- [ ] It declares **least-privilege `needs`** (empty by default) and references every secret **by name** (blank = absent, fail loud).
- [ ] Its options live in a **separate** `ever.yml` block with a runtime-validated schema (`additionalProperties: false`).
- [ ] Its posture report **certifies nothing** and names the **operator's responsibilities** honestly; it is not legal advice.
- [ ] It names **its** regulator and named rules only (the integration-plugin exception), names **no other** regulator, and assumes it is **one of several** frameworks (never exclusive).
- [ ] It is **REAL-tested**: a creds-free green suite plus an optional cred-gated suite that skips cleanly.

## Where to look next

- The governance engine you build on: spec `docs/specs/039-risk-tiers/` (spec, data model,
  `contracts/risk-tier.ts`, `contracts/governance-seam.contract.md`) and the concept page
  `docs/concepts/risk-tiers-and-governance.md`.
- The worked example: spec `docs/specs/047-compliance-sec/` (spec, data model,
  `contracts/compliance-sec.ts`, `contracts/compliance-sec.schema.json`) and the package
  `packages/plugins/compliance-sec/` (its README is the integration-plugin README precedent).
- The plugin mechanism (`definePlugin`, `provides`, `apply`, the lifecycle phases, and the
  `ever.yml` token-matching convention) shared by every Ever Zero plugin, plus the package.json
  `ever.needs` least-privilege manifest ([Authoring an extension](./authoring-an-extension.md)).

Full segregation-of-duties role machinery (maker/checker/executor/auditor and a conflict
matrix) is **proposed** for a later feature behind the same governance seam; only the
`risk_tier → permission-mode / gate / tool-scope` mapping ships today. A framework package built now uses that mapping, not SOD.
