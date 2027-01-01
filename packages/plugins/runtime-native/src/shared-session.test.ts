/** 059 FR-001 and 062. Shared with the Rust agent crate. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeOutput, type Prompt } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore, sqliteSessionStore } from "./index.js";

type Step = {
  op: "open" | "inspect" | "send" | "recover" | "compact" | "clear" | "close";
  session: string;
  actor?: "otherApplication" | "otherTenant" | "otherPrincipal";
  message?: string;
  key?: string;
  receipt?: string;
  text?: string;
  turns?: number;
  cursor?: number;
  calls: number;
  expect: string;
};

const original: Step[] = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/062-rust-agent/conversation-v1.json", import.meta.url), "utf8",
));
const compact: { keep: number; steps: Step[] } = JSON.parse(readFileSync(
  new URL("../../../../docs/specs/063-turn-composition/compaction-v1.json", import.meta.url), "utf8",
));
const handle = { kind: "in-process" } as const;

describe.each(["memory", "sqlite"])("shared agent behavior with %s", kind => {
  it.each([
    { name: "sessions", steps: original, limits: {} },
    { name: "compaction", steps: compact.steps, limits: { contextTurns: compact.keep } },
  ])("$name — at most one inference per operation", async ({ steps, limits }) => {
    const store = kind === "memory" ? memorySessionStore() : await sqliteSessionStore(":memory:");
    let actor: Step["actor"];
    let calls = 0;
    const receipts = new Map<string, string>();
    const { sessions } = makeNativeRuntime({
      async generate(prompt: Prompt) {
        calls++;
        const value = typeof prompt === "string" ? prompt : String(prompt.intent);
        const message = JSON.parse(value.slice(value.lastIndexOf("Message: ") + "Message: ".length));
        if (message === "fail") throw new Error("Fixture failure");
        return makeOutput({
          plan: { type: "text", props: { text: "Echo: " + message } },
          schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
        });
      },
      async *stream() {},
    }, { store, limits, scope: () => ({
      application: actor === "otherApplication" ? "other" : "app",
      tenant: actor === "otherTenant" ? "other" : "tenant",
      principal: actor === "otherPrincipal" ? "other" : "owner",
    }) });

    async function apply(step: Step) {
      actor = step.actor;
      if (step.op === "open") {
        await sessions.openSession(handle, step.session);
        return "opened";
      }
      const session = await sessions.resumeSession(handle, step.session);
      const controls = session.conversation;
      switch (step.op) {
        case "inspect":
          expect((await controls.inspect!()).turns).toHaveLength(step.turns!);
          if (step.cursor !== undefined) expect(controls.transcript().cursor).toBe(step.cursor);
          return "inspected";
        case "send": {
          const result = await controls.send(step.message!, { idempotencyKey: step.key! });
          expect(result.text).toEqual(step.text);
          expect(result.receipt).toBeTruthy();
          if (receipts.has(step.receipt!)) expect(result.receipt).toBe(receipts.get(step.receipt!));
          else {
            expect([...receipts.values()]).not.toContain(result.receipt);
            receipts.set(step.receipt!, result.receipt);
          }
          return result.status;
        }
        case "recover": {
          const id = receipts.get(step.receipt!) ?? "absent";
          const reply = await controls.recover!(id);
          if (!reply) return "missing";
          expect(reply.receipt).toBe(id);
          expect(reply.text).toBe(step.text);
          return reply.status;
        }
        case "compact": await controls.compact(); return "compacted";
        case "clear": await controls.clear(); return "cleared";
        case "close": await sessions.closeSession(session); return "closed";
      }
    }

    try {
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) {
        const outcome = await apply(step).catch(error => {
          if (!(error instanceof Error)) throw error;
          if (error.message === "Session already exists") return "exists";
          if (error.message === "Session unavailable") return "unavailable";
          if (error.message === "Idempotency conflict") return "conflict";
          throw error;
        });
        expect(outcome, JSON.stringify(step)).toBe(step.expect);
        expect(calls, JSON.stringify(step)).toBe(step.calls);
      }
    } finally { store.close(); }
  });
});
