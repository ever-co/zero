/** 074. A single worker owns inference. A correction can only replace uncommitted text. */
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ConversationReply, ConversationSendOptions } from "@ever-zero/core";
import type { NativeSessionScope } from "./sessions.js";
import type { SessionRecord, StoredTurn } from "./session-store.js";

export interface NativeSteering {
  /** Rotate this when the generator or permission model changes. */
  readonly id: string;
  /** The host guarantees a side-effect-free, repeatable text generator. */
  readonly repeatable: true;
  authorize(request: {
    readonly scope: NativeSessionScope;
    readonly sessionId: string;
    readonly turnId: string;
    readonly message: string;
  }): boolean;
}

export interface SteeringRecord {
  readonly policy: string;
  readonly openingHash: string;
  readonly edits: readonly {
    readonly keyHash: string;
    readonly messageHash: string;
    readonly receipt: string;
  }[];
}

export function containsReceipt(turn: StoredTurn, receipt: string) {
  return turn.receipt === receipt || turn.steering?.edits.some(item => item.receipt === receipt);
}

export function findEdit(row: SessionRecord, keyHash: string) {
  for (const turn of row.turns) {
    const edit = turn.steering?.edits.find(item => item.keyHash === keyHash);
    if (edit) return { turn, edit };
  }
}

interface Host {
  current(): SessionRecord;
  replace(row: SessionRecord, turn: StoredTurn): boolean;
  allowed(turn: StoredTurn): boolean;
  reply(turn: StoredTurn): ConversationReply;
  readonly policy: string;
  readonly timeoutMs: number;
  readonly maxBytes: number;
}

export async function amend(
  host: Host, target: string | undefined, message: string, keyHash: string, messageHash: string,
  { signal, onAccepted }: ConversationSendOptions,
): Promise<ConversationReply> {
  signal?.throwIfAborted();
  const row = host.current();
  const prior = findEdit(row, keyHash);
  let receipt: string;
  if (prior) {
    if (prior.turn.forgotten || prior.edit.messageHash !== messageHash ||
        (target !== undefined && prior.turn.receipt !== target)) throw new Error("Idempotency conflict");
    if (prior.turn.steering?.policy !== host.policy || !host.allowed(prior.turn)) throw new Error("Steering denied");
    receipt = prior.edit.receipt;
  } else {
    if (row.turns.some(t => t.keyHash === keyHash)) throw new Error("Idempotency conflict");
    const active = row.turns.at(-1);
    const draft = active?.steering;
    if (!active || active.status !== "running" || !draft || draft.policy !== host.policy ||
        (target !== undefined && active.receipt !== target)) throw new Error("No matching steerable turn");
    const combined = active.message + "\n" + message;
    if (draft.edits.length >= 4 || Buffer.byteLength(combined) > host.maxBytes) throw new Error("Steering limit reached");
    receipt = randomUUID();
    const next = {
      ...active, message: combined,
      steering: { ...draft, edits: [...draft.edits, { keyHash, messageHash, receipt }] },
    };
    if (!host.allowed(next)) throw new Error("Steering denied");
    signal?.throwIfAborted();
    if (host.current().version !== row.version || !host.replace(row, next)) throw new Error("Concurrent session update");
  }
  await onAccepted?.(receipt);
  const deadline = AbortSignal.timeout(host.timeoutMs);
  const wait = signal ? AbortSignal.any([signal, deadline]) : deadline;
  for (;;) {
    wait.throwIfAborted();
    const turn = host.current().turns.find(t => containsReceipt(t, receipt));
    if (!turn || turn.forgotten) throw new Error("Delivery unavailable");
    if (turn.status !== "running") {
      if (!host.allowed(turn)) throw new Error("Steering denied");
      return { ...host.reply(turn), receipt };
    }
    await delay(40, undefined, { signal: wait });
  }
}

/** Polling also sees a second process. No store transaction spans generation. */
export async function revisable(
  host: Host, receipt: string, deadline: AbortSignal,
  generate: (row: SessionRecord, message: string, signal: AbortSignal) => Promise<string>,
): Promise<ConversationReply> {
  let previousEdits = -1;
  for (;;) {
    const row = host.current();
    const turn = row.turns.at(-1);
    if (!turn || turn.receipt !== receipt || turn.status !== "running" ||
        turn.steering?.policy !== host.policy) {
      return { receipt, status: "cancelled", interactions: [], ended: false };
    }
    const count = turn.steering.edits.length;
    if (count <= previousEdits || count > 4) throw new Error("Unexpected steering revision");
    previousEdits = count;
    const change = new AbortController();
    const signal = AbortSignal.any([change.signal, deadline]);
    const poll = setInterval(() => {
      try { if (host.current().version !== row.version) change.abort(); }
      catch { change.abort(); }
    }, 40);
    let next: StoredTurn;
    try {
      signal.throwIfAborted();
      if (!host.allowed(turn)) throw new Error("Steering denied");
      if (host.current().version !== row.version) continue;
      const text = await generate(row, turn.message, signal);
      signal.throwIfAborted();
      if (!host.allowed(turn)) throw new Error("Steering denied");
      next = { ...turn, text, status: "completed" };
    } catch {
      next = { ...turn, status: deadline.aborted ? "cancelled" : "failed" };
    } finally {
      clearInterval(poll);
      change.abort();
    }
    // A changed revision can never publish this answer, including a failed answer.
    if (host.current().version !== row.version) continue;
    if (host.replace(row, next)) return host.reply(next);
    if (host.current().version === row.version) throw new Error("Session update refused");
  }
}
