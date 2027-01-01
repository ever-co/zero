/** 059 FR-012..013. Release checks for two reads of the same authorized session. */
import type { ConversationSnapshot } from "./conversation.js";
type Turn = ConversationSnapshot["turns"][number];

export type ReceiptCheck = "stable" | "settled" | "open" | "changed" | "ambiguous" | "missing" | "unverified";

const blank = (id: string) => typeof id !== "string" || /^[\s\u0085]*$/u.test(id) || /[\ud800-\udfff]/u.test(id);
const valid = new Set(["running", "awaiting-input", "completed", "failed", "cancelled"]);
const open = (turn: Turn) => turn.status === "running" || turn.status === "awaiting-input";

function duplicates(ids: readonly string[]) {
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return repeated;
}

function index({ turns, ended }: ConversationSnapshot) {
  const repeated = duplicates(turns.flatMap(t => t.receipts));
  const split = duplicates(turns.map(t => t.turnId));
  const owners = new Map<string, Turn | "ambiguous" | "unverified">();
  for (const turn of turns) {
    // A collision disqualifies the whole delivery group, even its unique keys.
    const ambiguous = split.has(turn.turnId) || turn.receipts.some(id => repeated.has(id));
    const invalid = blank(turn.turnId) || turn.receipts.some(blank) || (ended && open(turn)) ||
      !valid.has(turn.status) || (turn.status === "completed" && blank(turn.text ?? ""));
    for (const id of turn.receipts) owners.set(id, ambiguous ? "ambiguous" : invalid ? "unverified" : turn);
  }
  return owners;
}

function compare(before: Turn, after: Turn): ReceiptCheck {
  if (before.receipts.length !== after.receipts.length ||
      before.receipts.some((id, i) => after.receipts[i] !== id)) return "changed";
  if (open(before)) return open(after) ? "open" : "settled";
  if (before.status !== after.status || (before.status === "completed" && before.text !== after.text)) return "changed";
  return "stable";
}

/** One content-free result per admission. Never infer permission to retry from a result. */
export function compareReceipts(
  before: ConversationSnapshot, after: ConversationSnapshot, accepted: readonly string[],
): readonly ReceiptCheck[] {
  const previous = index(before), current = index(after), repeated = duplicates(accepted);
  const groups = new Map<string, ReceiptCheck>();
  return Object.freeze(accepted.map((id): ReceiptCheck => {
    if (blank(id)) return "unverified";
    const a = previous.get(id), b = current.get(id);
    if (repeated.has(id) || a === "ambiguous" || b === "ambiguous") return "ambiguous";
    if (!a || a === "unverified" || b === "unverified") return "unverified";
    if (!b) return "missing";
    if (a.turnId !== b.turnId) return "changed";
    const result = groups.get(a.turnId) ?? compare(a, b);
    groups.set(a.turnId, result);
    return result;
  }));
}
