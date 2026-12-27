# Phase 1 — Data Model: Risk tiers & governance engine

**Feature**: `039-risk-tiers` · **Spec**: ./spec.md · **Plan**: ./plan.md

The entities below are the spec's **Key Entities**, expressed as TS-ish interfaces (validator-agnostic,
described against Standard Schema; the project's default validator applies). They mirror the canonical
illustrative contract `./contracts/risk-tier.ts` and the validated `ever.yml` payload
`./contracts/compliance-config.schema.json` — those two files are authoritative; this page is the
prose companion. Everything here is description-only: nothing is executable, and the governance surface
is **declarative `ever.yml` data** the Agent may read and a reviewer may diff (Constitution P1 — never a
`ever.config.ts`). The runtime **decision** records (`GovernanceEvent`) are emitted to a swappable sink
and live OUTSIDE the data repo (the audit log is not a fact). Field notes cite the FR/NFR and the design / Constitution anchor each encodes.

> **Native phrasing.** All shapes are generic Ever Zero governance primitives. No external standard,
> runtime, regulator, or product is named (repo rules); a regulator name appears only inside the
> separate framework packages (`047-compliance-frameworks`).

> **Reused surfaces (NOT redefined here) — the engine SELECTS-and-TIGHTENS them, forks none:**
> - The five-mode permission model (`apps/cli/src/console/permission/modes.ts` — the `FiveModeGate`,
>   `PERMISSION_MODES`). This engine selects a DEFAULT over it (FR-004); it mints no mode.
> - The fail-closed primitive-access gate (`packages/runtime/src/agentic/gate.ts` — `clearGate` /
>   `ALLOW_ALL_GATE` / `denyAllGate`, gate-throw ⇒ deny). This engine SELECTS its disposition;
>   `critical` + the kill-switch reuse `denyAllGate` (FR-008/012/013).
> - The per-sub-agent scoped tool set (`apps/cli/src/console/agents/registry.ts` — `tools: string[]`,
>   `isToolInScope`). This engine makes its enforcement tier-conditional (FR-011), never granting.

---

## RiskTier — the single declarative knob (FR-001)

The four-value enum the operator sets in `ever.yml`. Ordered by strictness (`RISK_TIER_ORDER`); higher
is never looser. An unknown value is rejected at validation, never silently defaulted (FR-016).

```ts
type RiskTier = "low" | "standard" | "high" | "critical"; // ordered low < standard < high < critical (FR-009)
```

| Tier | Posture (the fixed mapping, FR-005/006/007/008) | Default when unset |
|---|---|---|
| `low` | **auto** — allow-by-default gate, permissive mode, broad tools, audit off | — |
| `standard` | **ask** — confirm each action, ask-gate, allow-rules may short-circuit | ✅ used when `compliance:` / `risk_tier` is absent (FR-002) |
| `high` | **ask + audit** — `standard` + mandatory audit + enforced least-privilege scoping | — |
| `critical` | **deny-by-default + audit + kill-switch** — only explicitly-allowed access runs | — |

**Validation rules.** Exactly one of the four (schema `enum`). Absent ⇒ resolves to `standard`
(FR-002). The order is total and the mapping MONOTONE: for any axis, `posture(low) ⊑ posture(standard)
⊑ posture(high) ⊑ posture(critical)` (FR-009, NFR-001). `compareRiskTier(a, b)` ranks two tiers by
strictness (the basis of every tighten-only check).

---

## CompliancePolicy — the `ever.yml` `compliance:` block (FR-001, NFR-006)

The declarative governance surface, on the IO-free on-ramp contract (`core/src/onramp/contract.ts`),
validated by `./contracts/compliance-config.schema.json`. Field names are snake_case to match the YAML.
All keys optional with safe defaults.

```ts
interface CompliancePolicy {
  risk_tier?: RiskTier;        // FR-001; absent ⇒ DEFAULT_RISK_TIER = "standard" (FR-002/016)
  kill_switch?: KillSwitchConfig; // the critical kill-switch control (FR-012)
  audit?: AuditConfig;         // the audit sink selection at high/critical (FR-010/020) — schema-side
  frameworks?: unknown;        // RESERVED, opaque pass-through — owned by 047 (FR-017); not interpreted here
}

interface KillSwitchConfig { engaged?: boolean; transportSecret?: string; } // FR-012/020 (secret by NAME)
interface AuditConfig { sink?: string; transportSecret?: string; }          // FR-010/020 (sink + secret by NAME)
```

