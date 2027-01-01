/** 066 FR-001, 038 FR-004. Verify exact UTF-8 bytes before decoding any event fields. */
import { verifyWebhookSignature, type VerifyWebhookOptions } from "@ever-zero/runtime";
import type { ChannelAddress, ChannelDelivery, ChannelEvent, DeliveryStatus } from "./delivery.js";

export interface SignedChannel {
  readonly url: string;
  readonly channel: string;
  readonly audience: string;
  readonly verification: Pick<VerifyWebhookOptions, "secretName" | "secrets" | "now">;
  readonly delivery: ChannelDelivery;
  post(address: ChannelAddress, text: string): Promise<void>;
}

async function read(request: Request) {
  const stream = request.body?.getReader();
  if (!stream) return;
  const bytes = new Uint8Array(65_536);
  let length = 0;
  try {
    for (;;) {
      const part = await stream.read();
      if (part.done) break;
      if (part.value.length + length > bytes.length) {
        void stream.cancel().catch(() => {});
        return;
      }
      bytes.set(part.value, length);
      length += part.value.length;
    }
  } finally { stream.releaseLock(); }
  // Preserve a BOM through verification. JSON.parse will reject it.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
}

/** Call with the original request, before any body parser or normalization. */
export function createSignedChannel({ url, verification, channel, audience, delivery, post }: SignedChannel) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.href !== endpoint.origin + endpoint.pathname ||
      !/^[A-Z][A-Z0-9_]*$/.test(verification.secretName)) throw new TypeError("Invalid channel configuration");
  const { secretName, secrets, now } = verification;
  return async (request: Request): Promise<DeliveryStatus> => {
    if (request.method !== "POST" || request.url !== endpoint.href || request.headers.has("content-encoding") ||
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return "invalid";
    const timestamp = request.headers.get("x-timestamp") ?? "";
    const signature = request.headers.get("x-signature") ?? "";
    if (!/^[0-9]{1,14}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return "denied";
    let input: ChannelEvent;
    try {
      const body = await read(request);
      if (!body) return "invalid";
      const headers = { "x-timestamp": timestamp, "x-signature": signature };
      const current = now ? now() : Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(current) || !await verifyWebhookSignature({ headers, body }, {
        secretName, secrets, now: () => current, toleranceSeconds: 300,
      })) return "denied";
      input = JSON.parse(body);
    } catch { return "invalid"; }
    if (!input || input.channel !== channel || input.audience !== audience) return "denied";
    const fields = ["channel", "audience", "room", "thread", "sender", "event", "text", "revision"];
    if (Object.keys(input).some(k => !fields.includes(k))) return "invalid";
    const { room, thread, sender } = input;
    const address = Object.freeze({ channel, audience, room, thread, sender });
    return delivery.verified(input, text => post(address, text));
  };
}
