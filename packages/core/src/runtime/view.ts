/** 059 FR-009..011. Private immutable observations. No I/O or authority to mutate. */
import type { ConversationObservation, ConversationSnapshot } from "./conversation.js";
import { describeInteraction, type InteractionPrompt } from "./prompts.js";

type Turn = ConversationSnapshot["turns"][number];
export interface ConversationView extends ConversationSnapshot {
  readonly phase: "idle" | "running" | "awaiting-input" | "ended";
  readonly latestAnswer?: Turn;
  readonly failures: readonly Turn[];
  readonly nextPrompt?: InteractionPrompt;
  byReceipt(receipt: string): Turn | undefined;
  /** Require exclusive ownership by a server-maintained chain of admission receipts. */
  forOperation(chain: readonly string[]): Turn | undefined;
}

function copyTurn(turn: Turn, ended: boolean): Turn {
  const { turnId, status, message, text, corrections } = turn;
  const waiting = !ended && status === "awaiting-input";
  const pending = Object.freeze(waiting ? [...turn.pending] : []);
  const prompts: InteractionPrompt[] = [];
  if (waiting) {
    for (const id of new Set(pending)) {
      const match = turn.prompts?.filter(item => item.id === id);
      if (match?.length !== 1) continue;
      const prompt = describeInteraction(id, match[0]);
      if (prompt) prompts.push(Object.freeze({ ...prompt,
        options: Object.freeze(prompt.options.map(item => Object.freeze(item))),
      }));
    }
  }
  return Object.freeze({
    turnId, status, receipts: Object.freeze([...turn.receipts]), message,
    ...(status === "completed" && text !== undefined && { text }),
    pending, prompts: Object.freeze(prompts),
    files: Object.freeze(turn.files.map(({ filename, mediaType, size }) => Object.freeze({ filename, mediaType, size }))),
    ...(corrections && { corrections: Object.freeze({
      original: corrections.original, edits: Object.freeze([...corrections.edits]),
      available: !ended && status === "running" && corrections.available === true,
    }) }),
  });
}

function observation(value: ConversationObservation, turn?: Turn): ConversationObservation {
  const { receipt, status } = value;
  if (!turn || turn.status !== status) return Object.freeze({ receipt, status: "missing" });
  if (status === "completed") return Object.freeze({ receipt, status, text: value.text });
  if (status === "running") return Object.freeze({ receipt, status, preview: value.preview, toolCalls: value.toolCalls });
  return Object.freeze({ receipt, status });
}

export function conversationView(source: ConversationSnapshot): ConversationView {
  const { ended, usage } = source;
  const turns = Object.freeze(source.turns.map(t => copyTurn(t, ended)));
  const owners = new Map<string, Turn | undefined>();
  for (const turn of turns) for (const id of turn.receipts) {
    owners.set(id, owners.has(id) ? undefined : turn);
  }
  const byReceipt = (id: string) => id ? owners.get(id) : undefined;
  const running = turns.some(turn => turn.status === "running");
  const waiting = turns.some(turn => turn.status === "awaiting-input");
  return Object.freeze({
    ended, turns, byReceipt,
    phase: ended ? "ended" : running ? "running" : waiting ? "awaiting-input" : "idle",
    latestAnswer: turns.findLast(t => t.status === "completed" && t.text !== undefined),
    failures: Object.freeze(turns.filter(t => t.status === "failed")),
    nextPrompt: turns.find(t => t.prompts?.length)?.prompts?.[0],
    ...(usage && { usage: Object.freeze({ inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens, cacheWriteTokens: usage.cacheWriteTokens, costUsd: usage.costUsd }) }),
    ...(source.observation && { observation: observation(source.observation, byReceipt(source.observation.receipt)) }),
    forOperation(chain: readonly string[]) {
      const receipt = chain.at(-1);
      const turn = receipt && byReceipt(receipt);
      if (!turn || chain.some(id => !id) || new Set(chain).size !== chain.length ||
          turn.receipts.some(id => byReceipt(id) !== turn) ||
          (ended && (turn.status === "running" || turn.status === "awaiting-input"))) return;
      if (!turn.corrections) return turn.receipts.every(id => chain.includes(id)) ? turn : undefined;
      const { original, edits } = turn.corrections;
      const owned = [original, ...edits];
      if (chain.length === 1 && receipt === original && owned.length === turn.receipts.length &&
          owned.every((id, i) => !!id && id === turn.receipts[i])) return turn;
    },
  });
}
