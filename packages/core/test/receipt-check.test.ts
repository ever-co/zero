/** 059 FR-012..013. Release checks use caller-supplied, private views only. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compareReceipts, type ConversationSnapshot } from "../src/index.js";

type Turn = ConversationSnapshot["turns"][number];
const fixture = JSON.parse(readFileSync(new URL(
  "../../../docs/specs/059-agent-operations/receipt-check-v1.json", import.meta.url,
), "utf8")) as {
  turns: Record<string, Pick<Turn, "receipts" | "turnId" | "status" | "text">>;
  cases: Array<{ before: string[]; after: string[]; accepted: string[]; expected: string[] }>;
};

function snapshot(keys: string[], ended = false): ConversationSnapshot {
  return { ended, turns: keys.map(key => ({
    ...fixture.turns[key]!, message: "private input", files: [], pending: [],
  })) };
}

it.each(fixture.cases)("compares accepted receipts across two private snapshots %#", scenario => {
  const prior = snapshot(scenario.before), current = snapshot(scenario.after);
  const original = JSON.stringify([prior, current, scenario.accepted]);
  const result = compareReceipts(prior, current, scenario.accepted);
  expect(result).toEqual(scenario.expected);
  expect(Object.isFrozen(result)).toBe(true);
  expect(JSON.stringify([prior, current, scenario.accepted])).toBe(original);
});

it("does not interpret an unsupported provider status as a settled delivery", () => {
  const unknown = snapshot(["run"]);
  const turn = { ...unknown.turns[0]!, status: "deferred" as Turn["status"] };
  expect(compareReceipts(unknown, { ...unknown, turns: [turn] }, ["a"])).toEqual(["unverified"]);
});

it("refuses an ended session with unfinished work and an empty reference", () => {
  expect(compareReceipts(snapshot(["ask"]), snapshot(["run"], true), ["a", ""])).toEqual(["unverified", "unverified"]);
});
