/** §23, spec 059 FR-006. Admission, readback, usage and public reports. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { ConversationReply, ConversationSnapshot } from "@ever-zero/core";
import {
  conversationArtifacts, evaluateConversations, publishConversationReport,
  type EvaluationSession,
} from "../src/evaluations.js";

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(
  "../../../docs/specs/059-agent-operations/conversation-" + name + "-v1.json", import.meta.url), "utf8"));
const reply = (text: string): ConversationReply =>
  ({ receipt: "private-receipt", text, status: "completed", ended: false, interactions: [] });
const turn = { message: "private-input", includes: ["private-output"] };
const good = { turns: [turn] };

function fixture() {
  const close = vi.fn(async () => {});
  const send = vi.fn(async (message: string) => reply(message.includes("reading room")
    ? "The reading room opens at nine." : message.includes("garden") ? "The garden closes at sunset." : "private-output"));
  const recover = vi.fn(async () => reply("The reading room opens at nine."));
  const inspect = vi.fn(async (): Promise<ConversationSnapshot> =>
    ({ ended: false, turns: [], usage: { inputTokens: 10, outputTokens: 1, costUsd: 0.0000021 } }));
  const open = vi.fn(async (): Promise<EvaluationSession> => ({ controls: { send, recover, inspect }, close }));
  return { send, recover, inspect, close, open };
}

it("matches the shared case report and JUnit and delivers once per attempted turn", async () => {
  const f = fixture();
  const report = await evaluateConversations(read("cases"), f.open);
  expect(report).toEqual(read("report"));
  expect(f.open).toHaveBeenCalledTimes(3);
  expect(f.close).toHaveBeenCalledTimes(3);
  expect(f.send).toHaveBeenCalledTimes(4);
  expect(f.recover).toHaveBeenCalledTimes(1);
  expect(f.inspect).not.toHaveBeenCalled();
  const artifacts = conversationArtifacts(report);
  expect(artifacts.junit).toBe('<testsuite name="conversations" tests="3" failures="1"><testcase name="case-1"></testcase><testcase name="case-2"><failure type="content" message="turn 1"/></testcase><testcase name="case-3"></testcase></testsuite>');
  expect(JSON.parse(artifacts.json)).toEqual(report);
  expect(JSON.stringify(artifacts)).not.toMatch(/library|reading|room|garden|private|nine|midnight|sunset/);
  const collect = vi.fn();
  expect(await publishConversationReport(report, [
    () => { throw new Error("private diagnostic"); }, collect, async () => { throw new Error(); },
  ])).toEqual([false, true, false]);
  expect(collect).toHaveBeenCalledWith(artifacts);
  expect(f.send).toHaveBeenCalledTimes(4);
  expect(() => conversationArtifacts({ ...report, ...{ prompt: "private" } })).toThrow("Invalid");
  expect(() => conversationArtifacts({ ...report, passed: 3 })).toThrow("Inconsistent");
});

it.each([
  {}, { turns: [] }, { turns: Array(17).fill(turn) }, { ...good, endpoint: "other" },
  { ...good, limits: {} }, { ...good, limits: { costMicros: -1 } },
  { ...good, limits: { inputTokens: 1.5 } }, { ...good, limits: { outputTokens: null } },
  ...[{ message: " " }, { message: "\ud800" }, { message: "é".repeat(4097) },
      { includes: [] }, { includes: ["yes", "yes"] }, { signals: [""] }, { recover: null },
      { includes: ["é".repeat(513)] }, { token: "private" }].map(change => ({ turns: [{ ...turn, ...change }] })),
  { turns: [{ message: "negative only", excludes: ["bad"] }] },
])("rejects malformed or oversized cases before opening any session %#", async invalid => {
  const f = fixture();
  await expect(evaluateConversations([good, invalid], f.open)).rejects.toThrow(/^Invalid conversation cases$/);
  expect(f.open).not.toHaveBeenCalled();
});

it("checks one cumulative observation and rounds a fractional microdollar up", async () => {
  const f = fixture();
  const budget = { inputTokens: 10, outputTokens: 1, costMicros: 3 };
  const report = await evaluateConversations([{ turns: [turn, turn], limits: budget },
    { ...good, limits: { inputTokens: 9 } }, { ...good, limits: { costMicros: 2 } }], f.open);
  expect(report.cases.map(row => row.failure)).toEqual([null, "budget", "budget"]);
  expect(report.cases.map(row => row.usage)).toEqual([budget, budget, budget]);
  expect(f.inspect).toHaveBeenCalledTimes(3);
  expect(f.send).toHaveBeenCalledTimes(4);
});

it("never substitutes zero for unknown or invalid usage", async () => {
  const f = fixture();
  f.inspect.mockResolvedValueOnce({ ended: false, turns: [] })
    .mockResolvedValueOnce({ ended: false, turns: [], usage: { inputTokens: 1, outputTokens: 0 } })
    .mockResolvedValueOnce({ ended: false, turns: [], usage: { inputTokens: 1, outputTokens: 0, costUsd: NaN } })
    .mockRejectedValueOnce(new Error("private"));
  const report = await evaluateConversations(Array(4).fill({ ...good, limits: { costMicros: 0 } }), f.open);
  expect(report.cases.map(row => row.failure)).toEqual(Array(4).fill("usage"));
  expect(f.close).toHaveBeenCalledTimes(4);
});

it("separates lifecycle failures and always attempts cleanup", async () => {
  const f = fixture();
  const failure = new Error("private-provider");
  f.open.mockRejectedValueOnce(failure);
  f.send.mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ ...reply("private-output"), status: "awaiting-input" });
  f.close.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(failure);
  const report = await evaluateConversations([good, good, good, { turns: [{ ...turn, recover: true }] }, good], f.open);
  expect(report.cases.map(row => row.failure)).toEqual(["open", "send", "reply", "recovery", "close"]);
  expect(report.cases[1]?.cleanupFailed).toBe(true);
  expect(f.close).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(conversationArtifacts(report))).not.toContain("private");
});

it("does not deliver after cancellation or replay an interrupted recovery read", async () => {
  const f = fixture();
  const controller = new AbortController();
  f.recover.mockImplementationOnce(async () => { controller.abort(); throw new Error("private"); });
  const result = await evaluateConversations([{ turns: [{ ...turn, recover: true }, turn] }, good],
    f.open, controller.signal);
  expect(result.cases.map(row => row.failure)).toEqual(["cancelled", "cancelled"]);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.close).toHaveBeenCalledTimes(1);
  expect(f.open).toHaveBeenCalledTimes(1);
});

it.each([[0, 0], [1e-8, 1], [0.000123, 123], [0.000255, 255], [0.00012301, 124]] as const)(
  "applies a decimal cost ceiling without double rounding %s", async (price, expected) => {
    const f = fixture();
    f.inspect.mockResolvedValue({ ended: false, turns: [], usage: {
      inputTokens: 1, outputTokens: 1, costUsd: price,
    } });
    const report = await evaluateConversations([{ ...good, limits: { costMicros: expected } }], f.open);
    expect(report.passed).toBe(1);
    expect(report.cases[0]?.usage?.costMicros).toBe(expected);
  },
);
