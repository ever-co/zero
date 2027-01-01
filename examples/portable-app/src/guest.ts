import { randomBytes, randomUUID } from "node:crypto";
import { createConversationAction, createMemoryActionLedger, type ActionAudit } from "@ever-zero/runtime";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { offline } from "./guide.js";

export const secret = () => randomBytes(32).toString("base64url");
const action = "guide.ask";

// A guest owns exactly one ephemeral runtime and session. No shared mutable caller.
export async function openNotebook(origin: string, isActive: (r: Request) => boolean, refresh: () => Promise<void>) {
  const identity = { tenantId: "lake", principalId: randomUUID(), grants: [action, action + ".upload"] };
  const store = memorySessionStore();
  const runtime = makeNativeRuntime(offline, {
    store, scope: () => ({ application: "field-guide", tenant: identity.tenantId, principal: identity.principalId }),
  });
  const handle = await runtime.boot({ options: {}, secret: () => undefined });
  await runtime.attach(handle);
  const session = await runtime.sessions.openSession(handle);
  const csrf = secret();
  const audit = new Map<string, { event: ActionAudit; receipt?: string }>();
  const send = createConversationAction({
    url: origin + "/ask", action, binding: session.id,
    ledger: createMemoryActionLedger({ maxEntries: 100 }),
    authenticate: request => isActive(request) ? identity : null,
    uploads: {
      html: true, mediaTypes: ["text/plain"], maxBytes: 65_536,
      verify(actor, files) {
        return actor.principalId === identity.principalId && files.every(file =>
          /\.txt$/i.test(file.filename) && !/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(new TextDecoder("utf-8", { fatal: true }).decode(file.data)));
      },
    },
    verifyCsrf: token => token === csrf,
    resolve: async actor => actor.tenantId === identity.tenantId && actor.principalId === identity.principalId
      ? session.conversation : undefined,
    audit: event => { audit.set(event.invocationId, { event }); },
    accepted: (actor, receipt) => { audit.get(actor.invocationId)!.receipt = receipt; },
    invalidate: refresh,
  });
  return {
    csrf, conversation: session.conversation, send, expires: Date.now() + 900_000,
    async close() {
      try {
        await runtime.sessions.closeSession(session);
      } finally {
        await runtime.teardown(handle);
        store.close();
      }
    },
  };
}
