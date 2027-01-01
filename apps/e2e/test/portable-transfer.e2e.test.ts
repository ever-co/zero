/** 059 FR-008. Two native hosts sharing a private action ledger across a restart. */
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeOutput, type AgentProvider } from "@ever-zero/core";
import { createSqliteActionLedger, transferConversation, type TransferHost } from "@ever-zero/runtime";
import { expect, it } from "vitest";
import { z } from "zod";
import { makeNativeRuntime, sqliteSessionStore } from "../../../packages/plugins/runtime-native/src/index.js";

it("keeps the previous discussion in the receiving thread and rechecks access after restart", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-transfer-"));
  const file = (name: string) => join(dir.path, name);
  const scope = { application: "desk", tenant: "org", principal: "reader" };
  const handle = { kind: "in-process" } as const;
  const prompts: string[] = [];
  function agent(text: string): AgentProvider {
    return {
      async generate(prompt) {
        prompts.push(typeof prompt === "string" ? prompt : String(prompt.intent));
        return makeOutput({ plan: { type: "text", props: { text } }, schema: z.unknown() });
      },
      async *stream(prompt, opts) { yield { kind: "final", output: await this.generate(prompt, opts) }; },
    };
  }
  async function boot() {
    const store = await sqliteSessionStore(file("sessions"));
    const ledger = await createSqliteActionLedger({ filename: file("receipts") });
    const origin = makeNativeRuntime(agent("private details café 🌿 unused"), { store, scope: () => scope });
    const target = makeNativeRuntime(agent("receiver only"), { store, scope: () => scope });
    return { origin, target, ledger, close() { ledger.close(); store.close(); } };
  }
  let worker = await boot();
  try {
    const source = await worker.origin.sessions.openSession(handle);
    const destination = await worker.target.sessions.openSession(handle);
    const evidence = await source.conversation.send("private original");
    await destination.conversation.send("earlier note");
    const request = {
      ...scope, idempotencyKey: "once", source: source.id, destination: destination.id,
      mode: "existing" as const, receipt: evidence.receipt, question: "Please describe", excerpt: "café 🌿",
    };
    let allowed = true, attachments = 0;
    const ids: string[] = [];
    function host(): TransferHost {
      return {
        ledger: worker.ledger,
        authorizeSource: async r => r.source === source.id,
        authorizeDestination: async r => r.destination === destination.id && allowed,
        async source(r) { return (await worker.origin.sessions.resumeSession(handle, r.source)).conversation; },
        async destination(r) {
          attachments++;
          return (await worker.target.sessions.resumeSession(handle, r.destination)).conversation;
        },
        review: async r => r.excerpt === request.excerpt && r.question === request.question,
        accepted(_r, id) { ids.push(id); },
      };
    }
    expect(await transferConversation({ ...request, mode: "new", idempotencyKey: "occupied" }, host())).toBe("denied");
    expect(await transferConversation(request, host())).toBe("completed");
    worker.close();
    worker = await boot();
    expect(await transferConversation(request, host())).toBe("completed");
    allowed = false;
    expect(await transferConversation(request, host())).toBe("denied");
    expect(attachments).toBe(2);
    expect(ids).toHaveLength(1);
    expect(prompts).toHaveLength(3);
    const last = prompts[2]!;
    expect(last).toContain("earlier note");
    expect(last).toContain("café 🌿");
    expect(last).not.toContain("private original");
    expect(last).not.toContain("private details");
    expect(last).not.toContain("unused");
    const resumed = await worker.target.sessions.resumeSession(handle, destination.id);
    expect((await resumed.conversation.inspect!()).turns).toHaveLength(2);
    expect((await resumed.conversation.recover!(ids[0]!))?.text).toBe("receiver only");
  } finally {
    worker.close();
  }
  const bytes = readFileSync(file("receipts"));
  for (const secret of ["café", "Please describe", "private original", "receiver only"]) {
    expect(bytes.includes(secret)).toBe(false);
  }
});
