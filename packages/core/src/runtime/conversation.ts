/**
 * Optional interactive session controls (059 FR-001/002). Render requests still return
 * gated plans. Interactive clients handle these untrusted replies as data only.
 */
export interface InteractionAnswer {
  readonly interactionId: string;
  readonly optionId?: string;
  readonly text?: string;
}

/** The current deployment cannot execute or read this session. Keep its original binding. */
export class SessionRecoveryRequiredError extends Error {
  readonly code = "session-recovery-required";
  readonly retryable = false;

  constructor(readonly phase: "submission" | "delivery" | "inspection") {
    super("Session recovery required. Check the original session and its delivery receipts before continuing.");
    this.name = "SessionRecoveryRequiredError";
  }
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

/** Optional delivery projection from exactly the revision used by inspect. */
export type ConversationObservation = { readonly receipt: string } & (
  | { readonly status: "completed"; readonly text?: string }
  | { readonly status: "running"; readonly preview?: string; readonly toolCalls: number }
  | { readonly status: "queued" | "missing" | "awaiting-input" | "failed" | "cancelled" }
);

export interface ConversationSnapshot {
  readonly observation?: ConversationObservation;
  readonly ended: boolean;
  readonly turns: readonly {
    readonly turnId: string;
    readonly receipts: readonly string[];
    /** Exclusive amendments owned by the opening delivery. Never include coalesced independent sends. */
    readonly corrections?: {
      readonly original: string;
      readonly edits: readonly string[];
      readonly available: boolean;
    };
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

/** 059 FR-001. A complete replacement for a private progress view, never a reply. */
export interface ConversationProgress {
  readonly cursor: string;
  readonly status: ConversationReply["status"] | "queued" | "running" | "missing";
  readonly preview?: string;
  readonly toolCalls: number;
}

/** 059 FR-001. The adapter supplies a digest of its binding and receipt after authorization. */
export function progressCursor(binding: string, revision: number, after?: string): string | undefined {
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!/^[a-f0-9]{64}$/.test(binding) || !valid(revision)) throw new Error("Invalid progress position");
  const prefix = "p1." + binding + ".";
  if (after !== undefined) {
    const n = typeof after === "string" && after.length <= 84 ? Number(after.slice(prefix.length)) : NaN;
    if (!valid(n) || n > revision || after !== prefix + n) throw new Error("Invalid progress cursor");
    if (n === revision) return;
  }
  return prefix + revision;
}

/** 059 FR-001/002. Advertise the actual reach of each independent action. */
export interface ConversationBehavior {
  readonly queue: "local" | "provider" | false;
  readonly steer: boolean;
  readonly defaultPolicy: "queue" | "steer";
  readonly detach: boolean;
  readonly interrupt: "turn" | false;
  readonly withdrawal: "interaction" | "turn" | false;
}

export interface ConversationControls {
  readonly behavior?: ConversationBehavior;
  /** Amend an exact turn. An active-turn default cannot implement this contract. */
  steer?(turnId: string, message: string, options: ConversationSendOptions & { idempotencyKey: string }): Promise<ConversationReply>;
  /** Withdraw only a named open prompt. Never translate this into a new message. */
  withdraw?(interactionId: string): Promise<void>;
  /** Stop observing with signal. To stop the actual turn, cancel it by ID. */
  send(message: string, options?: ConversationSendOptions): Promise<ConversationReply>;
  /** Feature-detect file support and inspect mediaTypes before offering an upload. */
  readonly attachments?: {
    readonly mediaTypes: readonly string[];
    send(message: string, files: readonly ConversationFile[], options?: ConversationSendOptions): Promise<ConversationReply>;
  };
  /** Private, read-only view. Message and reply content is untrusted. */
  inspect?(signal?: AbortSignal, options?: { readonly observe?: string }): Promise<ConversationSnapshot>;
  /** Providers issuing a new receipt should journal it before observing the continued turn. */
  respond(
    answers: readonly InteractionAnswer[],
    signal?: AbortSignal,
    onAccepted?: (receipt: string) => void | Promise<void>,
  ): Promise<ConversationReply>;
  cancel(turnId: string): Promise<void>;
  /** Read without sending. An unchanged cursor yields undefined. */
  progress?(receipt: string, options?: { after?: string; signal?: AbortSignal }): Promise<ConversationProgress | undefined>;
  /** Read an already completed interactive reply. Never resubmits work. */
  recover?(receipt: string, signal?: AbortSignal): Promise<ConversationReply | undefined>;
  compact?(): Promise<void>;
  clear?(): Promise<void>;
  prewarm?(): Promise<void>;
}
