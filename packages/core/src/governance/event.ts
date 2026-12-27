/**
 * @ever-zero/core · governance/event.ts — the attributable, append-only governance audit record + its
 * swappable sink (039-risk-tiers; native, generic phrasing). FR-010 (the audit record written at
 * audit-mandated tiers), FR-020 (the swappable sink destination), NFR-004 (attributable, append-only).
 *
 * VENDORED from the AUTHORITATIVE spec contract `docs/specs/039-risk-tiers/contracts/risk-tier.ts`
 * (the spec copy is authoritative). `GovernedCapability` mirrors the runtime gate's `PrimitiveAccess`
 * (027) but is DISTINCT: it ADDS a `kill-switch` kind and DROPS the skill disclosure `level` — the
 * runtime apply layer maps PrimitiveAccess ⇒ GovernedCapability (U3+), leaving 027 untouched
 * (additive). PURE TYPES only: NO IO, NO vendor import (Constitution Principle 8).
 */

/** Which capability a governance event concerns — mirrors the gate's `PrimitiveAccess` (027). */
export type GovernedCapability =
  | { kind: "tool"; tool: string }
  | { kind: "skill"; skill: string }
  | { kind: "memory"; op: "read" | "write" | "update" | "delete"; path: string }
  | { kind: "kill-switch"; action: "engage" | "resume" };

/**
 * The attributable, append-only governance record written at audit-mandated tiers (FR-010,
 * NFR-004). Recorded for BOTH allow and deny outcomes.
 */
export interface GovernanceEvent {
  /** The acting agent/sub-agent (or a richer principal). */
  actor: string;
  capability: GovernedCapability;
  decision: "allow" | "deny";
  /** Attributable reason — e.g. the denial cause, the allow-rule, or "kill-switch engaged". */
  reason: string;
  at: string; // ISO timestamp (clock-injectable, mirroring 016's GateEventSink)
}

/**
 * The swappable destination for governance events (FR-010/020). A missing MANDATED sink fails
 * closed (Acceptance #9 / NFR-002); a write failure on a mandated tier is a governance failure,
 * never a silent drop. Concrete transports (external log / SIEM / signed store) are plugins/config.
 */
export interface AuditSink {
  write(event: GovernanceEvent): Promise<void>;
}
