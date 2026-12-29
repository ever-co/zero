/** 059 FR-008. Verify the boundary independently of any provider. */
import { describe, expect, it, vi } from "vitest";
import type { ConversationControls, ConversationReply, ConversationFile, ConversationSendOptions } from "@ever-zero/core";
import { createMemoryActionLedger, transferConversation, type ConversationTransfer, type TransferHost } from "../../src/index.js";

const request: ConversationTransfer = {
  application: "desk", tenant: "org", principal: "Mélanie", source: "first", destination: "second",
  mode: "new", receipt: "r1", question: "Please describe", excerpt: "café 🌿", idempotencyKey: "1",
};

function fixture() {
  const reply: ConversationReply = {
    status: "completed", ended: false, receipt: "r1", text: "private café 🌿 details", interactions: [],
  };
  const recover = vi.fn(async (): Promise<ConversationReply | undefined> => reply);
  const never = async (): Promise<never> => { throw new Error("unexpected capability"); };
  const source: ConversationControls = { send: never, respond: never, cancel: never, recover };
  const send = vi.fn(async (_question: string, _files: readonly ConversationFile[], options?: ConversationSendOptions) => {
    await options?.onAccepted?.("target-private-receipt");
    return { ...reply, receipt: "target-private-receipt", text: "private destination" };
  });
  const destination: ConversationControls = {
    send: never, respond: never, cancel: never, attachments: { mediaTypes: ["text/plain"], send },
    inspect: async () => ({ ended: false, turns: [] }),
  };
  const open = vi.fn(async () => destination);
  const review = vi.fn(async () => true);
  const accepted = vi.fn();
  const host: TransferHost = {
    ledger: createMemoryActionLedger(), authorizeSource: async () => true,
    authorizeDestination: async () => true, source: async () => source, destination: open, review, accepted,
  };
  const transfer = (overrides?: Partial<ConversationTransfer>) => transferConversation({ ...request, ...overrides }, host);
  return { host, reply, source, recover, destination, open, send, accepted, review, transfer };
}

describe("reviewed transfer", () => {
  it("arbitrates duplicates and keeps the response and transcript out of receipts", async () => {
    const { host, open, send, accepted, transfer } = fixture();
    const ledger = host.ledger;
    const run = vi.spyOn(ledger, "run");
    expect(await Promise.all([transfer(), transfer()])).toEqual(["completed", "completed"]);
    expect(open).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    const [message, files, options] = send.mock.calls[0]!;
    expect(message).toBe(request.question);
    expect(files).toEqual([{ filename: "evidence.txt", mediaType: "text/plain", data: new TextEncoder().encode(request.excerpt) }]);
    expect(options).toMatchObject({ policy: "queue", idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(accepted).toHaveBeenCalledExactlyOnceWith(request, "target-private-receipt");
    expect(JSON.stringify(run.mock.calls)).not.toContain("café");
    expect(await run.mock.results[0]!.value).toEqual({ status: 200, body: "completed", invalidate: false });
    for (const change of [{ question: "new" }, { destination: "third" }, { excerpt: "café" }, { mode: "existing" as const }]) {
      expect(await transfer(change)).toBe("conflict");
    }
    host.authorizeDestination = async () => false;
    expect(await transfer()).toBe("denied");
    expect(open).toHaveBeenCalledOnce();
  });

  it.each([
    { source: "second" }, { destination: "  " }, { principal: "a\0b" }, { receipt: "" }, { excerpt: "\ud800" },
    { question: "é".repeat(4097) }, { excerpt: "a".repeat(8193) }, { idempotencyKey: "a".repeat(257) },
  ])("rejects malformed or oversized fields before recovery %#", async change => {
    const { recover, transfer } = fixture();
    expect(await transfer(change)).toBe("invalid");
    expect(recover).not.toHaveBeenCalled();
  });

  it("excludes missing, uncommitted, changed and unrelated source content", async () => {
    const { transfer, recover, reply, open, review } = fixture();
    for (const value of [undefined, { ...reply, status: "awaiting-input" as const },
      { ...reply, receipt: "other" }, { ...reply, text: "private" }, { ...reply, status: "failed" as const }]) {
      recover.mockResolvedValueOnce(value);
      expect(await transfer()).toBe("denied");
    }
    expect(review).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("checks consent and membership again before opening and after attachment", async () => {
    const { transfer, host, review, open, destination, send } = fixture();
    let allowed = true;
    host.authorizeSource = async () => allowed;
    review.mockResolvedValueOnce(false).mockImplementationOnce(async () => { allowed = false; return true; });
    expect(await transfer()).toBe("denied");
    expect(await transfer()).toBe("denied");
    expect(open).not.toHaveBeenCalled();
    allowed = true;
    open.mockImplementationOnce(async () => { allowed = false; return destination; });
    expect(await transfer()).toBe("denied");
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses an unavailable file capability and a source alias", async () => {
    const { host, transfer, source, destination } = fixture();
    host.destination = async () => source;
    expect(await transfer()).toBe("denied");
    host.destination = async () => ({ ...destination, attachments: undefined });
    expect(await transfer({ idempotencyKey: "unsupported" })).toBe("unsupported");
  });

  it("never resubmits after a delivery with uncertain outcome", async () => {
    const { accepted, send, transfer } = fixture();
    accepted.mockImplementationOnce(() => { throw new Error("private journal failure"); });
    expect(await transfer()).toBe("indeterminate");
    expect(await transfer()).toBe("indeterminate");
    expect(send).toHaveBeenCalledOnce();
  });

  it("respects the destination's approval policy", async () => {
    const { transfer, send, reply } = fixture();
    send.mockResolvedValueOnce({ ...reply, status: "awaiting-input", text: "private prompt" });
    expect(await transfer()).toBe("pending");
    expect(await transfer()).toBe("pending");
    expect(send).toHaveBeenCalledOnce();
  });
});
