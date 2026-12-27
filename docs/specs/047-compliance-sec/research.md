# Phase 0 — Research: Compliance framework — SEC (`@ever-zero/compliance-sec`)

**Feature**: `047-compliance-sec` · **Spec**: ./spec.md · **Plan**: ./plan.md

The decisions to lock before design, all grounded in the design (the
compliance row "risk-tier module maps to permission modes; the SEC framework ships as a separate
package"; compliance = risk tiers + **SEC only**, drop FINRA / Federal Reserve / CFPB as
built-ins but keep the mechanism extensible so anyone can add them as data; the risk-tier ENGINE is core and
compliance FRAMEWORKS are separate opt-in PACKAGES;
defer full SOD + ship the `risk_tier → permission-mode/gate/scope` mapping, the shipped package
set includes `@ever-zero/compliance-sec`) and the **Constitution** (Principle 6 — the policy gate runs before
anything executes; Principle 9 — opt-in package selected by token in `ever.yml`, least privilege, secrets
by name; Principle 10 — reviewable/reversible/eval-gated; Principle 1 — declarative `ever.yml` data, never
code). Each entry is **Decision / Rationale / Alternatives considered**, citing the design /
principle / named SEC rule. The native risk-tier ENGINE this package builds on (`039-risk-tiers`) is
cited by its contract surface; anything not yet in the repo is **(proposed)**. Genuine gaps are logged as
`[NEEDS CLARIFICATION]`, not decided.

> **Integration framing (the ONE exception).** The U.S. **Securities and Exchange
> Commission (SEC)** is a regulator, so it is named directly — but framed
> strictly as an external regulatory framework Ever Zero **integrates** by encoding its **published rule text**
> (**Reg BI**, **Reg S-P**, **Rule 17a-4**) as declarative control data. The SEC's name, and the named
> rules, appear ONLY inside this package, its spec/docs/README. The generic governance ENGINE (`039`)
> names no regulator; this package never edits or names anything in the core (NFR-006). The package
> provides mechanical controls — it never claims to *be* SEC-compliant for the operator and never
> substitutes for counsel (FR-012).

---

## D1 — A framework PACKAGE that registers controls behind the `039` seam — it mints no primitive

**Decision.** `@ever-zero/compliance-sec` ships as a separate, opt-in package under `packages/plugins/` that
**registers SEC-specific, tier-conditional controls behind the `039-risk-tiers` `GovernanceProvider`
seam**. It introduces **no** new governance primitive, no second gate, and no parallel enforcement path:
it contributes to the posture the engine already resolves, and the existing fail-closed policy gate, the
five-mode permission model, the sub-agent tool scope, and the swappable `AuditSink` remain the only
enforcement surfaces. Selection is by a `frameworks` token on the `compliance:` block in `ever.yml`,
resolved once at boot through the kernel's typed lifecycle.

**Rationale.** The design: "the risk-tier ENGINE is core; compliance
FRAMEWORKS are SEPARATE opt-in PACKAGES." `039` FR-017 already reserves the `frameworks` field and defines
the `GovernanceProvider` seam frameworks register behind, and `039`'s schema examples already list
`@ever-zero/compliance-sec` as the worked case. This is the established plugin/extension-point pattern (P8/P9):
the engine owns the seam, a framework registers against it, selection is by name in `ever.yml`. Keeping the
SEC rule data in a package (never in the core) keeps `@ever-zero/core` and the `039` engine OSS-clean and
regulator-agnostic.

**Alternatives considered.** (a) Embed SEC controls in the `039` engine — rejected; the design forbids it and it
would couple the core to a specific regulator (and contradicts `039` FR-017, which names no regulator).
(b) Ship SEC as pure data files with no package boundary — rejected; a framework must *contribute
validators/controls behind a seam* (a tier-minimum handshake, an audit-profile constraint, a boot-time
disclosure validation), so a package + a registration is the right unit (the *rules* it carries are still
declarative data, P1). (c) A brand-new "compliance gate" primitive — rejected; NFR-003/NFR-005 and `039`
FR-019 — a second choke point would create a divergent bypass surface.

---

## D2 — `047` IS the registry's first member; it supersedes a separate "frameworks registry" feature

