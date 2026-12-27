/**
 * console/session/rewind — durable-session checkpoint + `/rewind` (T043, FR-023).
 *
 * A `Checkpoint { dataRepoRef, conversationRef }` captures the data-repo state AND the conversation
 * state together. `/rewind` rolls BOTH back together — not conversation-only (FR-023, §39).
 *
 * BOUNDARY: `/rewind` is session-local — it restores the working data repo + conversation. It MUST
 * NOT touch a deployed production alias; reverting production is `0 rollback` (a separate, explicit
 * operation on the immutable render).
 *
 * RESOLVED: `/rewind` is strictly SESSION-LOCAL — a distinct surface from `0 rollback`.
 *  `/rewind` restores the working data repo + conversation and MUST NOT touch a deployed alias; re-pointing
 *  production is `0 rollback` alone.
 */

import type { Checkpoint, RewindOp } from "../contracts-v2.js";

/** The data-plane operations rewind needs (the resolved GitProvider behind the seam). */
export interface RewindDataPlane {
  /** The current data-repo ref (a commit/ref) to capture in a checkpoint. */
  currentDataRepoRef(): Promise<string>;
  /** Restore the data repo working tree to a captured ref (NEVER a production alias re-point). */
  restoreDataRepo(ref: string): Promise<void>;
}

/** The conversation-plane operations rewind needs (the resolved SessionStore behind the seam). */
export interface RewindConversationPlane {
  /** The current conversation ref to capture. */
  currentConversationRef(): Promise<string>;
  /** Restore the conversation transcript to a captured ref. */
  restoreConversation(ref: string): Promise<void>;
}

/**
 * Checkpoint/rewind over the data + conversation planes. `capture` records both refs together;
 * `rewind` restores both together. A rewind explicitly does NOT touch a deployed production alias
 * (the `0 rollback` boundary).
 */
export class CheckpointStore implements RewindOp {
  private readonly checkpoints = new Map<string, Checkpoint>();

  constructor(
    private readonly data: RewindDataPlane,
    private readonly conversation: RewindConversationPlane,
  ) {}

  /** Capture a checkpoint of the data repo + conversation together. */
  async capture(id = `cp-${Date.now()}`): Promise<Checkpoint> {
    const checkpoint: Checkpoint = {
      id,
      dataRepoRef: await this.data.currentDataRepoRef(),
      conversationRef: await this.conversation.currentConversationRef(),
    };
    this.checkpoints.set(id, checkpoint);
    return checkpoint;
  }

  /** Look up a captured checkpoint. */
  get(id: string): Checkpoint | undefined {
    return this.checkpoints.get(id);
  }

  /** Whether a checkpoint with the given id has been captured. */
  has(id: string): boolean {
    return this.checkpoints.has(id);
  }

  /** Every captured checkpoint, in capture order (for a `/rewind` picker). */
  list(): readonly Checkpoint[] {
    return [...this.checkpoints.values()];
  }

  /**
   * `/rewind` — roll the data repo AND the conversation back to a checkpoint, TOGETHER (FR-023).
   * Throws when the checkpoint is unknown. Never re-points a production alias (that is `0 rollback`).
   */
  async rewind(checkpointId: string): Promise<void> {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (checkpoint === undefined) {
      throw new Error(`Unknown checkpoint "${checkpointId}" — cannot /rewind.`);
    }
    // Both planes are restored together; neither touches a deployed production alias.
    await this.data.restoreDataRepo(checkpoint.dataRepoRef);
    await this.conversation.restoreConversation(checkpoint.conversationRef);
  }
}
