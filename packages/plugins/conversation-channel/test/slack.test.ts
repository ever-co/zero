/** 066 FR-001/005. Signed platform callbacks with a loopback-only messaging API. */
import { createServer } from "node:http";
import { once } from "node:events";
import { createHmac, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { Chat } from "chat";
import { checkNoticeAdapter } from "./notice-adapter.js";
import { createSlackAdapter } from "@chat-adapter/slack";
import { createMemoryState } from "@chat-adapter/state-memory";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { createChannelDelivery, type ChannelAddress, type DeliveryStatus } from "../src/index.js";
import { createChatHandler } from "../src/chat.js";

it("rejects stale and unsigned mentions and posts only into the admitted thread", async () => {
  const credential = randomUUID();
  const stamp = Math.floor(Date.now() / 1000);
  const ts = stamp + ".000101";
  const room = "C00000001", user = "U00000001", account = "T00000001", self = "U00000002";
  const posts: Record<string,string>[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    const bytes: Buffer[] = [];
    for await (const chunk of req) bytes.push(chunk);
    const raw = Buffer.concat(bytes).toString();
    const params = req.headers["content-type"]?.startsWith("application/json")
      ? JSON.parse(raw) as Record<string,string> : Object.fromEntries(new URLSearchParams(raw));
    switch (req.url?.split("/").at(-1)) {
      case "auth.test": res.end(JSON.stringify({ ok: true, team_id: account, user_id: self, user: "library" })); break;
      case "users.info": res.end(JSON.stringify({ ok: true, user: { id: user, name: "pat", is_bot: false } })); break;
      case "chat.postMessage":
        posts.push(params);
        res.end(JSON.stringify({ ok: true, ts: stamp + ".000202", channel: room, message: { ...params, user: self } }));
        break;
      default: res.end(JSON.stringify({ ok: false, error: "unsupported" }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing local address");
  const adapter = createSlackAdapter({
    apiUrl: "http://127.0.0.1:" + addr.port + "/api/",
    botToken: "xoxb-" + randomUUID(), botUserId: self, signingSecret: credential, userName: "library",
    mode: "webhook", webClientOptions: { retryConfig: { retries: 0 }, timeout: 5000 },
  });
  const bot = new Chat({ adapters: { slack: adapter }, state: createMemoryState(), userName: "library", logger: "error" });
  const addresses: ChannelAddress[] = [];
  const results: DeliveryStatus[] = [];
  const send = vi.fn(async () => ({ status: "completed" as const, ended: false, text: "Library hours", interactions: [], receipt: "r" }));
  const delivery = createChannelDelivery({
    channel: "slack", application: "desk", audience: account, ledger: createMemoryActionLedger(),
    async authorize(address) {
      addresses.push(address);
      if (address.sender !== user || !address.room.includes(room)) return;
      return { tenant: "org", principal: "member", binding: "one", mode: "reply" };
    },
    async conversation() { return { send, respond: send, async cancel() {} }; },
    project: text => text,
  });
  bot.onNewMention(createChatHandler({ delivery, adapter, audience: account, observe: status => results.push(status) }));
  async function submit(secret: string, time: number) {
    const body = JSON.stringify({
      type: "event_callback", team_id: account, api_app_id: "A00000001", event_time: stamp, event_id: "Ev01",
      event: { type: "app_mention", user, channel: room, ts, event_ts: ts, text: "<@" + self + "> Hours?" },
    });
    const signature = "v0=" + createHmac("sha256", secret).update("v0:" + time + ":" + body).digest("hex");
    const pending: Promise<unknown>[] = [];
    const result = await bot.webhooks.slack(new Request("https://example.test/events", {
      method: "POST", body, headers: {
        "content-type": "application/json", "x-slack-request-timestamp": String(time), "x-slack-signature": signature,
      },
    }), { waitUntil(task) { pending.push(task); } });
    await Promise.all(pending);
    return result;
  }

  try {
    await bot.initialize();
    expect((await submit("incorrect", stamp)).ok).toBe(false);
    expect((await submit(credential, stamp - 901)).ok).toBe(false);
    expect(addresses).toHaveLength(0);
    expect((await submit(credential, stamp)).ok).toBe(true);
    expect(results).toEqual(["posted"]);
    expect((await submit(credential, stamp)).ok).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ channel: room, thread_ts: ts, text: "Library hours" });
    await checkNoticeAdapter(adapter, addresses[0]!);
    expect(posts).toHaveLength(2);
    expect(posts[1]).toMatchObject({ channel: room, thread_ts: ts, text: "Ready for pickup" });
  } finally {
    await bot.shutdown();
    server.closeAllConnections();
    server.close();
  }
}, 30_000);
