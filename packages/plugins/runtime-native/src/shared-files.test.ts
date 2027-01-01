/** 062 FR-010. Shared admission through real session controls. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { makeOutput } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore } from "./index.js";

type Case = { name: string; type: string; count: number; size: number; sample: string; allow: boolean };
const cases: Case[] = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/062-rust-agent/attachments-v1.json", import.meta.url), "utf8",
));

it.each(cases)("$name $type $count × $size $sample", async item => {
  let calls = 0;
  const store = memorySessionStore();
  const runtime = makeNativeRuntime({
    async generate() {
      calls++;
      return makeOutput({
        plan: { type: "text", props: { text: "done" } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, { store, scope: () => ({ application: "desk", tenant: "org", principal: "owner" }) });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  const files = Array.from({ length: item.count }, (_, i) => ({
    filename: item.sample === "collision" ? (i ? "DOC.txt" : "doc.txt")
      : item.count > 1 ? item.name.replace("N", String(i)) : item.name,
    mediaType: item.type, data: Buffer.alloc(item.size, item.sample === "utf8" ? 255 : item.sample === "nul" ? 0 : 65),
  }));
  const delivery = session.conversation.attachments!.send("read", files);
  if (item.allow) expect((await delivery).status).toBe("completed");
  else await expect(delivery).rejects.toThrow();
  expect(calls).toBe(item.allow ? 1 : 0);
  expect(session.conversation.transcript().cursor).toBe(calls);
  store.close();
});
