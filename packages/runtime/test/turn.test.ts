/** Shared TypeScript and Rust settlement cases, 059 FR-001..002. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createTurnConsumer,
  TurnProtocolError,
  type TurnFrame,
  type TurnReceipt,
} from "../src/index.js";

const fixtures = readFileSync(new URL("./fixtures/turn-v1.tsv", import.meta.url), "utf8")
  .trimEnd().split(/\r?\n/).slice(1).map((line) => line.split("\t"));

const receipt: TurnReceipt = {
  version: 1, tenantId: "tenant", sessionId: "session", turnId: "turn", deliveryId: "delivery",
};

function parse(item: string): TurnFrame<string> {
  const [seq, kind, value = "", mismatch] = item.split(":");
  const scope = { ...receipt };
  switch (mismatch) {
    case "tenant": scope.tenantId += "2"; break;
    case "session": scope.sessionId += "2"; break;
    case "turn": scope.turnId += "2"; break;
    case "delivery": scope.deliveryId += "2"; break;
    case "version": scope.version = 2 as 1; break;
    case undefined: break;
    default: throw new Error("Unknown fixture scope");
  }
  const base = { receipt: scope, sequence: Number(seq) };
  switch (kind) {
    case "text": return { ...base, kind, text: value };
    case "tool": return { ...base, kind, name: value };
    case "result": return { ...base, kind, value };
    case "paused": return { ...base, kind, interactionId: value };
    case "completed":
    case "failed":
    case "cancelled": return { ...base, kind };
    default: throw new Error("Unknown fixture event");
  }
}

function run(after: string, frames: string, progress: string[]): string {
  const consumer = createTurnConsumer<string>(receipt, after === "-" ? undefined : Number(after));
  try {
    for (const item of frames.split(" ").filter((frame) => frame !== "-")) {
      const shown = consumer.push(parse(item));
      if (shown?.kind === "text") progress.push("text:" + shown.text);
      if (shown?.kind === "tool") progress.push("tool:" + shown.name);
    }
    const result = consumer.finish();
    if (result.kind === "completed") return "completed:" + result.value;
    if (result.kind === "paused") return "paused:" + result.interactionId;
    return result.kind;
  } catch (error) {
    if (!(error instanceof TurnProtocolError)) throw error;
    return "error:" + error.code;
  } finally {
    expect(() => consumer.finish()).toThrow(/closed/);
  }
}

describe("turn-v1", () => {
  it.each(fixtures)("%s", (_name, after, events, shown, expected) => {
    const progress: string[] = [];
    expect(run(after, events, progress)).toBe(expected);
    expect(progress.join(",") || "-").toBe(shown);
  });

  it("holds an immutable snapshot until a clean completion", () => {
    const consumer = createTurnConsumer<{ text: string }>(receipt);
    const value = { text: "original" };
    expect(consumer.push({ receipt, sequence: 0, kind: "result", value })).toBeUndefined();
    value.text = "changed";
    expect(consumer.push({ receipt, sequence: 1, kind: "completed" })).toBeUndefined();
    expect(consumer.finish()).toEqual({ kind: "completed", value: { text: "original" } });
  });

  it("rejects malformed or uncloneable data without leaking candidate contents", () => {
    const consumer = createTurnConsumer(receipt);
    expect(() => consumer.push({ receipt, sequence: 0, kind: "result", value: () => "private" }))
      .toThrow(new TurnProtocolError("invalid-frame"));
    expect(() => consumer.finish()).toThrow(/closed/);
    expect(() => createTurnConsumer({ ...receipt, tenantId: "" })).toThrow(/invalid-receipt/);
    expect(() => createTurnConsumer(receipt, -1)).toThrow(/stale-frame/);
    expect(() => createTurnConsumer(receipt).push({ receipt, sequence: 1.5, kind: "failed" }))
      .toThrow(/stale-frame/);
  });
});
