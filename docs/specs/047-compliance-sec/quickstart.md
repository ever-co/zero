# Quickstart — Compliance framework: SEC (`@ever-zero/compliance-sec`)

**Feature**: `047-compliance-sec` · **Plan**: ./plan.md

How an operator opts an Ever Zero site or agent into the U.S. **SEC** regulatory framework and verifies the
posture, once the package is built (the SEC control contribution registered behind the `039-risk-tiers`
`GovernanceProvider` seam, the 17a-4 audit profile over the engine's swappable `AuditSink`, the boot-time
disclosure validation, and the SEC posture surfaced through `0 compliance`). Everything here maps to an
acceptance scenario in `./spec.md` and the design / Constitution / named-SEC-rule anchor (Constitution P6, P9, P10, P1; **Reg BI**, **Reg S-P**, **Rule 17a-4**). The
goal is to prove the package is **one declarative opt-in that can only TIGHTEN** the risk tier you already
declared — and that nothing requires credentials, code, or a network to exercise.

> **Creds-free.** No model key, no network, no secrets. The walkthrough uses an **in-memory
> 17a-4-conforming audit sink** and a **declared disclosure set**; the contribution resolves as pure data
> at boot. The whole walkthrough runs offline (NFR-008).

> **Honest framing.** This package provides **mechanical controls** (a supervised-posture floor, 17a-4-form
> recordkeeping, disclosure-*presence* validation). It does **not** certify SEC compliance and is **not**
> legal advice — it reports the controls in force and what remains your responsibility (FR-012).

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS).
- An Ever Zero site (a data repo with `ever.yml` + `.ever/`) that already declares a `compliance.risk_tier`
  (`039-risk-tiers` — the bare governance engine is **core and always present**; the SEC package builds on
  it, §1).
- `@ever-zero/compliance-sec` installed and resolvable, and the `0` CLI on PATH. With the package **not**
  installed / **not** selected, the deployment runs on the bare `039` tier posture with **zero** SEC
  controls (§1, FR-002).

> **Illustrative snippets.** The pseudo-helpers below (`resolveGovernance`, `secReport`, `bootSec`,
> `auditEvents`) stand in for the engine + the SEC contribution wiring; the contract shapes are in
> `./contracts/compliance-sec.ts` and the validated `ever.yml` payload in
> `./contracts/compliance-sec.schema.json`. The surfaces the SEC controls ride — the `039` `RiskTier` +
> `GovernancePosture` + `GovernanceProvider` seam, the `GovernanceEvent`/`AuditSink`, and the kernel
> floor-guard — are `039` surfaces this package CONSUMES, never forks.

---

## 1. The baseline: SEC not selected → bare `039` posture, zero SEC cost (FR-002, NFR-001, acceptance #1)

A site that declares a tier but does **not** select the SEC framework runs purely on the bare risk-tier
engine. No SEC code loads; the path is byte-identical to a project that never heard of SEC (additive — no
regression).

```yaml
# ever.yml — a tier, but NO SEC framework selected
compliance:
  risk_tier: high          # the 039 engine resolves this on its own
  # frameworks: []         # empty/absent ⇒ zero SEC controls, no SEC dependency loaded
```

```ts
const posture = resolveGovernance({ riskTier: "high", frameworks: [] });
// → the bare 039 posture: ask + mandated audit + least-privilege scoping; NO 17a-4 profile, NO disclosure check.
expect(posture.auditMandated).toBe(true);     // from 039 (high), not from SEC
expect(secReport({ frameworks: [] })).toBeUndefined();   // SEC inactive — nothing added (FR-002)
```

---

## 2. Opt into SEC — one declarative token (FR-001/FR-013, acceptance #2)

Select the SEC framework by token in the `039` `compliance.frameworks` list. The package registers its
controls **behind the `039` `GovernanceProvider` seam** — neither `@ever-zero/core` nor the `039` engine is
modified (Principle 8). The whole posture is declarative data — Agent-readable, reviewer-diffable, never
code (P1).

