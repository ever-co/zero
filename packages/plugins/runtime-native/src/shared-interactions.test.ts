/** 059 FR-002, 062 FR-009. The Rust host consumes these decisions too. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeOutput, type GenOpts, type Prompt } from "@ever-zero/core";
import {
  makeNativeRuntime, memorySessionStore, sqliteSessionStore, type NativeInteractionPolicy, type NativeInteractionRequest,
} from "./index.js";

type Case = { kind: string; value: string; mode: string; expected: string };
const cases: Case[] = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/062-rust-agent/continuations-v1.json", import.meta.url), "utf8",
));
const handle = { kind: "in-process" } as const;

function request(kind: string): NativeInteractionRequest {
  const prompt = "Continue?";
  switch (kind) {
    case "sign-in": return { kind, prompt, connection: "library" };
    case "budget": return { kind, prompt, maxTokens: 17 };
    case "approval": return { kind, prompt };
    case "text": return { kind: "question", prompt };
    case "question": return { kind, prompt, choices: [{ id: "East", label: "East library" }] };
    default: throw new Error("Unknown request");
  }
}

describe.each(["memory", "sqlite"])("shared continuation contract on %s", driver => {
  it.each(cases)("$kind $mode $value → $expected", async ({ kind, value, mode, expected }) => {
    const store = driver === "memory" ? memorySessionStore() : await sqliteSessionStore(":memory:");
    let owner = "reader";
    let calls = 0;
    const interactions: NativeInteractionPolicy = {
      id: "v1", ttlMs: 60_000, request: () => request(kind),
      validate: () => mode !== "refuse", verifyPrerequisite: () => mode === "verify",
    };
    const host = (id: string) => makeNativeRuntime({
      async generate(prompt: Prompt, opts?: GenOpts) {
        calls++;
        if (kind === "question") expect(prompt).toContain("East library");
        if (kind === "text") expect(prompt).toContain(value);
        if (kind === "budget") expect(opts?.maxTokens).toBe(17);
        return makeOutput({
          plan: { type: "text", props: { text: "done" } },
          schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
        });
      },
      async *stream() {},
    }, { store, interactions: { ...interactions, id }, scope: () => ({
      application: "app", tenant: "org", principal: owner,
    }) }).sessions;
    try {
      const session = await host("v1").openSession(handle);
      const paused = await session.conversation.send("request", { idempotencyKey: "once" });
      expect(paused.status).toBe("awaiting-input");
      const interactionId = paused.interactions[0]!.id;
      const { conversation } = await host(mode === "replace" ? "v2" : "v1").resumeSession(handle, session.id);
      if (mode === "withdraw") await conversation.withdraw!(interactionId);
      if (mode === "cancel") await conversation.cancel(paused.receipt);
      if (mode === "guest") owner = "guest";
      const respond = () => conversation.respond([mode === "text" ? { interactionId, text: value } : { interactionId, optionId: value }]);
      const errors = {
        stale: /Stale/, invalid: /Invalid/, rejected: /rejected/, foreign: /unavailable/,
      };
      if (Object.hasOwn(errors, expected)) {
        await expect(respond()).rejects.toThrow(errors[expected as keyof typeof errors]);
      } else {
        const outcome = await respond();
        expect(outcome).toMatchObject({ status: expected, receipt: paused.receipt });
        expect(await respond()).toEqual(outcome);
        expect(await conversation.send("request", { idempotencyKey: "once" })).toEqual(outcome);
      }
      expect(calls).toBe(expected === "completed" ? 1 : 0);
    } finally { store.close(); }
  });
});
