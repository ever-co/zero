/** 066 FR-009–012. Authorized follow-ups from trusted application workers. */
import { createHash } from "node:crypto";
import type { ActionLedger } from "@ever-zero/runtime";

export interface NoticeSubject {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
  /** Stable and unique per intended delivery, across all transports. */
  readonly occurrence: string;
  readonly subscription: string;
}

export interface NoticeGrant {
  readonly mode: "notify";
  readonly binding: string;
  readonly channel: string;
  readonly audience: string;
  readonly room: string;
  readonly thread: string;
  /** UTC epoch milliseconds, exclusive. */
  readonly expiresAt: number;
}

export type NoticeRequest = NoticeSubject & { readonly text: string };
export type NoticeEffect = "posted" | "denied" | "indeterminate";
export type NoticeStatus = NoticeEffect | "invalid" | "conflict" | "pending";
export type NoticePoster = (destination: NoticeGrant, text: string, operation: string) => Promise<NoticeEffect>;

export interface NoticeOptions {
  readonly ledger: ActionLedger;
  readonly channel: string;
  readonly audience: string;
  readonly now: () => number;
  /** Resolve from current subscription, membership and account state. */
  readonly authorize: (subject: NoticeSubject) => Promise<NoticeGrant | undefined>;
  readonly post: NoticePoster;
}

function valid(value: unknown, text = false): value is string {
  return typeof value === "string" && value.length <= (text ? 4096 : 512) &&
    /[^\s\u0085]/u.test(value) && !/[\u0000-\u0008\u000b-\u001f\u007f\ud800-\udfff]/u.test(value) &&
    (text || !/[\t\n]/u.test(value)) && Buffer.byteLength(value) <= (text ? 4096 : 512);
}

function hash(values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

/** Derive an operator lookup key from a verified request and original grant. */
export function noticeReceipt(request: NoticeRequest, grant: NoticeGrant) {
  const { application, tenant, principal, occurrence, subscription, text } = request;
  const { binding, channel, audience, room, thread } = grant;
  const scope = hash(["notice-v1", application, tenant, principal, occurrence]);
  const fingerprint = hash([subscription, binding, channel, audience, room, thread, text]);
  return Object.freeze({ scope, fingerprint, operation: hash([scope, fingerprint]) });
}

export function createNoticeDelivery({ ledger, channel, audience, now, authorize, post }: NoticeOptions) {
  const current = (grant: NoticeGrant) => {
    const time = now();
    return Number.isSafeInteger(time) && time >= 0 &&
      Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > time;
  };
  async function access(subject: NoticeSubject) {
    const result = await authorize(subject);
    if (!result) return;
    const { mode, binding, channel: provider, audience: installation, room, thread, expiresAt } = result;
    if (mode !== "notify" || provider !== channel || installation !== audience ||
        ![binding, channel, audience, room, thread].every(v => valid(v))) return;
    const grant = Object.freeze({ mode, binding, channel, audience, room, thread, expiresAt });
    return current(grant) ? grant : undefined;
  }

  /** Pass the scheduler's lease check or an equivalent host guard. */
  return async function deliver(request: NoticeRequest, active: () => boolean | Promise<boolean>): Promise<NoticeStatus> {
    if (!request || typeof active !== "function") return "invalid";
    const { application, tenant, principal, occurrence, subscription, text } = request;
    if (![application, tenant, principal, occurrence, subscription].every(v => valid(v)) || !valid(text, true)) return "invalid";
    const subject = Object.freeze({ application, tenant, principal, occurrence, subscription });
    const input = { ...subject, text };
    try {
      const first = await access(subject);
      if (!first) return "denied";
      const { scope, fingerprint, operation } = noticeReceipt(input, first);
      const result = await ledger.run({
        scope, fingerprint,
        async mutate() {
          let body: NoticeEffect = "indeterminate";
          try {
            const grant = await access(subject);
            if (!grant || noticeReceipt(input, grant).fingerprint !== fingerprint ||
                await active() !== true || !current(grant)) {
              body = "denied";
            } else {
              const ack = await post(grant, text, operation);
              if (ack === "posted" || ack === "denied") body = ack;
            }
          } catch { /* An unconfirmed effect cannot be retried automatically. */ }
          return { status: 200, body, invalidate: false };
        },
        async invalidate() {},
      });
      if (result.status === 409) return "conflict";
      if (result.status === 503) return "pending";
      return result.status === 200 && (result.body === "posted" || result.body === "denied")
        ? result.body : "indeterminate";
    } catch { return "indeterminate"; }
  };
}
