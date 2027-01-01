/**
 * 066 FR-001–004. Trusted transport adapters invoke this boundary only after verifying a callback.
 * A transport identity is a lookup hint. Membership and session ownership belong to the host.
 */
import { createHash } from "node:crypto";
import { selectDocuments, type ChannelDocument, type ChannelDocumentInfo } from "./documents.js";
import type { ConversationControls, ConversationReply } from "@ever-zero/core";
import type { ActionLedger, ActionRecord } from "@ever-zero/runtime";

export interface ChannelAddress {
  readonly channel: string;
  readonly audience: string;
  readonly room: string;
  readonly thread: string;
  readonly sender: string;
}

export interface ChannelEvent extends ChannelAddress {
  /** Stable for a provider event in this installation, including retries. */
  readonly event: string;
  /** A verified edit requires an explicit new revision. */
  readonly revision?: string;
  readonly text: string;
  readonly documents?: readonly ChannelDocument[];
}

export interface ChannelGrant {
  readonly tenant: string;
  readonly principal: string;
  /** Rotate on session, provider or access-policy change. */
  readonly binding: string;
  readonly mode: "listen" | "reply";
}

export interface ChannelOptions {
  readonly application: string;
  readonly channel: string;
  readonly audience: string;
  readonly ledger: ActionLedger;
  /** Check installation, room, thread, sender, revocation and audience on each lookup. */
  authorize(address: Readonly<ChannelAddress>): Promise<ChannelGrant | undefined>;
  /** Default deny. Inspect detached metadata only, never provider credentials or callbacks. */
  authorizeDocuments?(address: Readonly<ChannelAddress>, grant: ChannelGrant,
    files: readonly ChannelDocumentInfo[]): Promise<boolean>;
  /** Open only a session whose full binding the host has verified independently. */
  conversation(address: Readonly<ChannelAddress>, grant: ChannelGrant): Promise<ConversationControls | undefined>;
  /** An intentional publication decision. Return undefined to stay silent. */
  project(text: string, address: Readonly<ChannelAddress>): string | undefined;
}

export type DeliveryStatus = "posted" | "silent" | "pending" | "conflict" | "denied" | "invalid" | "indeterminate";
export interface ChannelDelivery {
  /** A trusted adapter must verify the request and bind publication to this same destination. */
  verified(event: ChannelEvent, post: (text: string) => Promise<void>): Promise<DeliveryStatus>;
}

function field(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value) &&
    Buffer.byteLength(value) <= 512;
}
function display(value: unknown, limit: number): value is string {
  return typeof value === "string" && !!value.trim() && !/[\0\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
}
function hash(values: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
function record(body: DeliveryStatus): ActionRecord {
  return { status: 200, body, invalidate: false };
}

export function createChannelDelivery(options: ChannelOptions): ChannelDelivery {
  const { application, channel, audience, ledger, authorize, authorizeDocuments, conversation, project } = options;
  if (![application, channel, audience].every(field)) throw new TypeError("Invalid channel installation");

  async function access(address: ChannelAddress) {
    const permission = await authorize(address);
    if (!permission) return;
    const { tenant, principal, binding, mode } = permission;
    if (![tenant, principal, binding].every(field) || (mode !== "reply" && mode !== "listen")) return;
    return Object.freeze({ tenant, principal, binding, mode });
  }

  return {
    async verified(input, post) {
      if (!input || input.channel !== channel || input.audience !== audience) return "denied";
      const { room, thread, sender, text, event, revision } = input;
      if (![room, thread, sender, event].every(field) || (revision !== undefined && !field(revision)) ||
          !display(text, 8192) || typeof post !== "function") return "invalid";
      const address = Object.freeze({ channel, audience, room, thread, sender });
      try {
        const documents = input.documents === undefined ? undefined : selectDocuments(input.documents);
        if (input.documents !== undefined && !documents) return "invalid";
        const grant = await access(address);
        if (!grant) return "denied";
        const binding = hash([address, grant]);
        const scope = hash(["channel-v1", application, channel, audience, event, revision]);
        const permitted = async () => !documents || grant.mode === "listen" ||
          (await authorizeDocuments?.(address, grant, documents.metadata)) === true;
        if (!await permitted()) return "denied";
        const fingerprint = documents ? hash([binding, text, documents.metadata]) : hash([binding, text]);
        const current = async () => {
          const latest = await access(address);
          return !!latest && hash([address, latest]) === binding && await permitted();
        };
        const outcome = await ledger.run({
          scope, fingerprint,
          async mutate() {
            if (grant.mode === "listen") return record("silent");
            try {
              if (!await current()) return record("denied");
              const controls = await conversation(address, grant);
              if (!controls || !await current()) return record("denied");
              const send = { policy: "queue" as const, idempotencyKey: hash([scope, fingerprint]) };
              let answer: ConversationReply;
              if (documents) {
                const transport = controls.attachments;
                if (!transport) return record("denied");
                const files = await documents.read(transport.mediaTypes, current);
                if (typeof files === "string") return record(files);
                if (!await current()) return record("denied");
                answer = await transport.send(text, files, send);
              } else answer = await controls.send(text, send);
              if (answer.status === "awaiting-input") return record("pending");
              if (answer.status !== "completed") return record("indeterminate");
              if (!answer.text) return record("silent");
              if (!display(answer.text, 16_384)) return record("invalid");
              if (!await current()) return record("denied");
              const content = project(answer.text, address);
              if (content === undefined) return record("silent");
              if (!display(content, 16_384)) return record("invalid");
              if (!await current()) return record("denied");
              await post(content);
              return record("posted");
            } catch {
              // Publication may have reached the destination. Do not retry on a timeout.
              return record("indeterminate");
            }
          },
          async invalidate() {},
        });
        if (outcome.status === 409) return "conflict";
        if (outcome.status === 503) return "pending";
        switch (outcome.body) {
          case "posted": case "silent": case "pending": case "denied": case "invalid":
            return outcome.body;
          default: return "indeterminate";
        }
      } catch {
        return "indeterminate";
      }
    },
  };
}
