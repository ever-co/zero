/**
 * Single-delivery stream settlement (§7, 058 FR-005 and 059 FR-001..002).
 * Feed normalized frames from an authenticated transport. This guard never executes a tool,
 * authorizes a caller or treats a completed value as a validated render plan.
 */
export interface TurnReceipt {
  readonly version: 1;
  readonly tenantId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly deliveryId: string;
}

export type TurnProgress =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool"; readonly name: string };

type TurnStop =
  | { readonly kind: "paused"; readonly interactionId: string }
  | { readonly kind: "failed" }
  | { readonly kind: "cancelled" };

export type TurnFrame<T> = {
  readonly receipt: TurnReceipt;
  readonly sequence: number;
} & (
  | TurnProgress
  | TurnStop
  | { readonly kind: "result"; readonly value: T }
  | { readonly kind: "completed" }
);

export type TurnSettlement<T> = TurnStop | { readonly kind: "completed"; readonly value: T };

export type TurnProtocolCode =
  | "invalid-receipt" | "wrong-scope" | "stale-frame" | "invalid-frame"
  | "duplicate-result" | "missing-result" | "after-settlement" | "incomplete" | "closed";

export class TurnProtocolError extends Error {
  constructor(readonly code: TurnProtocolCode) {
    super("Invalid turn stream (" + code + ")");
    this.name = "TurnProtocolError";
  }
}

export interface TurnConsumer<T> {
  /** Returns only scoped, displayable progress. A protocol error permanently closes this consumer. */
  push(frame: TurnFrame<T>): TurnProgress | undefined;
  /** Call exactly once after the transport finishes successfully. */
  finish(): TurnSettlement<T>;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[\x00-\x20\x7f]/.test(value);
}

function checkReceipt(receipt: TurnReceipt): boolean {
  return receipt?.version === 1 && identifier(receipt.tenantId) && identifier(receipt.sessionId)
    && identifier(receipt.turnId) && identifier(receipt.deliveryId);
}

/**
 * Bind one consumer to a trusted receipt. Positive gaps permit filtering unrelated wire events.
 * Resume from the last committed progress sequence only, replaying any uncommitted candidate.
 */
export function createTurnConsumer<T = unknown>(
  expected: TurnReceipt,
  afterSequence?: number,
): TurnConsumer<T> {
  if (!checkReceipt(expected)) throw new TurnProtocolError("invalid-receipt");
  if (afterSequence !== undefined && (!Number.isSafeInteger(afterSequence) || afterSequence < 0)) {
    throw new TurnProtocolError("stale-frame");
  }
  const { tenantId, sessionId, turnId, deliveryId } = expected;
  let previous = afterSequence ?? -1;
  let candidate: { value: T } | undefined;
  let settled: TurnSettlement<T> | undefined;
  let closed = false;

  function reject(code: TurnProtocolCode): never {
    closed = true;
    candidate = undefined;
    settled = undefined;
    throw new TurnProtocolError(code);
  }

  return {
    push(frame) {
      if (closed) return reject("closed");
      if (settled) return reject("after-settlement");
      if (!checkReceipt(frame?.receipt)) return reject("invalid-receipt");
      const { receipt, sequence } = frame;
      if (receipt.tenantId !== tenantId || receipt.sessionId !== sessionId ||
          receipt.turnId !== turnId || receipt.deliveryId !== deliveryId) {
        return reject("wrong-scope");
      }
      if (!Number.isSafeInteger(sequence) || sequence <= previous) return reject("stale-frame");
      previous = sequence;

      switch (frame.kind) {
        case "text":
          if (candidate || typeof frame.text !== "string") return reject("invalid-frame");
          return { kind: "text", text: frame.text };
        case "tool":
          if (candidate || !identifier(frame.name)) return reject("invalid-frame");
          return { kind: "tool", name: frame.name };
        case "result":
          if (candidate) return reject("duplicate-result");
          if (frame.value === undefined) return reject("invalid-frame");
          try {
            candidate = { value: structuredClone(frame.value) };
          } catch {
            return reject("invalid-frame");
          }
          return undefined;
        case "completed":
          if (!candidate) return reject("missing-result");
          settled = { kind: "completed", value: candidate.value };
          break;
        case "paused":
          if (!identifier(frame.interactionId)) return reject("invalid-frame");
          settled = { kind: "paused", interactionId: frame.interactionId };
          break;
        case "cancelled":
        case "failed":
          settled = { kind: frame.kind };
          break;
        default:
          return reject("invalid-frame");
      }
      candidate = undefined;
      return undefined;
    },
    finish() {
      if (closed) return reject("closed");
      if (!settled) return reject("incomplete");
      closed = true;
      const outcome = settled;
      settled = undefined;
      return outcome;
    },
  };
}