**Decision.** Ever Zero ships the compliance-framework registry as **exactly one package now — this SEC
package** — and the "registry" is simply the (extensible) *set* of such opt-in framework packages selected
behind the `039` seam, **not** a separate component or feature. `047-compliance-sec` therefore supersedes
the forward-reference in the `039` spec/data-model/contracts to a generic `047-compliance-frameworks`
"registry" feature: there is no separate registry component to build; a future framework is a future
package selected the same way. `compliance-sec` MUST behave as **one citizen of many** (never assume
exclusivity) and MUST name no regulator other than the SEC.

**Rationale.** The design: "v1 ships exactly one framework package …
the shipped set includes `@ever-zero/compliance-sec`," and the design: "compliance = risk tiers + SEC only … keep
the mechanism extensible." The `039` engine already provides everything a registry would: a kernel
floor-guard (tighten-only), a `frameworks` selection field, the minimum-tier handshake (FR-018), and the
`GovernanceProvider` seam. A separate registry component would be redundant machinery; the extensibility is
the seam + the selection, not a new module. (The `039` spec's `047-compliance-frameworks` label predates
this consolidation; this spec's CON-002 records the supersession.)

**Alternatives considered.** (a) Build a standalone `compliance-frameworks` registry feature plus a
separate SEC package — rejected; it adds a component the `039` seam already obviates and contradicts
"ships as exactly one package now." (b) Make `compliance-sec` assume it is the sole framework (skip the
floor-guard union semantics) — rejected; the registry is extensible (FR-011), so the package must compose
correctly as one of several (the engine sees only tightening contributions ⇒ the union of denials applies).

---

## D3 — Three SEC families, each binding to a control the engine already owns

**Decision.** Group the SEC controls into exactly three families, each contributing to **one** axis the
`039` engine already owns — never a new mechanism:

| Family | SEC anchor | Binds to (the `039` control it tightens) |
|---|---|---|
| **Supervision** | Reg BI / Exchange Act §15(b)(4)(E) supervisory duty | a **minimum `RiskTier`** + the supervised permission-mode default / gate disposition (`039` FR-004/FR-018) |
| **Recordkeeping** | **Rule 17a-4** (WORM books-and-records) | a **profile over the `GovernanceEvent`/`AuditSink`** (write-once, tamper-evident, retention-tagged, reproducible) (`039` FR-010/NFR-004) |
| **Disclosures** | Reg BI disclosure obligation + **Reg S-P** privacy/safeguards | a **boot-time validation** that required disclosures are *declared/present* (the relationship/Form-CRS-class + conflicts disclosure; the privacy-notice/safeguards posture) |

Each family is a **tightening** contribution behind the engine's floor-guard (raise a minimum tier,
constrain the audit form, add a presence check) — never a loosening of any axis the tier set.

**Rationale.** This is the spec's own structure (Summary; FR-004/FR-005/FR-006/FR-007) and it keeps the
package honest about the `039` boundary: supervision is the tier→mode/gate mapping that already ships; recordkeeping constrains the *form* of records the engine already writes at
audit-mandated tiers (it does not replace the audit); disclosures is a boot-time validation, not a runtime
gate. Each maps one published SEC rule onto one existing engine control, so a reviewer can trace a control
to a rule and to the seam it rides.

