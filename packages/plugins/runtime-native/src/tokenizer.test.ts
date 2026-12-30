/** 075. Same literal strings as the optional Rust encoders. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { makeOutput } from "@ever-zero/core";
import { loadTextCounter } from "./tokenizer.js";
import { makeNativeRuntime, memorySessionStore } from "./index.js";

const examples: [string, number, number][] = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/075-model-context/text-v1.json", import.meta.url,
), "utf8"));

it.each(["o200k_base", "cl100k_base"] as const)("counts ordinary %s text and guards a native prompt", async encoding => {
  const count = await loadTextCounter(encoding);
  for (const [text, o, cl] of examples) expect(count(text)).toBe(encoding === "o200k_base" ? o : cl);
  expect(() => count("\ud800")).toThrow("Invalid");
  expect(() => count("é".repeat(131073))).toThrow("oversized");

  const generate = vi.fn(async () => makeOutput({
    plan: { type: "text", props: { text: "ok" } },
    schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
  }));
  const host = makeNativeRuntime({ generate, async *stream() {} }, {
    store: memorySessionStore(), scope: () => ({ application: "desk", tenant: "org", principal: "reader" }),
    contextWindow: { capacityTokens: 128, outputTokens: 32, count: view => count(view.prompt) },
  });
  const session = (await host.sessions.openSession({ kind: "in-process" })).conversation;
  expect((await session.send("你好，世界！")).text).toBe("ok");
  expect((await session.send("你好，世界！".repeat(100))).status).toBe("failed");
  expect(generate).toHaveBeenCalledOnce();
}, 30000);

it("does not map arbitrary model names to a vocabulary", async () => {
  await expect(loadTextCounter("guess" as never)).rejects.toThrow("Unknown");
});
