/**
 * `Session` / `SessionFacet` — first-class, optionally-durable conversation lifecycle (035).
 * @ever-zero/core · packages/core/src/runtime/session.ts
 *
 * Role: sessions a runtime MAY own — created / resumed / closed — that can span more than one
 *   request/turn. A runtime declares whether its sessions are durable; per-turn `generate`/`stream`
 *   rides INSIDE a session via `Session.facet`.
 *
 * FR/CON: FR-005 (sessions as first-class lifecycle objects; `durable: boolean` declaration +
 *   open/resume/close), NFR-008 (lifecycle determinism — the seam owns lifecycle + durability
 *   declaration only).
 *
 * TODO(035 CL-2): durable-session contract depth — the seam declares lifecycle handles +
 *   `durable: boolean` ONLY; resume-token semantics, idempotency of interrupted work, and
 *   session-ownership/ACL are the RUNTIME's concern, not the seam's (working assumption;
 *   research.md CL-2).
 */

import type { AgentProvider } from "../agent/agent-provider.js";
import type { RuntimeHandle } from "./runtime-provider.js";

/**
 * A first-class, optionally-durable conversation that can span many turns; per-turn
 * `generate`/`stream` rides INSIDE it via `facet` (FR-005). `durable` declares whether the session
 * survives the process; the durable-resume protocol itself is the runtime's concern (CL-2).
 */
export interface Session {
  readonly id: string;
  /** Whether this session is durable (survives restarts). Declared, not assumed (FR-005). */
  readonly durable: boolean;
  /** The request-path facet scoped to this session (one render request === one turn). */
  readonly facet: AgentProvider;
  readonly conversation?: import("./conversation.js").ConversationControls;
}

/** Session management a runtime MAY own. Resume/ACL semantics are the runtime's (CL-2). */
export interface SessionFacet {
  openSession(h: RuntimeHandle, id?: string): Promise<Session>;
  resumeSession(h: RuntimeHandle, id: string): Promise<Session>;
  closeSession(s: Session): Promise<void>;
}
