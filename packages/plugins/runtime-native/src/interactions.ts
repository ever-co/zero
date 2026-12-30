/**
 * Native human input (059 FR-002). Only trusted host code can issue requests.
 * Approval resumes one text turn. This module never executes or authorizes tools.
 */
import { randomUUID } from "node:crypto";
import type { ConversationFileInfo, InteractionAnswer } from "@ever-zero/core";
import type { NativeSessionScope } from "./sessions.js";

export type NativeInteractionRequest =
  | { readonly kind: "sign-in"; readonly prompt: string; readonly connection: string }
  | { readonly kind: "budget"; readonly prompt: string; readonly maxTokens: number }
  | { readonly kind: "approval"; readonly prompt: string }
  | {
    readonly kind: "question";
    readonly prompt: string;
    /** Omitting choices asks for text. */
    readonly choices?: readonly { readonly id: string; readonly label: string }[];
  };

export interface NativeInteraction {
  readonly id: string;
  readonly turnId: string;
  readonly request: NativeInteractionRequest & { readonly expiresAt: number };
}

export interface NativeInteractionContext {
  readonly scope: NativeSessionScope;
  readonly sessionId: string;
  readonly turnId: string;
  readonly message: string;
  readonly files?: readonly ConversationFileInfo[];
}

export interface NativeInteractionPolicy {
  /** Stable policy version. Pending requests cannot transfer to a different version. */
  readonly id: string;
  readonly ttlMs: number;
  /** Return null explicitly to admit an ordinary turn. */
  request(context: NativeInteractionContext): NativeInteractionRequest | null;
  /** Check a named account grant or a turn-specific allowance independently of the submitted option.
   * Required for sign-in and budget continuation. Never issue credits or mint a credential here. */
  verifyPrerequisite?(input: NativeInteractionContext & {
    readonly interactionId: string;
    readonly requirement: Extract<NativeInteractionRequest, { kind: "sign-in" | "budget" }>;
    readonly signal: AbortSignal;
  }): boolean | Promise<boolean>;
  /** Read-only checks. Concurrent hosts may validate concurrently before one reserves the turn. */
  validate(input: NativeInteractionContext & {
    readonly interaction: NativeInteraction;
    readonly answer: InteractionAnswer;
  }): boolean | Promise<boolean>;
}

export interface StoredInteraction {
  readonly policyId: string;
  readonly interaction: NativeInteraction;
}

function bounded(value: string, bytes: number): string {
  if (typeof value !== "string" || /^[\s\u0085]*$/u.test(value) || /[\ud800-\udfff]/u.test(value) ||
      Buffer.byteLength(value) > bytes) throw new Error("Invalid interaction field");
  return value;
}

export function checkPolicy(policy: NativeInteractionPolicy): void {
  bounded(policy.id, 256);
  if (!Number.isSafeInteger(policy.ttlMs) || policy.ttlMs < 1 || policy.ttlMs > 2_147_483_647 ||
      typeof policy.validate !== "function" || typeof policy.request !== "function") {
    throw new Error("Invalid interaction policy");
  }
}

export function normalize(request: NativeInteractionRequest): NativeInteractionRequest {
  const prompt = bounded(request.prompt, 8192);
  if (request.kind === "approval") return { kind: "approval", prompt };
  if (request.kind === "sign-in") {
    const connection = bounded(request.connection, 128);
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(connection)) throw new Error("Invalid connection name");
    return { kind: "sign-in", prompt, connection };
  }
  if (request.kind === "budget") {
    if (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1 ||
        request.maxTokens > 2_147_483_647) throw new Error("Invalid token allowance");
    return { kind: "budget", prompt, maxTokens: request.maxTokens };
  }
  if (request.kind !== "question") throw new Error("Invalid interaction request");
  if (request.choices === undefined) return { kind: "question", prompt };
  if (!Array.isArray(request.choices) || !request.choices.length || request.choices.length > 16) {
    throw new Error("Invalid interaction choices");
  }
  const choices = Array.from(request.choices, choice => ({
    id: bounded(choice.id, 128), label: bounded(choice.label, 512),
  }));
  if (new Set(choices.map(c => c.id)).size !== choices.length) throw new Error("Duplicate interaction choice");
  return { kind: "question", prompt, choices };
}

export function requestInput(
  policy: NativeInteractionPolicy, context: NativeInteractionContext, sessionExpiry: number,
): StoredInteraction | undefined {
  let request: NativeInteractionRequest | null;
  try {
    request = policy.request(structuredClone(context));
  } catch {
    throw new Error("Interaction policy unavailable");
  }
  if (request === null) return;
  const expiresAt = Math.min(sessionExpiry, Date.now() + policy.ttlMs);
  return {
    policyId: policy.id,
    interaction: {
      id: randomUUID(), turnId: context.turnId, request: { ...normalize(request), expiresAt },
    },
  };
}

/** Copy only supported scalar fields before any asynchronous host validation. */
export function oneAnswer(answers: readonly InteractionAnswer[], maxBytes: number): InteractionAnswer {
  if (!Array.isArray(answers) || answers.length !== 1) throw new Error("Expected one interaction answer");
  const { interactionId, optionId, text } = answers[0]!;
  bounded(interactionId, 256);
  if (text !== undefined && optionId === undefined) return { interactionId, text: bounded(text, maxBytes) };
  if (optionId !== undefined && text === undefined) return { interactionId, optionId: bounded(optionId, 128) };
  throw new Error("Expected one answer field");
}

/** Approval has a closed vocabulary. Question responses enter the model only as untrusted data. */
export function checkAnswer(request: NativeInteractionRequest, answer: InteractionAnswer): void {
  if (request.kind === "approval") {
    if (answer.optionId === "approve" || answer.optionId === "deny") return;
  } else if (request.kind === "sign-in" || request.kind === "budget") {
    if (answer.optionId === "continue" || answer.optionId === "deny") return;
  } else if (request.kind === "question") {
    if (request.choices ? request.choices.some(c => c.id === answer.optionId) : answer.text !== undefined) return;
  }
  throw new Error("Invalid interaction answer");
}
