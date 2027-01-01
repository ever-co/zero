/** 059 FR-006. Run the successful text case through the optional provider's own runner. */
import { defineServiceEvaluation } from "@ever-zero/plugin-runtime-eve/evals";
import cases from "../../../docs/specs/059-agent-operations/conversation-cases-v1.json" with { type: "json" };

export default defineServiceEvaluation(cases[0]);