**Alternatives considered.** (a) One monolithic "SEC control" — rejected; it would obscure the rule→control
trace and make the honest-coverage report (FR-012) muddy. (b) Add SOD-style maker/checker roles for
supervision — rejected; full SOD is deferred with `039`; the supervised posture uses the
tier→mode/gate/scope mapping that ships now. (c) A runtime disclosure *gate* on every response — rejected
for v1; the spec scopes disclosures to a boot-time presence validation (FR-007), not per-request content
inspection (the *content/truth* of a disclosure is the operator's responsibility, FR-012).

---

## D4 — Supervision = require a minimum tier (the `039` FR-018 handshake), raise-only

**Decision.** The Supervision family declares a **minimum required `RiskTier`** (the supervisory floor) and
uses the `039` minimum-tier handshake: when the active `risk_tier` is **below** the SEC minimum, the engine
surfaces a **configuration error** (`039` FR-018) rather than enabling SEC under an insufficient tier. The
SEC supervised posture is then exactly the engine's posture **at or above** that floor — confirm-each-action
(or stricter) permission-mode default and consequential capabilities clearing the policy gate with
attribution. The framework may only **raise** the floor; it can never set an axis laxer than the tier set.
The **proposed** minimum is `high` (the lowest tier the engine mandates audit at — so a 17a-4 deployment is
never running un-audited, FR-005 interplay / Acceptance #5b).

**Rationale.** Reg BI / the Exchange Act supervisory duty require a supervised posture that cannot be
configured away; the cleanest mechanical expression is a tier floor (`039` FR-014/FR-018) rather than a new
permission concept. Pinning the minimum at `high` couples supervision to recordkeeping: `high`/`critical`
are exactly the tiers the engine mandates audit at (`039` `TIER_POSTURE`), so requiring `≥ high` guarantees
the 17a-4 audit profile is only ever requested where governance events are actually emitted (Acceptance
#5b; closes the "audit profile at a non-auditing tier" gap).

**Open — `[NEEDS CLARIFICATION]`.** Whether `compliance-sec` may **raise** the effective tier to its
minimum automatically, or only **require** it and error when below — inherits `039`'s identical open item
(`039` FR-018 / Acceptance #14). Recorded; routed to Governance. (The exact minimum value `high` is
proposed; confirm whether SEC ever permits `standard` for a non-retail/limited surface — see D8 scope.)

**Alternatives considered.** (a) Mint a SEC-specific "supervised" permission mode — rejected; NFR-003/`039`
FR-019 — duplicates the five-mode model; the design says tiers "map to" the existing modes. (b) A
minimum of `critical` always — rejected; over-restrictive for many supervised-but-not-incident postures;
`critical` (deny-by-default + kill-switch) is an operator escalation, not a baseline supervisory floor. (c)
Silently raise the tier — kept as a candidate but blocked on the open item (raising governance silently
surprises the operator; `039` D13 reached the same hold).

---

## D5 — Recordkeeping = a 17a-4 *profile* over the existing `AuditSink`, never a new sink

**Decision.** The Recordkeeping family contributes a **Rule 17a-4 audit profile** — a set of **form
requirements** the engine's already-written `GovernanceEvent`s and the configured `AuditSink` MUST satisfy
at audit-mandated tiers: **write-once** (no in-place update), **tamper-evident** (e.g. hash-chained /
monotonically sequence-numbered), **retention-tagged** for the rule's retention period, and **reproducible
on demand**. The profile is a *constraint over* the `039` audit, expressed as a capability handshake the
sink must satisfy (`AuditSink` advertises whether it is write-once / tamper-evident / its retention
window); the framework MUST NOT replace the engine's audit nor ship its own sink transport. The conforming
sink is a swappable transport (plugin/config, named-secret), owned elsewhere.

**Rationale.** Rule 17a-4 governs the *form* of books-and-records (WORM, retention, reproducibility), which
maps onto the *form* of the engine's `GovernanceEvent` stream, not a new record type. `039` already makes
audit mandatory at `high`/`critical` through a swappable `AuditSink` (`039` FR-010/NFR-004) and already
treats a missing/failing mandated sink as fail-closed (`039` NFR-002); the SEC profile *tightens* that
contract (a generic stricter audit becomes a 17a-4 audit) without forking it. Keeping the sink a seam (P8)
and the transport secrets by name (P9) keeps the default OSS-clean while a regulated deployment plugs in a
WORM/archive store.

**Open — `[NEEDS CLARIFICATION]`.** The concrete 17a-4 **retention window(s)** the profile tags records
with (the rule distinguishes periods by record class) — the spec fixes the *requirement* (retention-tagged,
reproducible), the exact periods + whether they are operator-configurable within the rule's floor are
deferred to the contracts. Recorded.

**Alternatives considered.** (a) Ship a concrete WORM sink in this package — rejected; the spec scopes the
sink transport out (Out of Scope; the framework defines the *profile*, not the store) and a bundled sink
would couple the package to one vendor (NFR-006). (b) Define a new SEC-only record type — rejected; the
17a-4 obligation is over the records the engine already emits; a parallel record stream would split the
audit trail. (c) Best-effort/advisory retention — rejected; NFR-002 — a too-short retention window is a
*non-conforming* sink (fail closed), not an acceptable downgrade.

---

## D6 — Audit-form fail-closed: a non-conforming or absent 17a-4 sink refuses the obligated deployment

**Decision.** When the configured `AuditSink` cannot satisfy the 17a-4 profile (it cannot guarantee
write-once / tamper-evidence / the required retention) — or is absent on an obligated deployment — the
framework **fails closed** at boot: it MUST NOT silently downgrade to a non-conforming sink, MUST NOT run a
17a-4-obligated deployment with a sink that cannot meet the form, and MUST treat a too-short retention
window as a non-conforming sink. This inherits and tightens `039` NFR-002 (a missing mandated sink already
fails closed there).

**Rationale.** NFR-002 + Principle 6. The whole point of a 17a-4 obligation is that records are kept in the
mandated form; an unrecordable-in-form decision is a governance failure, not a pass. `039` already refuses a
mandated-audit tier with no resolvable sink; the SEC profile extends "resolvable" to "resolvable **and
17a-4-conforming**."

**Open — `[NEEDS CLARIFICATION]`.** Whether a non-conforming/absent 17a-4 sink **refuses to boot** or
**degrades to the engine's deny posture** — coordinated with `039`'s identical missing-mandated-sink open
item (`039` D6 / Acceptance #9). Recorded; routed to Governance.

**Alternatives considered.** (a) Warn-and-continue on a non-conforming sink — rejected; that silently runs
a 17a-4-obligated deployment out of form. (b) Buffer in memory until a conforming sink appears — rejected;
unbounded buffering hides a governance failure and risks record loss (mirrors `039` D6).

---

## D7 — Disclosures = a boot-time presence validation (declared/present), honest findings

**Decision.** The Disclosures family runs a **boot-time disclosure validation** that confirms the required
SEC disclosures are **declared/present** and surfaces a typed, attributable finding per required disclosure
(which disclosure, which rule, present/missing). The required set (the canonical vocabulary): the **Reg BI
relationship / Form-CRS-class disclosure** and the **conflicts disclosure**, plus the **Reg S-P
privacy-notice / safeguards posture**. The validation checks *presence/declaration*, never the *content or
truth* of a disclosure (FR-012). A finding is never a silent assumption of compliance.

**Rationale.** Reg BI's disclosure obligation and Reg S-P's privacy/safeguards rule require that specific
disclosures exist; a boot-time presence validation is the mechanical, honest control (Principle 5 spirit) —
it makes the gap visible (a missing disclosure is a reviewable finding) without overreaching into
content/legal judgement (which is the operator's, FR-012). Running it once at boot (not per request) keeps
it off the hot path (NFR-007).

**Open — `[NEEDS CLARIFICATION]`.** (i) Whether a missing required disclosure is a **hard boot failure** or
a **recorded advisory finding** — proposed **hard** for the relationship/Form-CRS-class disclosure and the
Reg S-P privacy notice, **advisory** for softer items; routed to Governance. (ii) The **canonical declared-
disclosure vocabulary** (which disclosure keys the validation recognizes) and **where** the operator
declares disclosure presence in `ever.yml` — proposed a `disclosures` map on the SEC options block
(deferred to the contracts). Recorded.

**Alternatives considered.** (a) A per-response runtime disclosure gate — rejected for v1; out of scope
(the spec scopes disclosures to presence validation; content inspection is the operator's). (b) Author /
generate disclosure text — rejected; FR-012 forbids fabricating a disclosure; the framework validates
presence, it never writes the disclosure. (c) Infer required disclosures from context — rejected; the
framework governs by *selection/declaration*, not by guessing whether a surface is retail (D8).

---

## D8 — Govern by selection, not by inferred context (deployment-wide for v1)

**Decision.** The SEC framework applies its controls **by selection** (the operator opting in via
`ever.yml`), **not** by inferring whether a given surface is a retail/regulated context. When selected, it
applies its controls **deployment-wide** and does **not** silently no-op based on a guessed context. Whether
a given surface is in SEC scope is the **operator's declaration**, not the framework's inference (and the
*legal* determination of applicability is the operator's + counsel's, FR-012).

**Rationale.** FR-012 / Edge case + honest-seams. Guessing "is this retail?" would be exactly the kind of
unfounded inference Principle 5 forbids, and a framework that silently disables itself based on a guess is a
governance hazard. Selection is the explicit, reviewable signal; the floor is then unconditional within the
deployment.

**Open — `[NEEDS CLARIFICATION]`.** Whether SEC scope can be **narrowed per-route / per-sub-agent** (a
sub-surface marked in/out of SEC scope) or applies **deployment-wide** — proposed **deployment-wide for
v1**, per-scope deferred. (Composes with `039`'s tighten-only `TierOverride`: a per-scope SEC narrowing
could only ever *add* strictness, never carve a surface *out* of the supervised floor below the site tier.)
Recorded.

**Alternatives considered.** (a) Auto-detect retail context and scope controls to it — rejected; an
inferred scope is unfounded (Principle 5) and a silent no-op is a governance hazard. (b) Per-route SEC
scoping in v1 — deferred; v1 is deployment-wide; per-scope (tighten-only, via the `039` override
mechanism) is a later additive option.

---

## D9 — Floor invariance: every SEC control is a tightening; self-improvement can't lower it

**Decision.** Every SEC contribution (the minimum tier, the 17a-4 audit profile, each disclosure check) is
a **tightening** behind the `039` kernel **floor-guard**: it may only **add** strictness; a hypothetical SEC
contribution that would loosen any axis the tier set MUST be rejected by the floor-guard (`039` FR-014), and
a **self-improvement** commit MUST NOT lower the SEC floor (Principle 10; `039` Acceptance #11). The SEC
posture is invariant under self-improvement.

**Rationale.** `039` FR-014 makes the tier a kernel-enforced floor that contributions may only tighten;
the SEC controls ride that guarantee. A governance floor a plugin or a self-improvement commit could
quietly lower would defeat the entire purpose of opting into SEC. Enforcement lives in the kernel's
floor-guard at the resolve/register phase (off the hot path), exactly where `039` enforces it — the SEC
package adds no new enforcement, it relies on the engine's.

**Alternatives considered.** (a) Trust the SEC package to self-police direction — rejected; a regulatory
floor must be mechanically enforced by the kernel, not advisory. (b) A SEC-specific floor-guard — rejected;
NFR-003/NFR-005 — the `039` floor-guard already enforces tighten-only for all contributions; a second one
would be redundant and divergent.

---

## Declarative `ever.yml` selection + options; secrets by name; reversible removal

**Decision.** The framework is selected and configured **declaratively** in `ever.yml`: a `compliance-sec`
token in the `compliance.frameworks` list, plus an optional SEC options block (the audit-profile knobs, the
declared disclosure set, the recordkeeping-transport name) carried on the on-ramp contract and validated by
this feature's schema. Any recordkeeping/archive/attestation transport **secret** is referenced **by name**
(a blank/whitespace value is treated as absent and fails loud, FR-010). **Removing** the token returns the
deployment cleanly to the bare `039` tier posture (the minimum-tier raise, the audit profile, and the
disclosure validation all lift; the tier's own floor remains; the append-only 17a-4 record already written
is never rewritten — FR-009).

**Rationale.** Principle 1 ("Configuration MUST be declarative YAML, never an `ever.config.ts`") + Principle
9 (secrets by name) + Principle 10 (reviewable/reversible). This mirrors the `039` `compliance:` block and
the placement-policy/`039` precedent (a declarative `ever.yml` opt-in that is "the SELECTION surface only";
the kernel never opens `ever.yml` itself, it receives a `DeclarativeSelection`). Reversible removal is the
`039` Edge case "a framework is enabled but later removed — the engine returns cleanly to the bare tier
posture."

**Alternatives considered.** (a) A SEC config module in code — rejected; violates P1. (b) Inline a WORM
endpoint URL/credential — rejected; P9/FR-010 — secrets are names only. (c) Make removal leave residual
controls — rejected; FR-009 requires a clean return to the bare posture (additive + reversible).

---

## D11 — No SEC edge in the core; SEC rule data lives only in the package

**Decision.** **No SEC-specific type, rule constant, or audit-profile shape may cross `@ever-zero/core`'s or the
`039` engine's seams.** All SEC rule data (the Reg BI / Reg S-P / Rule 17a-4 control definitions) and the
SEC control shapes live **only** inside `packages/plugins/compliance-sec`. The core and the `039` engine
MUST NOT depend on this package; they see only the generic `GovernanceProvider` contribution shape. The
package depends on `@ever-zero/core`, `@ever-zero/plugin`, and the `039` governance-seam **types only**.

**Rationale.** NFR-006 (mirrors `043` NFR-005) + Principle 8 (modularity-first). The whole point of the
registry pattern is that a regulator's specifics are confined to its package; a SEC type leaking into the
core would re-couple the engine to a regulator (the exact thing forbids). It also keeps the package
independently shippable/removable and lets future frameworks follow the identical boundary.

**Alternatives considered.** (a) Add a `sec` field to the core `compliance:` contract — rejected; NFR-006 —
the core stays regulator-agnostic; SEC options live on the SEC package's own validated block. (b) Export SEC
constants from `@ever-zero/core` for reuse — rejected; that is a vendor edge in the core; reuse happens through
the generic seam, not a SEC-named export.

---

## D12 — Honest coverage: mechanical controls only, never a compliance certification

**Decision.** The package reports **honestly** what it does and does not cover. It provides **mechanical
controls** (the supervised-posture raise, 17a-4-*form* recordkeeping, disclosure-*presence* validation) and
a **SEC posture report** that lists the controls it added AND the boundary — the controls that remain the
operator's responsibility (the *content/truth* of a disclosure or a record, the *legal determination* of
in-scope status). It MUST NOT claim to certify SEC compliance, substitute for counsel, or fabricate a
disclosure / a record / a "compliant" status.

**Rationale.** Honest-seams + Principle 5 spirit + Principle 10 reviewability. Compliance is a legal
determination; a tool that implied certification would be both dishonest and dangerous. The defensible,
truthful posture is "here are the mechanical controls in force; here is what is still yours" — which is also
what makes the posture *reviewable* (NFR-004). The README states the same boundary (CON-001).

**Alternatives considered.** (a) A green "SEC-compliant" badge/status — rejected; FR-012 — fabricates a
status the framework cannot certify. (b) Stay silent on the operator-responsibility boundary — rejected;
Principle 5 — a silent gap misleads; the boundary must be surfaced.

---

## Open clarifications (seven genuine gaps — routed to Governance, not decided)

1. **SEC minimum-tier raise vs require** — may `compliance-sec` raise the effective `risk_tier` to its
   supervisory minimum automatically, or only require it and error when below (D4 / FR-004 / inherits `039`
   FR-018 / `039` Acceptance #14).
2. **17a-4-sink-unavailable behavior** — refuse-to-boot vs degrade-to-the-engine's-deny-posture when a
   17a-4-conforming sink is absent/non-conforming on an obligated deployment (D6 / FR-006 / NFR-002,
   coordinated with `039`'s missing-mandated-sink open item).
3. **Missing-disclosure severity** — hard boot failure vs recorded advisory finding; proposed **hard** for
   the relationship/Form-CRS-class disclosure + the Reg S-P privacy notice, **advisory** for softer items
   (D7 / FR-007 / Acceptance #8).
4. **SEC scope granularity** — per-route/per-sub-agent narrowing vs deployment-wide; proposed
   **deployment-wide for v1**, per-scope (tighten-only via the `039` override) deferred (D8 / Edge case).
5. **17a-4 retention window(s)** — the concrete retention period(s) the profile tags records with (the rule
   distinguishes periods by record class) + whether they are operator-configurable within the rule's floor
   (D5 / FR-005).
6. **Declared-disclosure vocabulary + placement** — the canonical disclosure keys the validation recognizes
   (Reg BI relationship/conflicts + Reg S-P privacy/safeguards) and where the operator declares disclosure
   presence in `ever.yml` (D7 / FR-007 — deferred to the contracts).
7. **Minimum attributable identity on a 17a-4 record** — the minimum `actor` identity when no authenticated
   principal exists; the 17a-4 form requires attribution, so the engine's chosen actor identity must be at
   least record-attributable (inherits `039`'s same open item, `039` D5 / FR-010).

---

## Implementation status & known gaps / follow-ups (recorded; nothing shipped yet)

- **The framework package is new (proposed).** No `@ever-zero/compliance-sec` package, SEC control contribution,
  17a-4 audit profile, or disclosure validation exists in the repo today. This feature proposes them as a
  new opt-in package under `packages/plugins/compliance-sec/` that registers behind the **`039`**
  `GovernanceProvider` seam. Nothing existing is removed (NFR-005).
- **The engine it builds on (`039`) is itself proposed.** `039-risk-tiers` proposes the `GovernanceProvider`
  seam, `GovernancePosture`, `TIER_POSTURE`, the kernel floor-guard, `GovernanceEvent`/`AuditSink`, the
  minimum-tier handshake (FR-018), and the kill-switch — all of which this package CONSUMES (CON-002). This
  package adds **no** engine primitive; it depends on `039`'s seam types only (NFR-006).
- **The SEC rule encoding is the package's own data.** Reg BI / Reg S-P / Rule 17a-4 are encoded as
  declarative control data inside the package (the only place SEC data lives, NFR-006); the *rules* are
  data (P1), the package is the registration that contributes them behind the seam (D1).
- **Registry is the set of packages, not a component (D2).** `compliance-sec` is the first and only v1
  member; future frameworks are future packages selected the same way; this package names no other
  regulator (FR-011) and never assumes exclusivity. Seven open items (above) are routed to Governance before
  implementation — most inherit `039`'s identical open items (the engine and the framework resolve them
  together).