**Validation rules.** `additionalProperties: false` (unknown governance keys rejected — fail-closed,
NFR-002). An invalid `risk_tier` is rejected (FR-016). `frameworks` is opaque here — its values +
semantics are owned by `047` (FR-017); this engine does not interpret it. `transportSecret` / `audit.sink`
+ its `transportSecret` are referenced by name, never inline (P9, FR-020). A `high`/`critical` tier with
no resolvable audit sink fails closed (Acceptance #9, NFR-002).

---

## GovernancePosture — the resolved, coordinated posture (FR-004, the engine's output)

The typed bundle `GovernanceProvider.resolve(tier, ctx)` produces from the fixed `TIER_POSTURE` table.
The EXISTING gate + five-mode permission model + sub-agent tool scope CONSUME it (FR-019) — it is **not**
a parallel enforcement path. Produced ONCE at boot (FR-015, NFR-007).

```ts
interface GovernancePosture {
  tier: RiskTier;
  permissionModeDefault: PermissionModeDefault; // DEFAULT for the five-mode model; per-session change STRICTER-only (FR-004)
  gateDisposition: GateDisposition;             // the disposition the EXISTING gate runs in (FR-005/006/013)
  auditMandated: boolean;                       // high + critical (FR-010)
  toolScopeEnforced: boolean;                   // high + critical (FR-011)
  killSwitchEnabled: boolean;                   // critical only (FR-012)
}

type PermissionModeDefault = "plan" | "read-only" | "accept-edits" | "prompt" | "bypass"; // axis owned by 006
```

**Validation rules.** Deterministic: the same tier yields the same posture (a fixed table over the enum;
pure, no I/O). Every field is at least as strict as the next-lower tier's (FR-009 / `assertTierMonotone`).
The permission-mode default and the gate disposition are engine-owned, not operator-chosen — an operator
cannot point `critical` at a laxer mode/disposition (FR-004/014). ABSOLUTE FLOOR (NFR-001): no posture
yields "no gate" — `allow-by-default` still runs the gate, it only relaxes the decision default.

---

## GateDisposition — the tier-selected mode of the EXISTING gate (FR-005/006/013)

```ts
type GateDisposition =
  | "allow-by-default"  // low — permissive; unlisted access clears (subject to the floor)
  | "ask"               // standard / high — confirm each consequential access (allow-rules may short-circuit)
  | "deny-by-default";  // critical — only explicitly-allowed access runs; an unlisted access DEGRADES
```

A SELECTION over the `016`/`027` fail-closed gate (`clearGate`), NOT a new gate — there is deliberately
**no** "no-gate" member (the absolute floor is unrepresentable, NFR-001). `deny-by-default` (`critical`)
reuses the existing `denyAllGate` primitive (whose documented use lists "kill-switches").

**Validation rules.** A denied access at `deny-by-default` MUST **degrade** (the run proceeds without the
capability, attributably) — never crash, never bypass (FR-013; the existing fail-closed behavior). Gate
membership of a tool scope is necessary but not sufficient — the gate decision is authoritative (spec
Edge case).

---

## The TIER_POSTURE mapping + monotonicity (FR-005/006/007/008/009)

The fixed, monotonic table the engine resolves through, guarded by `assertTierMonotone` (the
`016-policy-gate` `assertMonotone` precedent). The permission-mode defaults are **proposed** (the exact
map is an open item — see Clarifications). A higher tier is never laxer on any axis.

| Axis | `low` | `standard` | `high` | `critical` | Monotone direction |
|---|---|---|---|---|---|
| permission-mode default (proposed) | `accept-edits` | `prompt` | `prompt` | `read-only` | stricter ↑ |
| gate disposition | `allow-by-default` | `ask` | `ask` | `deny-by-default` | stricter ↑ |
| audit mandated | false | false | **true** | **true** | ratchets on ↑ |
| tool-scope enforced | false | false | **true** | **true** | ratchets on ↑ |
| kill-switch enabled | false | false | false | **true** | ratchets on ↑ |

**Validation rules.** For every axis, the value at a higher tier is ⊒ the value at a lower tier (FR-009).
A boolean axis, once `true`, stays `true` for stricter tiers; the gate disposition follows
`allow-by-default < ask < deny-by-default`. `assertTierMonotone(TIER_POSTURE)` MUST hold — it guards
against an edit that makes `high` laxer than `standard`.

---

## GovernanceProvider — the swappable seam (FR-019, P8)

```ts
interface GovernanceContext {
  auditSink?: AuditSink;                          // absent on a mandated-audit tier ⇒ fail closed (Acceptance #9)
  resolveSecret?(name: string): Promise<string | undefined>; // named-secret resolver (P9)
}

interface GovernanceProvider {
  /** Map a declared tier to a GovernancePosture ONCE at boot (FR-015). Deterministic + pure. */
  resolve(tier: RiskTier, ctx: GovernanceContext): Promise<GovernancePosture> | GovernancePosture;
}
```

**Validation rules.** `resolve` is total + deterministic + boot-time (FR-015, NFR-007). The posture it
returns is CONSUMED by the existing gate/permission model/tool scope — never a second enforcement path
(FR-019). A `047` framework MAY contribute tier-conditional controls behind this seam but may only
TIGHTEN the resulting posture (the floor, FR-014/017).

---

## GovernedCapability & GovernanceEvent & AuditSink — attributable record, swappable sink (FR-010/020, NFR-004)

At audit-mandated tiers (`high`/`critical`) every gate decision (allow AND deny), tool call,
skill-script execution, memory write, and kill-switch engagement is recorded. `GovernedCapability`
mirrors the gate's `PrimitiveAccess` (`027`).

```ts
type GovernedCapability =
  | { kind: "tool"; tool: string }
  | { kind: "skill"; skill: string }
  | { kind: "memory"; op: "read" | "write" | "update" | "delete"; path: string }
  | { kind: "kill-switch"; action: "engage" | "resume" };

interface GovernanceEvent {
  actor: string;                 // the acting agent/sub-agent (or a richer principal)
  capability: GovernedCapability;
  decision: "allow" | "deny";    // BOTH allow and deny are audited at mandated tiers (FR-010)
  reason: string;                // attributable: the denial cause, the allow-rule, or "kill-switch engaged"
  at: string;                    // ISO timestamp (clock-injectable, mirroring 016's GateEventSink)
}

interface AuditSink { write(event: GovernanceEvent): Promise<void>; }
```

**Validation rules.** When `auditMandated`, a governance decision MUST emit a `GovernanceEvent`; the
engine never silently drops one (FR-010, NFR-002 — "a traced signal, not a silent failure," the `016`
GateEvent discipline). A mandated-audit tier with no resolvable sink fails closed (Acceptance #9, NFR-002
— refuse-to-boot or degrade-to-deny). A runtime write failure on a mandated tier is a governance failure
(degrade/deny), never a silent drop (spec Edge case). The record is append-only and never silently
rewritten (NFR-004). Concrete sink transports (external log / SIEM / signed store) are plugins/config,
secrets by name (FR-020).

| Tier | auditMandated |
|---|---|
| `low` | false |
| `standard` | false |
| `high` | **true** |
| `critical` | **true** |

> `[NEEDS CLARIFICATION: refuse-to-boot vs degrade-to-deny on a missing mandated sink; the minimum
> attributable identity for `actor` when no authenticated principal exists (e.g. an anonymous render).]`

---

## Tool scope — tier-conditional least privilege over the EXISTING scoped set (FR-011, NFR-003)

The tier never grants tools. At `high`/`critical` (`toolScopeEnforced === true`) it ENFORCES the
per-sub-agent declared scope (`isToolInScope`) so a tool outside the declared set is unreachable; the
scope grants nothing it does not list and never bypasses the active mode or the gate. There is no new
config type — the declared scope is the EXISTING sub-agent `tools: string[]`; the posture flag turns its
enforcement on.

**Validation rules.** When enforced, the effective tool set is exactly `declared ∩ reachable` — the tier
can only SHRINK it, never add (FR-011, NFR-003). Scope membership does not override the gate (spec Edge
case). At `critical`, deny-by-default at the gate compounds the scope enforcement.

| Tier | toolScopeEnforced |
|---|---|
| `low` | false (declared set passes through) |
| `standard` | false |
| `high` | **true** |
| `critical` | **true** |

---

## KillSwitchConfig & KillSwitch — the `critical` fail-closed halt (FR-012)

```ts
interface KillSwitchConfig {
  engaged?: boolean;          // declarative engage; also toggled by `0 compliance kill`/`resume`
  transportSecret?: string;   // optional named-secret transport for an out-of-band engage signal (P9)
}

interface KillSwitch {
  engage(reason: string): Promise<void>; // flip the active gate to deny-everything for the env; audited
  resume(): Promise<void>;               // operator-facing clear (via `0 compliance resume`); audited
  isEngaged(): boolean;
}
```

**Validation rules.** Armed only at `critical` (`killSwitchEnabled`, FR-012). It flips the active gate to
the existing `denyAllGate` for the environment — WITHOUT a code change / redeploy (FR-012). Once engaged,
no NEW access clears (fail-closed); `engage`/`resume` are recorded as `GovernanceEvent`s (capability
`{ kind: "kill-switch", action }`). `[NEEDS CLARIFICATION: in-flight already-cleared capability on
engage — abandon vs let-complete; only NEW clearances are denied.]`

---

## Boundary entities documented but NOT modeled as config here

These appear in the spec as prose / `[NEEDS CLARIFICATION]` / out-of-scope and are deliberately NOT
config types in the canonical contract:

- **Per-route / per-sub-agent override precedence** — the spec's Edge case: a sub-agent may be stricter,
  never laxer. The proposed rule is **most-restrictive-wins** (`compareRiskTier` picks the stricter).
  `[NEEDS CLARIFICATION: exact repo-tier vs override precedence.]` Not an `ever.yml` field in v1.
- **Compliance-framework registry** (FR-017) — owned by `047-compliance-frameworks`. The engine exposes
  the seam and the opaque `frameworks` pass-through; `047` defines the registry, the package values, and
  the minimum-tier handshake (FR-018). Not defined here.
- **Segregation of Duties (SOD)** — DEFERRED. Only the `risk_tier → permission-mode/gate/scope`
  mapping ships now. The seam is shaped so SOD can be added additively later; no SOD config/type is
  introduced in this feature.

---

## Relationships

```
ever.yml compliance: ── parsed by host/kernel select ──▶ CompliancePolicy { risk_tier?, kill_switch?, audit?, frameworks?(→047) }
   CompliancePolicy ── GovernanceProvider.resolve(tier, ctx) [pure, boot-time, FR-015] ──▶ GovernancePosture
      GovernancePosture { tier, permissionModeDefault, gateDisposition, auditMandated, toolScopeEnforced, killSwitchEnabled }  (TIER_POSTURE, monotone — FR-009)
      permissionModeDefault ─is a default for→ the EXISTING five-mode FiveModeGate (per-session change STRICTER-only)
      gateDisposition ─selects the mode of→ the EXISTING fail-closed gate (clearGate / denyAllGate)  — NOT a new gate (FR-019, NFR-001)
      toolScopeEnforced ─turns on→ the EXISTING sub-agent scope enforcement (isToolInScope)  (narrow-only, P9 — FR-011)
      auditMandated ─requires→ a GovernanceEvent per decision (allow AND deny) ─▶ AuditSink.write (seam; concrete transports = plugins/config; secrets by name)
      killSwitchEnabled ─arms→ KillSwitch.engage() ─▶ flips the active gate to denyAllGate, audited, fail-closed (FR-012)
   frameworks (opaque) ─resolve via 047 to→ compliance-FRAMEWORK packages registered behind the seam  (tighten-only floor — FR-014/017; v1 ships exactly one)
Kernel floor-guard: any contribution (incl. a 047 framework) may only TIGHTEN; a loosening one is rejected (FR-014); self-improvement cannot lower it (FR-011 / Acceptance #11)
Policy history (the tier value itself) lives in Git (reviewable/reversible, P10) — DISTINCT from the decision audit log (the AuditSink)
```
