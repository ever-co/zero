/** 066 FR-001/005. Bind only inside callbacks of an authenticated Chat SDK adapter. */
import { createHash } from "node:crypto";
import type { Adapter, Message, Thread } from "chat";
import type { NoticePoster } from "./notices.js";
import type { ChannelDocument } from "./documents.js";
import type { ChannelDelivery, DeliveryStatus } from "./delivery.js";

export interface ChatChannel {
  /** A dedicated authenticated installation. Do not mix credentials or accounts. */
  readonly adapter: Adapter;
  readonly audience: string;
  readonly delivery: ChannelDelivery;
  /** Opt in only on a dedicated, authenticated Telegram adapter. */
  readonly documents?: "telegram";
  readonly observe?: (status: DeliveryStatus) => void;
}

/** Pass to onDirectMessage, onNewMention or onSubscribedMessage as appropriate. */
export function createChatHandler({ adapter, audience, delivery, observe, documents }: ChatChannel) {
  function report(status: DeliveryStatus) {
    try { observe?.(status); } catch { /* An observer cannot replay a delivery. */ }
  }
  return async function handle<State>(thread: Thread<State>, message: Message): Promise<void> {
    if (thread.adapter !== adapter || thread.id !== message.threadId || message.author.isMe ||
        message.author.isSystem || message.author.isBot !== false) return report("denied");
    if (!message.id?.trim() || message.attachments.length > 8) return report("invalid");
    const selection: ChannelDocument[] = [];
    if (message.attachments.length) {
      if (documents !== "telegram" || adapter.name !== "telegram") return report("invalid");
      for (const item of message.attachments) {
        const { type, fetchMetadata, name, mimeType, size, fetchData } = item;
        if (type !== "file" || !fetchMetadata?.fileUniqueId || !name || !mimeType || !size || !fetchData)
          return report("invalid");
        selection.push({
          reference: fetchMetadata.fileUniqueId, filename: name, mediaType: mimeType, size,
          async read(signal) {
            signal.throwIfAborted();
            const value = await fetchData.call(item);
            signal.throwIfAborted();
            return value instanceof ArrayBuffer ? new Uint8Array(value) : value;
          },
        });
      }
    }
    const { channelId: room, id } = thread;
    // Provider message IDs can be room-local. A changed thread in the same room conflicts.
    const event = createHash("sha256").update(JSON.stringify([room, message.id])).digest("hex");
    const edit = message.metadata.editedAt?.getTime();
    if (message.metadata.edited && !Number.isSafeInteger(edit)) return report("invalid");
    const result = await delivery.verified({
      channel: adapter.name, audience, room, thread: id, sender: message.author.userId,
      event, text: message.text,
      ...(selection.length ? { documents: selection } : {}),
      ...(message.metadata.edited ? { revision: String(edit) } : {}),
    }, async content => {
      if (thread.adapter !== adapter || thread.id !== id || thread.channelId !== room) throw new Error("Thread changed");
      await thread.post({ raw: content });
    });
    report(result);
  };
}

/** Use a dedicated, initialized installation. Consent and publication policy belong to the host. */
export function createChatNoticePoster({ adapter, audience }: Pick<ChatChannel, "adapter" | "audience">): NoticePoster {
  return async (grant, text) => {
    if (grant.channel !== adapter.name || grant.audience !== audience ||
        adapter.channelIdFromThreadId(grant.thread) !== grant.room) return "denied";
    const ack = await adapter.postMessage(grant.thread, { raw: text });
    return ack?.threadId === grant.thread && ack.id?.trim() ? "posted" : "indeterminate";
  };
}
