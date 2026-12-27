# Phase 1 — Data Model: Compliance framework — SEC (`@ever-zero/compliance-sec`)

**Feature**: `047-compliance-sec` · **Spec**: ./spec.md · **Plan**: ./plan.md

The entities below are the spec's **Key Entities**, expressed as TS-ish interfaces (validator-agnostic,
described against Standard Schema; the project's default validator applies). They are description-only:
nothing here is executable, and the SEC posture surface is **declarative `ever.yml` data** the Agent may
read and a reviewer may diff (Constitution P1 — never an `ever.config.ts`). The SEC controls **register
behind the `039-risk-tiers` `GovernanceProvider` seam** and may only **tighten** the posture the declared
`risk_tier` already selected (the kernel floor-guard, `039` FR-014); they mint **no** governance primitive
(FR-001/NFR-005). The runtime governance **records** (`GovernanceEvent`, constrained here by the 17a-4
profile) are emitted to a swappable `AuditSink` and live OUTSIDE the data repo (the audit log is not a
fact). Field notes cite the FR/NFR and the design / Constitution / named-SEC-rule anchor each encodes;
the illustrative TypeScript is in `./contracts/compliance-sec.ts` and the validated `ever.yml` payload in
`./contracts/compliance-sec.schema.json`.

> **Integration framing (the ONE exception).** The U.S. **SEC** is a regulator, so
> it is named directly here; the named rules are **Reg BI**, **Reg S-P**, and **Rule 17a-4**. This naming,
> and all SEC rule data + control shapes, live **only** inside this package (NFR-006). The generic `039`
> engine names no regulator. The package provides **mechanical controls** and reports honestly where a
> control is the operator's responsibility — it never claims to *be* SEC-compliant or substitute for
> counsel (FR-012).

> **Reused surfaces / types (from `039-risk-tiers`; NOT redefined here):**
> - `RiskTier = "low" | "standard" | "high" | "critical"` (ordered; `RISK_TIER_ORDER`,
>   `compareRiskTier`) — this package **requires a minimum** over it (FR-004), it mints no tier.
> - `GovernancePosture` / `GovernanceProvider` (`resolve(tier, ctx)`) — the seam this package contributes
>   tier-conditional controls **behind** (FR-001), tightening the resolved posture; it forks none.
> - `GovernanceEvent` / `AuditSink` (`write(event)`) — the record + swappable sink the **17a-4 profile**
>   constrains the *form* of (FR-005), never replaces (`039` FR-010/NFR-004).
> - the kernel **floor-guard** (`039` FR-014) — accepts a tightening contribution, rejects a loosening one;
>   this package relies on it, it adds no second guard (NFR-003/NFR-005).
> - `CompliancePolicy.frameworks` (`039`, reserved/opaque pass-through) — the selection field this package's
>   token is listed in (FR-001/FR-011).

---

## SecFrameworkContribution — what the package registers behind the `039` seam (FR-001)

The single object the package contributes through the engine's `GovernanceProvider` seam. It is **not** a
new gate or a new posture type — it is the bundle of **tightening** controls the engine folds into the
posture it resolves (FR-001/FR-008). The kernel floor-guard accepts it only because every field can only
*raise* strictness (`039` FR-014).

```ts
interface SecFrameworkContribution {
  framework: "sec";                 // the registry token; SEC-only (FR-011) — names no other regulator
  minimumTier: RiskTier;            // Supervision: the supervisory floor (FR-004); proposed "high"
  auditProfile: Sec17a4AuditProfile;// Recordkeeping: the 17a-4 form constraint over AuditSink (FR-005)
  disclosures: DisclosureRequirement[]; // Disclosures: the required-presence set (FR-007)
  rules: readonly SecRuleRef[];     // provenance: which published SEC rule each control encodes (FR-012)
}
```

