/**
 * 059 FR-008. A trusted host selects two bindings. Only a reviewed excerpt crosses
 * the boundary. Keep both receipt journals private and recheck grants on replay.
 */
import type { ConversationControls } from "@ever-zero/core";
import type { ActionLedger, ActionRecord } from "./ledger.js";

export interface ConversationTransfer {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
  readonly idempotencyKey: string;
  readonly source: string;
  readonly destination: string;
  readonly mode: "new" | "existing";
  readonly receipt: string;
  readonly question: string;
  readonly excerpt: string;
}

export interface TransferHost {
  readonly ledger: ActionLedger;
  authorizeSource(request: ConversationTransfer): Promise<boolean>;
  authorizeDestination(request: ConversationTransfer): Promise<boolean>;
  /** Only attach to the actor's current source session. */
  source(request: ConversationTransfer): Promise<ConversationControls | undefined>;
  /** Verify consent for the exact text and the full destination audience. */
  review(request: ConversationTransfer): Promise<boolean>;
  /** Atomically claim the reserved binding in new mode. Never fall back to another session. */
  destination(request: ConversationTransfer): Promise<ConversationControls | undefined>;
  accepted(request: ConversationTransfer, receipt: string): void | Promise<void>;
}

export type TransferStatus = "completed" | "pending" | "denied" | "invalid" | "unsupported"
  | "conflict" | "indeterminate";

function valid(value: unknown, limit: number, identifier = false): value is string {
  return typeof value === "string" && value.length <= limit && !!value.trim() &&
    !/[\0\ud800-\udfff]/u.test(value) && (!identifier || !/[\u0000-\u001f\u007f]/.test(value)) &&
    new TextEncoder().encode(value).length <= limit;
}

async function digest(values: readonly string[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), x => x.toString(16).padStart(2, "0")).join("");
}

function status(body: TransferStatus): ActionRecord {
  return { status: 200, body, invalidate: false };
}

/** A transfer is a new, separately authorized question. Never expose this directly as a route. */
export async function transferConversation(input: ConversationTransfer, host: TransferHost): Promise<TransferStatus> {
  const { application, tenant, principal, idempotencyKey, source, destination, mode, receipt, question, excerpt } = input;
  if (![application, tenant, principal, receipt].every(x => valid(x, 512, true)) ||
      ![idempotencyKey, source, destination].every(x => valid(x, 256, true)) ||
      (mode !== "new" && mode !== "existing") || source === destination ||
      !valid(question, 8192) || !valid(excerpt, 8192)) return "invalid";
  const request = Object.freeze({
    application, tenant, principal, idempotencyKey, source, destination, mode, receipt, question, excerpt,
  });
  const granted = async () => await host.authorizeSource(request) === true &&
    await host.authorizeDestination(request) === true;
  try {
    if (!await granted()) return "denied";
    const origin = await host.source(request);
    if (!origin) return "denied";
    if (!origin.recover) return "unsupported";
    const reply = await origin.recover(receipt);
    if (reply?.status !== "completed" || reply.receipt !== receipt ||
        typeof reply.text !== "string" || !reply.text.includes(excerpt)) return "denied";
    if (await host.review(request) !== true || !await granted()) return "denied";

    const scope = JSON.stringify(["transfer:v1", application, tenant, principal, idempotencyKey]);
    const fingerprint = await digest([source, destination, mode, receipt, question, excerpt]);
    const delivery = await digest([scope, fingerprint]);
    const record = await host.ledger.run({
      scope, fingerprint,
      async mutate() {
        if (!await granted()) return status("denied");
        const target = await host.destination(request);
        if (!target || target === origin || !await granted()) return status("denied");
        if (!target.attachments?.mediaTypes.includes("text/plain") || !target.inspect ||
            target.behavior?.queue === false) return status("unsupported");
        const view = await target.inspect();
        if (view.ended || (mode === "new" && view.turns.length) || !await granted()) return status("denied");
        const result = await target.attachments.send(question, [{
          filename: "evidence.txt", mediaType: "text/plain", data: new TextEncoder().encode(excerpt),
        }], {
          policy: "queue", idempotencyKey: delivery,
          onAccepted: id => host.accepted(request, id),
        });
        if (result.status === "awaiting-input") return status("pending");
        return status(result.status === "completed" ? "completed" : "indeterminate");
      },
      async invalidate() {},
    });
    if (!await granted()) return "denied";
    if (record.status === 409) return "conflict";
    if (record.status === 503) return "pending";
    if (record.status === 200) {
      switch (record.body) {
        case "completed": case "pending": case "unsupported": case "denied": return record.body;
      }
    }
  } catch {
    // An ambiguous admission must be reconciled against the journal, never blindly resubmitted.
  }
  return "indeterminate";
}
