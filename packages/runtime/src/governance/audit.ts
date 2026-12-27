/**
 * @ever-zero/runtime · governance/audit.ts — governance-event emission at audit-mandated tiers
 * (039-risk-tiers; native, generic phrasing). Acceptance #4/#9, FR-010, NFR-002/004/007.
 *
 * At `high`/`critical` (`posture.auditMandated`), emit an attributable `GovernanceEvent`
 * `{ actor, capability, decision, reason, at }` through the swappable `AuditSink` for EVERY gate
 * decision (allow AND deny), tool call, skill-script execution, and memory write. The runtime carries
 * the IO + the in-memory default sink (core stays IO-free). The runtime `PrimitiveAccess` (027) is
 * mapped to the contract `GovernedCapability` (drops the skill `level`; kill-switch events are added
 * by the kill-switch module) — `PrimitiveAccess` itself is untouched (additive).
 *
 * FAIL-CLOSED (NFR-002): a mandated tier with NO sink REFUSES to construct (`MandatedAuditError`) —
 * never a silent no-op; an audit-write FAILURE on a mandated tier PROPAGATES (a governance failure,
 * never a silent drop). At `low`/`standard` audit is OFF the path (NFR-007) — `record` is a no-op and
 * a missing sink is fine.
 *
 * @ever-zero/runtime double-quote house style. Additive.
 */

import type { AuditSink, GovernanceEvent, GovernancePosture, GovernedCapability } from "@ever-zero/core/governance";
import type { GateDecision, PolicyGate, PrimitiveAccess } from "../agentic/contracts.js";
import { clearGate } from "../agentic/gate.js";

/** A clock injection point (ISO timestamp) — mirrors 016's clock-injectable GateEventSink. */
export type Clock = () => string;

/** Construction options for {@link createAuditor}. */
export interface AuditorOptions {
  /** The swappable destination. REQUIRED at a mandated tier (else {@link MandatedAuditError}). */
  sink?: AuditSink;
  /** The acting principal recorded on every event (defaults to `"agent"`). */
  actor?: string;
  /** ISO-timestamp clock (defaults to `() => new Date().toISOString()`). */
  now?: Clock;
}

/** Raised when a mandated-audit tier (`high`/`critical`) is configured with NO audit sink (NFR-002). */
export class MandatedAuditError extends Error {
  readonly code = "mandated-audit-sink-missing" as const;
  constructor(tier: string) {
    super(
      `risk-tier '${tier}' mandates audit but no AuditSink is configured — refusing to proceed (fail-closed).`,
    );
    this.name = "MandatedAuditError";
  }
}

/** The emitter the runtime primitive-access path calls. At a non-mandated tier `record` is a no-op. */
export interface Auditor {
  /** Whether this tier mandates audit (`high`/`critical`). */
  readonly mandated: boolean;
  /** Emit a GovernanceEvent for one primitive access + its gate decision. */
  record(access: PrimitiveAccess, decision: GateDecision): Promise<void>;
  /** Emit an already-built GovernanceEvent (e.g. a kill-switch engagement). */
  emit(event: GovernanceEvent): Promise<void>;
}

/**
 * Map a runtime `PrimitiveAccess` (027) to the contract `GovernedCapability`. Drops the skill `level`
 * (the contract's capability omits it); a kill-switch capability is produced by the kill-switch
 * module, not here.
 */
export function primitiveToCapability(access: PrimitiveAccess): GovernedCapability {
  switch (access.kind) {
    case "tool":
      return { kind: "tool", tool: access.tool };
    case "skill":
      return { kind: "skill", skill: access.skill };
    case "memory":
      return { kind: "memory", op: access.op, path: access.path };
    default: {
      const _never: never = access;
      throw new Error(`unknown primitive access: ${String(_never)}`);
    }
  }
}

/** A zero-allocation no-op auditor for non-mandated tiers (`low`/`standard`) — audit off the path. */
const NOOP_AUDITOR: Auditor = {
  mandated: false,
  async record() {
    /* off the path (NFR-007) */
  },
  async emit() {
    /* off the path */
  },
};

/**
 * Build the auditor for a resolved posture. A mandated tier with no sink REFUSES (fail-closed); a
 * non-mandated tier returns a no-op auditor (ignores any sink — audit is off the path, NFR-007).
 */
export function createAuditor(posture: GovernancePosture, options: AuditorOptions = {}): Auditor {
  if (!posture.auditMandated) return NOOP_AUDITOR;

  const sink = options.sink;
  if (!sink) throw new MandatedAuditError(posture.tier);

  const actor = options.actor ?? "agent";
  const now: Clock = options.now ?? (() => new Date().toISOString());

  return {
    mandated: true,
    async record(access: PrimitiveAccess, decision: GateDecision): Promise<void> {
      const event: GovernanceEvent = {
        actor,
        capability: primitiveToCapability(access),
        decision: decision.allow ? "allow" : "deny",
        reason: decision.reason ?? (decision.allow ? "allowed" : "denied"),
        at: now(),
      };
      // A write failure on a mandated tier PROPAGATES — never a silent drop (NFR-002).
      await sink.write(event);
    },
    async emit(event: GovernanceEvent): Promise<void> {
      await sink.write(event);
    },
  };
}

/**
 * The audit EMIT HOOK on the primitive-access path (T044): clear the EXISTING gate for one access and,
 * at a mandated tier, emit a GovernanceEvent for the resulting decision (allow AND deny) through the
 * auditor. Additive — wraps `clearGate` (it never forks `gate.ts`); the gate's fail-closed contract
 * (a throw ⇒ DENY) is preserved. Returns the decision; the caller degrades on deny.
 *
 * At a non-mandated tier the auditor's `record` is a no-op (audit off the path, NFR-007). A mandated
 * write failure PROPAGATES (never a silent drop, NFR-002).
 */
export async function clearGateAudited(
  gate: PolicyGate | undefined,
  access: PrimitiveAccess,
  auditor: Auditor,
): Promise<GateDecision> {
  const decision = await clearGate(gate, access);
  await auditor.record(access, decision);
  return decision;
}

/** An in-memory append-only `AuditSink` — the creds-free default + a test/dev destination. */
export class InMemoryAuditSink implements AuditSink {
  readonly events: GovernanceEvent[] = [];
  async write(event: GovernanceEvent): Promise<void> {
    this.events.push(event);
  }
}
