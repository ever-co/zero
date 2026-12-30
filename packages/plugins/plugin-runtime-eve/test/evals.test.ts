/** §23, spec 059 FR-006. Opt-in service project adapter. */
import { expect, it, vi } from "vitest";
import type { EveEvalContext } from "eve/evals";
import { defineServiceEvaluation } from "../src/evals.js";

const turn = { message: "question", includes: ["yes"], excludes: ["secret"], signals: ["yes", "please"] };

it("wraps an installed SDK definition and keeps soft scores separate from delivery gates", async () => {
  const definition = defineServiceEvaluation({ turns: [turn, turn, turn] });
  expect(definition._tag).toBe("EveEval");
  const check = { label: vi.fn().mockReturnThis(), gate: vi.fn().mockReturnThis(), soft: vi.fn().mockReturnThis() };
  const succeeded = vi.fn(() => check);
  const score = vi.fn(() => check);
  const send = vi.fn().mockResolvedValueOnce({ succeeded, reply: "yes", interactions: [] })
    .mockResolvedValueOnce({ succeeded, reply: "yes please secret", interactions: [] });
  const session = vi.fn(async () => ({ send }));
  await definition.test({ session, score } as unknown as EveEvalContext);
  expect(session).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(succeeded).toHaveBeenCalledTimes(2);
  expect(score.mock.calls).toEqual([[1], [0.5], [0], [1]]);
  expect(check.gate).toHaveBeenCalledTimes(4);
  expect(check.soft).toHaveBeenCalledTimes(2);
  expect(check.label).toHaveBeenCalledWith("turn-2-content");
});

it("refuses unsupported gates before a service session opens", () => {
  expect(() => defineServiceEvaluation({ turns: [{ ...turn, recover: true }] })).toThrow("session evaluation");
  expect(() => defineServiceEvaluation({ turns: [turn], limits: { inputTokens: 30 } })).toThrow("session evaluation");
  expect(() => defineServiceEvaluation({ turns: [turn], target: "other" })).toThrow("Invalid");
});
