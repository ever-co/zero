/** 063 FR-009/010. Match complete history frames with the Rust runtime. */
import { readFileSync } from "node:fs";
import { makeOutput, type Prompt } from "@ever-zero/core";
import { expect, it } from "vitest";
import { makeNativeRuntime, memorySessionStore } from "./index.js";

const cases: { messages: string[]; maxBytes: number; keep: number }[] = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/063-turn-composition/history-v1.json", import.meta.url), "utf8",
));

it.each(cases)("bounds history for $messages at $maxBytes bytes", async ({ messages, maxBytes, keep }) => {
  let latest: Prompt = "";
  const runtime = makeNativeRuntime({
    async generate(prompt) {
      latest = prompt;
      return makeOutput({
        plan: { type: "text", props: { text: "done" } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, {
    store: memorySessionStore(), scope: () => ({ application: "desk", tenant: "north", principal: "owner" }),
    limits: { maxHistoryBytes: maxBytes },
  });
  const { conversation } = await runtime.sessions.openSession({ kind: "in-process" });
  for (const message of [...messages, "current"]) {
    expect((await conversation.send(message)).status).toBe("completed");
  }
  const prompt = latest as Prompt;
  const text = typeof prompt === "string" ? prompt : String(prompt.intent);
  const data = text.match(/<conversation-data>(.*?)<\/conversation-data>/u)?.[1];
  expect(JSON.parse(data ?? "[]")).toEqual(messages.slice(messages.length - keep)
    .map(user => ({ user, assistant: "done" })));
  expect(text).toContain("current");
  expect(conversation.transcript().turns.length).toBe(messages.length + 1);
});