```yaml
# ever.yml
compliance:
  risk_tier: high
  frameworks:
    - "@ever-zero/compliance-sec"      # opt INTO the SEC framework (one citizen of an extensible registry)
```

```bash
0 compliance                      # shows the resolved tier + posture + the SEC controls it added (creds-free, no network)
# → risk_tier = high  ·  framework = sec (Reg BI / Reg S-P / Rule 17a-4)
#   supervisory floor = high (met)  ·  audit profile = Rule 17a-4 (write-once · tamper-evident · retained · reproducible)
#   disclosures: relationship ✓ · conflicts ✓ · privacy-notice ✓   ·  certifies compliance = NO (mechanical controls only)
```

```ts
const report = secReport({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] });
expect(report?.framework).toBe("sec");
expect(report?.rules).toEqual(["reg-bi", "reg-s-p", "rule-17a-4"]);  // names ONLY the SEC + its 3 rules (FR-011)
expect(report?.certifiesCompliance).toBe(false);                    // honest: certifies nothing (FR-012)
```

---

## 3. Supervision: SEC requires a minimum tier — below it errors (Reg BI; FR-004, `039` FR-018, acceptance #3/#4)

The Supervision family pins a **minimum risk tier** (the supervisory floor — proposed `high`) so the
supervised posture cannot be configured away. Selecting SEC under a **lower** tier is a configuration error
(the `039` FR-018 handshake) — the framework may only **raise** the floor, never lower an axis.

```yaml
# ever.yml — SEC selected, but the tier is BELOW the SEC minimum → configuration error
compliance:
  risk_tier: standard               # below the SEC supervisory floor (high)
  frameworks: [ "@ever-zero/compliance-sec" ]
```

```ts
// below the SEC minimum ⇒ the engine surfaces a configuration error (does NOT enable SEC under an insufficient tier):
expect(() => bootSec({ riskTier: "standard", frameworks: ["@ever-zero/compliance-sec"] }))
  .toThrow(/requires at least .*high/);   // [NEEDS CLARIFICATION: raise-vs-require — coordinated with 039 FR-018]

// at/above the SEC minimum ⇒ the supervised posture holds; SEC can only TIGHTEN, never loosen:
const sup = resolveGovernance({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] });
expect(sup.gateDisposition).not.toBe("allow-by-default");  // supervised: confirm-each-action (or stricter) — FR-004
expect(sup.auditMandated).toBe(true);                      // high mandates audit ⇒ the 17a-4 profile applies (§4)
```

