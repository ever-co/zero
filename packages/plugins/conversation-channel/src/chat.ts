/** 066 FR-001/005. Bind only inside callbacks of an authenticated Chat SDK adapter. */
import { createHash } from "node:crypto";
import type { Adapter, Message, Thread } from "chat";
import type { ChannelDelivery, DeliveryStatus } from "./delivery.js";

export interface ChatChannel {
  /** A dedicated authenticated installation. Do not mix credentials or accounts. */
  readonly adapter: Adapter;
  readonly audience: string;
  readonly delivery: ChannelDelivery;
  readonly observe?: (status: DeliveryStatus) => void;
}

/** Pass to onDirectMessage, onNewMention or onSubscribedMessage as appropriate. */
export function createChatHandler({ adapter, audience, delivery, observe }: ChatChannel) {
  function report(status: DeliveryStatus) {
    try { observe?.(status); } catch { /* An observer cannot replay a delivery. */ }
  }
  return async function handle<State>(thread: Thread<State>, message: Message): Promise<void> {
    if (thread.adapter !== adapter || thread.id !== message.threadId || message.author.isMe ||
        message.author.isSystem || message.author.isBot !== false) return report("denied");
    if (message.attachments.length || !message.id?.trim()) return report("invalid");
    const { channelId: room, id } = thread;
    // Provider message IDs can be room-local. A changed thread in the same room conflicts.
    const event = createHash("sha256").update(JSON.stringify([room, message.id])).digest("hex");
    const edit = message.metadata.editedAt?.getTime();
    if (message.metadata.edited && !Number.isSafeInteger(edit)) return report("invalid");
    const result = await delivery.verified({
      channel: adapter.name, audience, room, thread: id, sender: message.author.userId,
      event, text: message.text,
      ...(message.metadata.edited ? { revision: String(edit) } : {}),
    }, async content => {
      if (thread.adapter !== adapter || thread.id !== id || thread.channelId !== room) throw new Error("Thread changed");
      await thread.post({ raw: content });
    });
    report(result);
  };
}
