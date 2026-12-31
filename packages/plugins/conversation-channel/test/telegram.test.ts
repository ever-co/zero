/** 066 FR-005. Installed webhook adapter with generated credentials and a local-only wire fixture. */
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { Chat } from "chat";
import { checkNoticeAdapter } from "./notice-adapter.js";
import { createTelegramAdapter } from "@chat-adapter/telegram";
import { createMemoryState } from "@chat-adapter/state-memory";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { createChannelDelivery, type ChannelAddress, type DeliveryStatus } from "../src/index.js";
import { createChatHandler } from "../src/chat.js";

it("checks webhook credentials and delivers text only to the verified Telegram conversation", async () => {
  const account = randomUUID();
  const apiUrl = "https://telegram.invalid";
  const botUser = { id: 7001, is_bot: true, username: "library_bot", first_name: "Library" };
  const chat = { id: 222, type: "private", first_name: "Pat" };
  const date = Math.floor(Date.now() / 1000);
  const sent: unknown[] = [];
  const requests: string[] = [];
  const token = "7001:" + randomUUID();
  vi.stubGlobal("fetch", async (input: string | Request | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin !== apiUrl) throw new Error("Unconfigured transport");
    const method = url.pathname.split("/").at(-1)!;
    requests.push(method);
    let result: unknown;
    if (method === "getMe") result = botUser;
    else if (method === "getFile") {
      result = { file_id: "transfer", file_unique_id: "original", file_size: 4, file_path: "documents/note.txt" };
    } else if (method === "note.txt" && url.pathname === "/file/bot" + token + "/documents/note.txt") {
      return new Response("read", { headers: { "content-length": "4" } });
    }
    else if (method === "sendMessage") {
      const body = await req.json() as { text: string };
      sent.push(body);
      result = { message_id: 400, from: botUser, chat, date, text: body.text };
    } else throw new Error("Unexpected adapter operation");
    return Response.json({ ok: true, result });
  });
  const adapter = createTelegramAdapter({
    apiUrl, botToken: token, userName: botUser.username, secretToken: account, mode: "webhook",
  });
  const bot = new Chat({ adapters: { telegram: adapter }, state: createMemoryState(), userName: "library_bot", logger: "error" });
  const observed: DeliveryStatus[] = [];
  const addresses: ChannelAddress[] = [];
  const generate = vi.fn(async () => ({ status: "completed" as const, ended: false, interactions: [], receipt: "r", text: "Open at nine" }));
  let approve = false;
  const receive = vi.fn(async () => ({ status: "completed" as const, ended: false, interactions: [], receipt: "r", text: "Received" }));
  const delivery = createChannelDelivery({
    channel: "telegram", application: "desk", audience: "one", ledger: createMemoryActionLedger(),
    async authorize(address) {
      addresses.push(address);
      if (address.sender !== "222") return;
      return { tenant: "org", principal: "member", binding: "one", mode: "reply" };
    },
    async authorizeDocuments(address, grant, files) {
      return approve && grant.principal === "member" && address.sender === "222" && files.length === 1 &&
        files[0]?.reference === "original";
    },
    async conversation() {
      return { send: generate, respond: generate, async cancel() {},
        attachments: { mediaTypes: ["text/plain"], send: receive } };
    },
    project: text => text,
  });
  bot.onDirectMessage(createChatHandler({ delivery, adapter, audience: "one", documents: "telegram", observe: status => observed.push(status) }));
  const send = async (credential: string, update: number, messageId = 300) => {
    const running: Promise<unknown>[] = [];
    const result = await bot.webhooks.telegram(new Request("https://app.example.com/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": credential },
      body: JSON.stringify({ update_id: update, message: { message_id: messageId, chat, date,
        ...(messageId === 300 ? { text: "When?" } : {
          caption: "Read this",
          document: { file_id: "transfer", file_unique_id: "original", file_name: "note.txt",
            mime_type: "text/plain", file_size: 4 },
        }),
        from: { id: chat.id, is_bot: false, first_name: "Pat", username: "pat" },
      } }),
    }), { waitUntil(task) { running.push(task); } });
    await Promise.all(running);
    return result;
  };
  try {
    await bot.initialize();
    expect((await send("wrong", 1)).ok).toBe(false);
    expect(addresses).toHaveLength(0);
    expect((await send(account, 2)).ok).toBe(true);
    expect(observed).toEqual(["posted"]);
    expect((await send(account, 3)).ok).toBe(true);
    expect(generate).toHaveBeenCalledOnce();
    expect(addresses[0]).toMatchObject({ audience: "one", channel: "telegram", sender: "222" });
    expect(sent, JSON.stringify(requests)).toHaveLength(1);
    expect(sent[0]).toMatchObject({ text: "Open at nine" });
    expect(String((sent[0] as { chat_id: unknown }).chat_id)).toBe("222");
    await send(account, 4, 301);
    expect(observed.at(-1)).toBe("denied");
    expect(requests).not.toContain("getFile");
    approve = true;
    await send(account, 5, 302);
    await send(account, 6, 302);
    expect(observed.at(-1)).toBe("posted");
    expect(receive).toHaveBeenCalledExactlyOnceWith("Read this", [
      { filename: "note.txt", mediaType: "text/plain", data: new TextEncoder().encode("read") },
    ], expect.objectContaining({ policy: "queue" }));
    expect(requests.filter(method => method === "getFile")).toHaveLength(1);
    expect(requests.filter(method => method === "note.txt")).toHaveLength(1);
    expect(generate).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(2);
    await checkNoticeAdapter(adapter, addresses[0]!);
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ text: "Ready for pickup" });
    expect(String((sent[2] as { chat_id: unknown }).chat_id)).toBe("222");
  } finally { await bot.shutdown(); vi.unstubAllGlobals(); }
}, 30_000);
