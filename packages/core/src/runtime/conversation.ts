/**
 * Optional interactive session controls (059 FR-001/002). Render requests still return
 * gated plans. Interactive clients handle these untrusted replies as data only.
 */
export interface InteractionAnswer {
  readonly interactionId: string;
  readonly optionId?: string;
  readonly text?: string;
}

export interface ConversationReply {
  readonly receipt: string;
  readonly status: "completed" | "awaiting-input" | "failed" | "cancelled";
  readonly text?: string;
  readonly interactions: readonly {
    readonly id: string;
    readonly turnId: string;
    readonly request: unknown;
  }[];
  readonly ended: boolean;
}

export interface ConversationControls {
  /** Stop observing with signal. To stop the actual turn, cancel it by ID. */
  send(message: string, options?: {
    readonly signal?: AbortSignal;
    readonly idempotencyKey?: string;
    /** Persist the receipt before reading. Failure does not cancel admitted work. */
    readonly onAccepted?: (receipt: string) => void | Promise<void>;
    readonly policy?: "queue" | "steer";
  }): Promise<ConversationReply>;
  respond(answers: readonly InteractionAnswer[], signal?: AbortSignal): Promise<ConversationReply>;
  cancel(turnId: string): Promise<void>;
  /** Read an already completed interactive reply. Never resubmits work. */
  recover?(receipt: string, signal?: AbortSignal): Promise<ConversationReply | undefined>;
  compact?(): Promise<void>;
  clear?(): Promise<void>;
  prewarm?(): Promise<void>;
}
