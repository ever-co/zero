/** §23, spec 059 FR-006. Opt-in service project entry, loaded only by evaluation tooling. */
import { defineEval, type EveEvalSessionOptions } from "eve/evals";
import { gradeConversationTurn, parseConversationCases } from "@ever-zero/runtime/evaluations";

/** Host-supplied session options can select provider tool stubs. Datasets cannot supply options. */
export function defineServiceEvaluation(input: unknown, options?: EveEvalSessionOptions) {
  const test = parseConversationCases([input])[0]!;
  if (test.limits || test.turns.some(rule => rule.recover)) {
    throw new TypeError("Use the session evaluation target for recovery or usage checks");
  }
  return defineEval({
    async test(t) {
      const session = await t.session(options);
      for (const [i, rule] of test.turns.entries()) {
        const response = await session.send(rule.message);
        const label = "turn-" + (i + 1);
        response.succeeded().gate().label(label + "-delivery");
        const grade = typeof response.reply === "string" && response.interactions.length === 0
          ? gradeConversationTurn(rule, response.reply)
          : { passed: false, matched: 0, signals: 0 };
        t.score(Number(grade.passed)).gate(1).label(label + "-content");
        if (grade.signals) t.score(grade.matched / grade.signals).soft().label(label + "-signals");
        if (!grade.passed || response.error) break;
      }
    },
  });
}
