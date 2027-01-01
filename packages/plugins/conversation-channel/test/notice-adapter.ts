import type { Adapter } from "chat";
import { expect } from "vitest";
import { createMemoryActionLedger } from "@ever-zero/runtime";
import { createNoticeDelivery, type ChannelAddress } from "../src/index.js";
import { createChatNoticePoster } from "../src/chat.js";

/** Only called inside local transport fixtures after a verified inbound event. */
export async function checkNoticeAdapter(adapter: Adapter, address: ChannelAddress) {
  const { channel, audience, room, thread } = address;
  let approved = false;
  let target = "wrong";
  const send = createNoticeDelivery({
    channel, audience, now: () => 1, ledger: createMemoryActionLedger(),
    authorize: async () => approved ? {
      mode: "notify", binding: "v1", channel, audience, room: target, thread, expiresAt: 2,
    } : undefined,
    post: createChatNoticePoster({ adapter, audience }),
  });
  const request = { application: "desk", tenant: "west", principal: "pat", occurrence: "ready",
    subscription: "holds", text: "Ready for pickup" };
  const deliver = () => send(request, () => true);
  expect(await deliver()).toBe("denied");
  approved = true;
  expect(await send({ ...request, occurrence: "mismatch" }, () => true)).toBe("denied");
  target = room;
  expect(await deliver()).toBe("posted");
  expect(await deliver()).toBe("posted");
  approved = false;
  expect(await deliver()).toBe("denied");
}