| Field | Family | Binds to (the `039` control it tightens) | Direction |
|---|---|---|---|
| `minimumTier` | Supervision (Reg BI) | the active `RiskTier` (minimum-tier handshake, `039` FR-018) | raise-only |
| `auditProfile` | Recordkeeping (Rule 17a-4) | the `GovernanceEvent`/`AuditSink` *form* (`039` FR-010) | strict-only |
| `disclosures` | Disclosures (Reg BI + Reg S-P) | a boot-time presence validation (new check, additive) | add-only |
| `rules` | (provenance) | the honest report's rule→control trace (FR-012) | informational |

**Validation rules.** Every field is a **tightening**: `minimumTier` may only push the floor up
(`compareRiskTier(minimumTier, siteTier) > 0` ⇒ the `039` FR-018 error); `auditProfile` only adds form
constraints; `disclosures` only adds presence checks. A contribution that would loosen any axis is rejected
by the `039` floor-guard (FR-008). The contribution is built **once at boot** during the engine's resolve
phase (NFR-007) and is pure data (no I/O). `framework` is exactly `"sec"` (FR-011) — the package names no
other regulator.

---

## SecComplianceConfig — the `ever.yml` SEC options block (FR-013, NFR-006)

The declarative SEC surface, carried on the IO-free on-ramp contract alongside (but **owned separately
from**) the `039` `compliance:` block — the SEC-specific options live on the SEC package's own validated
block so **no SEC type crosses the `039`/core seam** (NFR-006). Selection is the `compliance-sec` token in
`039`'s `compliance.frameworks` list; this block is its optional configuration. All keys optional with safe
defaults. Validated by `./contracts/compliance-sec.schema.json`.

```ts
interface SecComplianceConfig {
  minTier?: RiskTier;            // override the supervisory floor UPWARD only (default the package's "high")
  audit?: Sec17a4AuditConfig;    // 17a-4 profile knobs + the conforming-sink selection (FR-005/FR-010)
  disclosures?: DisclosureDeclaration; // the operator's declaration of which disclosures are present (FR-007)
}

interface Sec17a4AuditConfig {
  sink?: string;                 // the conforming AuditSink selector (a token; resolved like any provider)
  retention?: RetentionDeclaration;  // retention window(s) within the rule's floor (FR-005) [NEEDS CLARIFICATION]
  transportSecret?: string;      // NAME of a secret for the archive/WORM transport (P9, FR-010)
}
```

**Validation rules.** `additionalProperties: false` at the block root (unknown SEC keys rejected —
fail-closed, NFR-002). `minTier` may only **raise** the package default (a lower value is rejected;
tighten-only, FR-008). `audit.sink` / `audit.transportSecret` are referenced **by name**, never inline; a
blank/whitespace value is treated as **absent** (fail loud), never sent (FR-010, P9). The whole block is
optional — selecting the token with no options uses the package defaults (the proposed `high` minimum, the
default 17a-4 form constraints, and the canonical disclosure set). The SEC config is **separate** from the
`039` `compliance:` block; the `039` engine treats the framework token as opaque (`039` FR-017) and never
parses SEC options.

---

## SecMinimumTier — the supervisory floor (Reg BI; FR-004, `039` FR-018)

Not a new type — a **use** of `039`'s `RiskTier` as a required floor. The package declares the minimum tier
a SEC-regulated deployment must run at so the supervised posture cannot be configured away.

```ts
// proposed default — confirm; coordinated with the 039 raise-vs-require open item
const SEC_MINIMUM_TIER: RiskTier = "high";
```

| Active `risk_tier` | vs SEC minimum (`high`) | Result |
|---|---|---|
| `low` | below | **configuration error** (`039` FR-018) — SEC assumes a floor not set |
| `standard` | below | **configuration error** (`039` FR-018) |
| `high` | meets | supervised posture holds (audit mandated ⇒ 17a-4 profile applies) |
| `critical` | exceeds | supervised posture holds, stricter (deny-by-default + kill-switch + 17a-4) |