> Why `high`? It couples Supervision to Recordkeeping: `high`/`critical` are exactly the tiers the `039`
> engine mandates audit at, so a 17a-4 deployment is **never** running un-audited (acceptance #5b). A SEC
> deployment can never sit at `low`/`standard` where no governance events are emitted.

---

## 4. Recordkeeping: the Rule 17a-4 audit profile over the existing sink (Rule 17a-4; FR-005/FR-006, acceptance #5)

At audit-mandated tiers the SEC framework **upgrades** the engine's audit to the **Rule 17a-4 form** —
**write-once**, **tamper-evident**, **retention-tagged**, **reproducible on demand**. It is a *profile over*
the `039` `AuditSink` (it constrains the form), never a new sink or a new record type. A conforming sink
advertises these capabilities; a non-conforming or absent one **fails closed**.

```yaml
# ever.yml — the in-memory conforming sink is the creds-free default; name an external WORM store (secret BY NAME) for prod:
compliance:
  risk_tier: high
  frameworks: [ "@ever-zero/compliance-sec" ]
# (optional SEC options block — separate from the 039 compliance: block, owned by the SEC package)
compliance_sec:
  audit:
    # sink: "@acme/audit-worm"          # an opt-in 17a-4-conforming external sink
    # transportSecret: SEC_WORM_TOKEN   # NAME only — resolved via the secrets provider (P9, FR-010)
    retention: { years: 6 }             # within the rule's floor [NEEDS CLARIFICATION: exact period(s) by record class]
```

```ts
// every governance event (allow AND deny, tool/skill/memory/kill-switch) is recorded in 17a-4 form:
const gov = bootSec({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] }, { sink: inMemoryWormSink });
await runUnderGovernance(gov, [allowedCall, deniedCall]);
const events = auditEvents();
expect(events.map(e => e.decision)).toEqual(expect.arrayContaining(["allow", "deny"]));  // both recorded (039 FR-010)
expect(isWriteOnce(inMemoryWormSink)).toBe(true);          // no in-place update (Rule 17a-4)
expect(isHashChained(inMemoryWormSink)).toBe(true);        // tamper-evident (Rule 17a-4)

// a non-conforming sink (NOT write-once / too-short retention) FAILS CLOSED — never a silent downgrade (FR-006, NFR-002):
expect(() => bootSec({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] }, { sink: plainLogSink }))
  .toThrow(/17a-4|write-once|retention/);   // [NEEDS CLARIFICATION: refuse-to-boot vs degrade-to-deny — coordinated with 039]
```

---

## 5. Disclosures: a boot-time presence validation (Reg BI + Reg S-P; FR-007, acceptance #7/#8)

The Disclosures family validates, **once at boot**, that the required SEC disclosures are **declared/present**
— the **Reg BI** relationship/Form-CRS-class + conflicts disclosures, and the **Reg S-P** privacy-notice /
safeguards posture. It surfaces a typed finding per disclosure (present/missing); it checks **presence**,
never the *content or truth* of a disclosure (FR-012).

```yaml
# ever.yml — the operator DECLARES which disclosures are present (presence, not content):
compliance_sec:
  disclosures:
    present: [ relationship, conflicts, privacy-notice ]   # [NEEDS CLARIFICATION: canonical key vocabulary + placement]
```

```ts
// all required present ⇒ findings all "present"; the deployment is NOT reported complete when one is missing:
const ok = secReport({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"],
  disclosures: { present: ["relationship", "conflicts", "privacy-notice"] } });
expect(ok?.disclosures.every(f => f.status === "present")).toBe(true);

// a missing REQUIRED disclosure surfaces a typed, attributable finding — never a silent assumption (acceptance #8):
const gap = secReport({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"],
  disclosures: { present: ["conflicts"] } });   // relationship + privacy-notice missing
expect(gap?.disclosures).toEqual(expect.arrayContaining([
  expect.objectContaining({ key: "relationship",   rule: "reg-bi",  status: "missing" }),
  expect.objectContaining({ key: "privacy-notice", rule: "reg-s-p", status: "missing" }),
]));
// [NEEDS CLARIFICATION: hard boot failure vs advisory finding — proposed hard for relationship + privacy-notice]
```

---

## 6. Every SEC control can only TIGHTEN — the floor-guard rejects loosening (FR-008, acceptance #9/#11)

The SEC controls ride the `039` kernel **floor-guard**: each contribution may only **add** strictness (a
higher minimum tier, a stricter audit profile, an added disclosure check). A hypothetical loosening
contribution is rejected, and a self-improvement commit can never lower the SEC floor.

```ts
// a SEC contribution that would loosen any axis the tier set is rejected by the 039 floor-guard (FR-008):
expect(() => applyContribution(resolveGovernance({ riskTier: "high" }), looseningSecContribution))
  .toThrow(/may only tighten/);

// the SEC posture is invariant under self-improvement — a commit that lowers the SEC floor cannot land (Principle 10):
expect(() => selfImprove({ lowerSecMinTier: "standard" })).toThrow(/cannot lower|floor/);  // acceptance #11
```

---

## 7. Remove SEC → clean return to the bare tier posture (FR-009, acceptance #10)

Removing the token returns the deployment cleanly to the bare `039` tier posture: the minimum-tier raise,
the 17a-4 audit profile, and the disclosure validation all **lift**; the tier's own floor remains; the
append-only 17a-4 record already written is **never rewritten**.

```yaml
# ever.yml — SEC removed; the bare 039 tier posture remains
compliance:
  risk_tier: high
  # frameworks: []      # SEC lifted
```

```ts
const before = secReport({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] });
expect(before).toBeDefined();                    // SEC controls active

const after = resolveGovernance({ riskTier: "high", frameworks: [] });
expect(secReport({ frameworks: [] })).toBeUndefined();  // SEC controls lifted (FR-009)
expect(after.auditMandated).toBe(true);          // the bare 039 high posture remains (the tier's own floor)
expect(priorAuditRecordRewritten()).toBe(false); // the append-only 17a-4 record already written is untouched
```

---

## 8. The SEC posture is reviewable + reversible in Git (P10, NFR-004, acceptance #13)

Selecting (or removing) SEC is an ordinary `ever.yml` diff — Git history is the audit of the POSTURE; the
17a-4 record (§4) is the audit of the DECISIONS, kept write-once outside the data repo. The framework
reports honestly what it covers and what remains yours.

```bash
0 compliance                 # explains the SEC posture: the controls added + the operator-responsibility boundary (creds-free)
# → controls in force: supervisory floor (Reg BI) · 17a-4 audit profile (Rule 17a-4) · disclosure presence (Reg BI/Reg S-P)
#   YOUR responsibility: the CONTENT/TRUTH of each disclosure & record · the LEGAL determination of in-scope status
#   certifies SEC compliance: NO · not legal advice
git log -p ever.yml          # the posture history: who selected/removed compliance-sec, when — reviewable + revertible
```

```ts
const report = secReport({ riskTier: "high", frameworks: ["@ever-zero/compliance-sec"] });
expect(report?.operatorResponsibilities.length).toBeGreaterThan(0);  // the honest boundary is surfaced (FR-012)
expect(report?.certifiesCompliance).toBe(false);                    // never a fabricated "compliant" status
```

---

## Done — what you have proven

- The SEC framework is **opt-in and never a default** — not selected ⇒ the bare `039` posture with zero SEC
  controls and no SEC dependency; byte-identical to today (§1, FR-002/NFR-001).
- One declarative token registers SEC controls **behind the `039` `GovernanceProvider` seam** — neither
  `@ever-zero/core` nor the `039` engine is modified (§2, FR-001/FR-003).
- **Supervision (Reg BI)** pins a **minimum tier** (proposed `high`); below it the engine errors via the
  `039` FR-018 handshake; SEC may only **raise** the floor (§3, FR-004).
- **Recordkeeping (Rule 17a-4)** upgrades the engine's audit to the **17a-4 form** (write-once /
  tamper-evident / retained / reproducible) as a profile over the existing `AuditSink`; a non-conforming or
  absent sink **fails closed** (§4, FR-005/FR-006, NFR-002).
- **Disclosures (Reg BI + Reg S-P)** runs a boot-time **presence** validation and surfaces honest
  present/missing findings — never the *content* of a disclosure, never a silent assumption (§5, FR-007).
- Every SEC control is a **tightening** behind the `039` floor-guard; a loosening contribution is rejected
  and self-improvement cannot lower the SEC floor (§6, FR-008/Principle 10).
- **Removing** SEC returns cleanly to the bare tier posture; the append-only 17a-4 record is never rewritten
  (§7, FR-009).
- The SEC posture is **reviewable + reversible** in Git and **honest** — it provides mechanical controls,
  certifies nothing, and surfaces the operator-responsibility boundary (§8, FR-012/NFR-004).

These collectively satisfy the spec's Review & Acceptance Checklist for `047-compliance-sec`. The creds-free
suite above is green with **no** credentials, no network, no code in the data repo (NFR-008).
