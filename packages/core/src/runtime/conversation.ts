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

export interface ConversationFile {
  readonly filename: string;
  readonly mediaType: string;
  /** Inline data only. Never fetch a location supplied by an agent. */
  readonly data: Uint8Array;
}

export interface ConversationFileInfo {
  readonly filename?: string;
  readonly mediaType: string;
  readonly size?: number;
}

export interface ConversationSnapshot {
  readonly ended: boolean;
  readonly turns: readonly {
    readonly turnId: string;
    readonly receipts: readonly string[];
    readonly status: ConversationReply["status"] | "running";
    readonly message?: string;
    readonly text?: string;
    readonly files: readonly ConversationFileInfo[];
    readonly pending: readonly string[];
    /** Optional, untrusted display text for the current caller. No provider challenge payloads. */
    readonly prompts?: readonly import("./prompts.js").InteractionPrompt[];
  }[];
  /** Optional provider observations. An absent price is unknown. */
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens?: number;
    readonly cacheWriteTokens?: number;
    readonly costUsd?: number;
  };
}

export interface ConversationSendOptions {
  readonly signal?: AbortSignal;
  readonly idempotencyKey?: string;
  /** Persist the receipt before reading. Failure does not cancel admitted work. */
  readonly onAccepted?: (receipt: string) => void | Promise<void>;
  readonly policy?: "queue" | "steer";
}

export interface ConversationControls {
  /** Stop observing with signal. To stop the actual turn, cancel it by ID. */
  send(message: string, options?: ConversationSendOptions): Promise<ConversationReply>;
  /** Feature-detect file support and inspect mediaTypes before offering an upload. */
  readonly attachments?: {
    readonly mediaTypes: readonly string[];
    send(message: string, files: readonly ConversationFile[], options?: ConversationSendOptions): Promise<ConversationReply>;
  };
  /** Private, read-only view. Message and reply content is untrusted. */
  inspect?(signal?: AbortSignal): Promise<ConversationSnapshot>;
  respond(answers: readonly InteractionAnswer[], signal?: AbortSignal): Promise<ConversationReply>;
  cancel(turnId: string): Promise<void>;
  /** Read an already completed interactive reply. Never resubmits work. */
  recover?(receipt: string, signal?: AbortSignal): Promise<ConversationReply | undefined>;
  compact?(): Promise<void>;
  clear?(): Promise<void>;
  prewarm?(): Promise<void>;
}