**Validation rules.** The minimum couples Supervision to Recordkeeping: it is `≥ high` precisely because
`high`/`critical` are the tiers the `039` engine mandates audit at — so the 17a-4 profile (FR-005) is never
requested at a tier that emits no governance events (Acceptance #5b; NFR-002). The framework may only
**raise** the floor, never set an axis laxer (FR-004/FR-008). `[NEEDS CLARIFICATION: raise-the-effective-
tier-automatically vs require-and-error; the exact minimum value — proposed "high" — coordinated with 039
FR-018.]`

---

## Sec17a4AuditProfile — the recordkeeping FORM constraint over `AuditSink` (Rule 17a-4; FR-005/FR-006)

The constraint the package places on the engine's `GovernanceEvent`/`AuditSink` — a **profile over** the
existing audit (`039` FR-010/NFR-004), **not** a new sink and **not** a new record type. It is a capability
handshake: the configured sink MUST advertise that it satisfies each form requirement, or the deployment
fails closed (FR-006).

```ts
interface Sec17a4AuditProfile {
  writeOnce: true;        // no in-place update of a written record (WORM) — Rule 17a-4
  tamperEvident: true;    // e.g. hash-chained / monotonically sequence-numbered — Rule 17a-4
  retentionTagged: true;  // each record tagged for the rule's retention period — Rule 17a-4
  reproducible: true;     // reproducible on demand (legible, exportable) — Rule 17a-4
  retention: RetentionDeclaration;  // the concrete window(s); within the rule's floor [NEEDS CLARIFICATION]
}

/** A conforming AuditSink advertises its 17a-4 capabilities (the handshake the profile checks). */
interface Sec17a4SinkCapabilities {
  writeOnce: boolean;
  tamperEvident: boolean;
  retentionWindow: RetentionDeclaration;  // the sink's guaranteed retention
  reproducible: boolean;
}
```

| Form requirement | Rule 17a-4 basis | Conforming-sink handshake | On non-conformance |
|---|---|---|---|
| write-once (WORM) | non-rewriteable books-and-records | `capabilities.writeOnce === true` | **fail closed** (FR-006) |
| tamper-evident | record integrity | `capabilities.tamperEvident === true` | **fail closed** |
| retention-tagged | retention by record class | `capabilities.retentionWindow ≥ required` | too-short ⇒ **fail closed** (Edge case) |
| reproducible on demand | promptly producible | `capabilities.reproducible === true` | **fail closed** |

**Validation rules.** Active **only** at audit-mandated tiers (`high`/`critical`) — guaranteed reachable by
the SEC minimum tier (Supervision/Recordkeeping interplay, FR-004↔FR-005). The profile **UPGRADES** a bare
(non-17a-4) audit to the 17a-4 form and never downgrades it; if a generic stricter profile and the SEC
profile both apply, the **union of constraints** applies (the strictest per axis, Edge case). A sink that is
absent or cannot satisfy any axis (incl. a too-short retention) is **non-conforming** ⇒ the framework fails
closed (FR-006, NFR-002, inherits `039` NFR-002) — it never silently downgrades to a non-conforming sink.
The framework defines this **profile**, not the sink transport (Out of Scope). `[NEEDS CLARIFICATION:
refuse-to-boot vs degrade-to-deny on a non-conforming/absent sink; the concrete retention window(s).]`

---

## RetentionDeclaration — retention window(s) within the rule's floor (FR-005)

```ts
type RetentionDeclaration =
  | { years: number }                              // a single window (≥ the rule's floor for the class)
  | { byRecordClass: Record<string, { years: number }> }; // per-class windows (the rule distinguishes)
```

**Validation rules.** Each window MUST be **at least** the Rule 17a-4 floor for its record class; a shorter
window is a non-conforming declaration (rejected / fail-closed, Edge case). `[NEEDS CLARIFICATION: the
concrete period(s) per record class, and whether they are operator-configurable above the rule's floor —
the spec fixes the *requirement* (retention-tagged, ≥ floor, reproducible); the exact numbers are deferred
to the contracts.]`

---

## DisclosureRequirement / DisclosureDeclaration / DisclosureFinding — Reg BI + Reg S-P (FR-007)

The Disclosures family: a **required-presence set** (what the rules require), the operator's **declaration**
(what is present), and the boot-time validation's **findings** (present/missing, per rule). The validation
checks **presence/declaration only** — never the *content or truth* of a disclosure (FR-012).

```ts
/** One required SEC disclosure the boot-time validation checks for presence (FR-007). */
interface DisclosureRequirement {
  key: DisclosureKey;     // canonical key [NEEDS CLARIFICATION: the vocabulary]
  rule: SecRuleRef;       // "reg-bi" | "reg-s-p"
  severity: "required" | "advisory"; // proposed: relationship/privacy = required; softer = advisory
}

/** The operator's declaration of which disclosures are present (FR-007); where it lives in ever.yml: [NC]. */
interface DisclosureDeclaration {
  present: readonly DisclosureKey[];  // declared-present keys (presence, NOT content — FR-012)
}

/** The typed, attributable result per required disclosure (never a silent assumption — FR-007/Acceptance #8). */
interface DisclosureFinding {
  key: DisclosureKey;
  rule: SecRuleRef;
  status: "present" | "missing";
  severity: "required" | "advisory";
}
```

The canonical required set (proposed vocabulary — `[NEEDS CLARIFICATION]`):

| `key` (proposed) | Rule | Severity (proposed) | What presence means |
|---|---|---|---|
| `relationship` (Form-CRS-class) | Reg BI | required | the relationship/summary disclosure is declared present |
| `conflicts` | Reg BI | required | the conflicts-of-interest disclosure is declared present |
| `privacy-notice` | Reg S-P | required | the Reg S-P privacy notice is declared present |
| `safeguards` | Reg S-P | advisory (proposed) | the safeguards-rule posture is declared |

**Validation rules.** Runs **once at boot** (NFR-007), never on the hot path. Produces one
`DisclosureFinding` per required disclosure; it MUST surface a `missing` finding honestly and MUST NOT
report the deployment disclosure-complete when a required one is missing (FR-007, Acceptance #8). It checks
**presence** (declared in `ever.yml`), not the disclosure's *content/truth* (FR-012). `[NEEDS
CLARIFICATION: hard-fail vs advisory per disclosure — proposed hard for relationship + privacy-notice,
advisory for softer; the canonical key vocabulary; where the operator declares presence in ever.yml.]`

---

## SecRuleRef — provenance: the published SEC rule a control encodes (FR-012)

```ts
type SecRuleRef = "reg-bi" | "reg-s-p" | "rule-17a-4";
```

**Validation rules.** Exactly the three named rules — the package names **no** regulator other than the SEC
and **no** SEC rule beyond these three (FR-011). Each carried in the honest report so a reviewer can trace
control → rule (FR-012). The *rule text* the package encodes is declarative control **data** inside the
package (P1; the only place SEC data lives, NFR-006).

---

## SecPostureReport — the reviewable, honest description of the posture (FR-012, NFR-004)

The surfaced, attributable description of the controls the framework added AND the honest
operator-responsibility boundary. It reads like a description of the regulatory posture, not a codebase
(NFR-004); it is the data behind a `0 compliance` view.

```ts
interface SecPostureReport {
  framework: "sec";
  minimumTier: RiskTier;                 // the supervisory floor in force (FR-004)
  effectiveTier: RiskTier;               // the resolved active tier (≥ minimumTier)
  auditProfile: Sec17a4AuditProfile;     // the 17a-4 form in force (FR-005)
  sinkConforms: boolean;                 // whether the configured sink satisfies the profile (FR-006)
  disclosures: readonly DisclosureFinding[]; // present/missing per required disclosure (FR-007)
  rules: readonly SecRuleRef[];          // the rules these controls encode (FR-012)
  /** The HONEST boundary: what remains the operator's responsibility (never fabricated — FR-012). */
  operatorResponsibilities: readonly string[];
  /** Explicit: the framework certifies NOTHING and is not legal advice (FR-012, honest-seams). */
  certifiesCompliance: false;
}
```

**Validation rules.** `certifiesCompliance` is **always `false`** — the framework provides mechanical
controls and MUST NOT claim certification or substitute for counsel (FR-012). `operatorResponsibilities`
MUST name the un-covered surface (the *content/truth* of a disclosure or record, the *legal determination*
of in-scope status) — never empty when those gaps exist (Principle 5 spirit). The report is a projection of
the resolved contribution + the boot validations; bi-modal (human + machine readable, P7) like the rest of
the `0 compliance` surface.

---

## SecFrameworkNeeds — least-privilege resource manifest (Principle 9; FR-010)

```ts
interface SecFrameworkNeeds {
  /** Network host(s) for the opt-in recordkeeping/archive (WORM) transport ONLY — empty by default. */
  network?: readonly string[];
  /** Secret NAMES (never values) for the archive/attestation transport ONLY (P9, FR-010). */
  secrets?: readonly string[];
  /** Filesystem scope — none by default (records go to the sink, not the data repo). */
  filesystem?: readonly string[];
}
```

**Validation rules.** **Empty by default** — the creds-free path (an in-memory 17a-4-conforming sink + a
declared disclosure set) needs no network, no secret, no filesystem (NFR-008). A network host / by-name
secret is required **only** for an opt-in external WORM/archive transport (FR-010); a blank/whitespace
secret is **absent** (fail loud), never sent (P9). Granted exactly by the kernel under least privilege
(Principle 9).

---

## Relationships

```
ever.yml compliance.frameworks: ["@ever-zero/compliance-sec", ...] ──selected by token (039 FR-017)──▶ this package loads at boot
ever.yml <sec options block> ──parsed by host/kernel select──▶ SecComplianceConfig { minTier?, audit?, disclosures? }  (separate from the 039 compliance: block — NFR-006)
   this package ──registers──▶ SecFrameworkContribution { minimumTier, auditProfile, disclosures, rules }  (pure data, boot-time)
      └─ behind the 039 GovernanceProvider seam ──folded into──▶ GovernancePosture (039)   [tighten-only — 039 FR-014 floor-guard]
   Supervision:  minimumTier ──minimum-tier handshake (039 FR-018)──▶ active RiskTier   (below ⇒ configuration error; raise-only — FR-004)
   Recordkeeping: auditProfile ──constrains the FORM of──▶ GovernanceEvent ─emitted to▶ AuditSink (039)   (conforming-sink handshake; non-conforming/absent ⇒ FAIL CLOSED — FR-005/FR-006)
   Disclosures:  disclosures[] ──boot-time presence validation──▶ DisclosureFinding[] (present/missing, per Reg BI / Reg S-P — FR-007; presence, NOT content — FR-012)
   all three ──surfaced as──▶ SecPostureReport { ..., certifiesCompliance: false, operatorResponsibilities[] }   (reviewable; honest boundary — FR-012/NFR-004)
Kernel floor-guard (039 FR-014): a SEC contribution may only TIGHTEN; a loosening one is rejected; self-improvement cannot lower the SEC floor (FR-008 / Principle 10)
Remove the token ⇒ minimumTier raise + auditProfile + disclosure validation all LIFT; the bare 039 tier floor remains; the append-only 17a-4 record already written is NOT rewritten (FR-009)
Boundary: NO SEC type crosses @ever-zero/core / the 039 engine seam — all SEC rule data + shapes live ONLY in packages/plugins/compliance-sec (NFR-006); core/engine depend on NEITHER
Provenance: the SEC posture (token + options) lives in Git (reviewable/reversible, P10) — DISTINCT from the 17a-4 decision record (the AuditSink, write-once/retained outside the data repo)
```
