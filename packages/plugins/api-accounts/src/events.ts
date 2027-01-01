/** 065 FR-006. Delivery identity comes from a verified envelope. Authority comes from a stored subscription. */
import { createHash } from "node:crypto";
import { brandUntrusted, type Untrusted } from "@ever-zero/core";
import { verifyWebhookSignature, type ActionLedger, type VerifyWebhookOptions } from "@ever-zero/runtime";
import { accountBinding, identifier, type Account } from "./account.js";

export interface EventAddress {
  readonly source: string;
  readonly subscription: string;
}
export interface Subscription extends EventAddress {
  readonly topic: string;
  readonly owner: Account;
}
export type EventContent =
  | { readonly kind: "event"; readonly topic: string; readonly event: string; readonly data: Record<string, unknown> }
  | { readonly kind: "gap" | "terminated" };
export type VerifiedEvent = EventAddress & { readonly delivery: string } & EventContent;
export type EventVerifier = (request: Request) => Promise<VerifiedEvent | undefined>;

export interface ReceiverOptions extends Subscription {
  readonly url: string;
  readonly ledger: ActionLedger;
  readonly verify: EventVerifier;
  /** Verify active registration and current account binding. Never route by payload fields. */
  active(subscription: Subscription): Promise<boolean>;
  /** Durably enqueue or commit with this stable key before resolving. */
  accept(subscription: Subscription, key: string, value: Untrusted<EventContent>): Promise<void>;
}

function digest(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function content(event: VerifiedEvent): EventContent | undefined {
  if (event.kind === "gap" || event.kind === "terminated") return { kind: event.kind };
  if (event.kind !== "event" || !identifier(event.topic) || !identifier(event.event) ||
      !event.data || typeof event.data !== "object" || Array.isArray(event.data)) return;
  return { kind: "event", event: event.event, topic: event.topic, data: event.data };
}

async function bounded(request: Request) {
  const stream = request.body?.getReader();
  if (!stream) return;
  const bytes = new Uint8Array(65_536);
  let length = 0;
  try {
    for (;;) {
      const part = await stream.read();
      if (part.done) break;
      if (length + part.value.byteLength > bytes.length) {
        void stream.cancel().catch(() => undefined);
        return;
      }
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
  } finally { stream.releaseLock(); }
  if (!length) return;
  return new Request(request.url, {
    method: "POST", headers: request.headers, body: bytes.slice(0, length), signal: request.signal,
  });
}

/** Mount one saved subscription. Validate raw bytes before inspecting the destination. */
export function createSubscriptionReceiver(options: ReceiverOptions) {
  const { source, subscription, topic, url, ledger, active, accept, verify } = options;
  const endpoint = new URL(url);
  if (![source, subscription, topic].every(identifier) || endpoint.protocol !== "https:" ||
      url !== endpoint.origin + endpoint.pathname) throw new TypeError("Invalid subscription");
  const owner = accountBinding(options.owner);
  const binding = Object.freeze({ source, subscription, topic, owner });

  return async (request: Request): Promise<Response> => {
    const reply = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
    if (request.method !== "POST" || request.url !== url || request.headers.has("content-encoding") ||
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return reply(400);
    try {
      const copy = await bounded(request);
      if (!copy || request.signal.aborted) return reply(400);
      const event = await verify(copy);
      if (!event || event.source !== source || event.subscription !== subscription || !identifier(event.delivery)) {
        return reply(401);
      }
      const value = content(event);
      if (!value || (value.kind === "event" && value.topic !== topic)) return reply(400);
      if (await active(binding) !== true) return reply(410);
      if (request.signal.aborted) return reply(503);
      const key = digest(["api.event.v1", owner.subject.application, source, subscription, event.delivery]);
      const receipt = await ledger.run({
        scope: key, fingerprint: digest([binding, value]),
        async mutate() {
          if (await active(binding) !== true || request.signal.aborted) throw new Error("Inactive subscription");
          await accept(binding, key, brandUntrusted(value));
          return { status: 200, body: "accepted", invalidate: false };
        },
        async invalidate() {},
      });
      if (receipt.status === 409) return reply(409);
      if (receipt.status !== 200 || receipt.body !== "accepted" || receipt.invalidate) return reply(503);
      return reply(await active(binding) === true ? 204 : 410);
    } catch { return reply(503); }
  };
}

/** For operators with a signed, timestamped JSON sender and a dedicated secret per source. */
export function signedEvents(config: Pick<VerifyWebhookOptions, "secretName" | "secrets" | "now">): EventVerifier {
  const { secretName, secrets, now } = config;
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(secretName)) throw new TypeError("Expected a credential name");
  return async request => {
    const timestamp = request.headers.get("x-timestamp") ?? "";
    const signature = request.headers.get("x-signature") ?? "";
    if (!/^[0-9]{1,14}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return;
    const time = now ? now() : Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(time)) return;
    const body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await request.arrayBuffer());
    const headers = { "x-timestamp": timestamp, "x-signature": signature };
    if (!await verifyWebhookSignature({ headers, body }, { secretName, secrets, now: () => time, toleranceSeconds: 300 })) return;
    let input: VerifiedEvent;
    try { input = JSON.parse(body); } catch { return; }
    if (!input || typeof input !== "object") return;
    const keys = ["source", "subscription", "delivery", "kind"];
    if (input.kind === "event") keys.push("event", "topic", "data");
    if (Object.keys(input).some(k => !keys.includes(k))) return;
    return input;
  };
}
