/** 064 FR-002 · Deterministic corpus snapshot. No storage, SDK or network access. */
import { scheduler } from "node:timers/promises";
import {
  evidence, recallNamespace, RecallError, stringField,
  type Evidence, type RecallRequest, type ScopedNote,
} from "./contract.js";

function tokens(text: string): Set<string> {
  return new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu));
}

export function lexicalIndex(notes: readonly ScopedNote[], partition: string) {
  if (!Array.isArray(notes) || notes.length > 1024) throw new RecallError("configuration");
  const index = new Map<string, { text: string; words: Set<string> }>();
  for (const note of notes) {
    if (recallNamespace(note?.scope) !== partition) continue;
    const { id, text } = note;
    if (!stringField(id, 256) || !stringField(text, 4096) || index.has(id)) throw new RecallError("configuration");
    index.set(id, { text, words: tokens(text) });
  }

  return async ({ query, limit }: Required<RecallRequest>, check: () => void) => {
    const sought = tokens(query);
    const hits: Evidence[] = [];
    let scanned = 0;
    for (const [id, { words, text }] of index) {
      if (++scanned % 32 === 0) await scheduler.yield();
      check();
      let common = 0;
      for (const term of sought) if (words.has(term)) common++;
      if (common) hits.push(evidence("lexical", id, text, common / sought.size));
    }
    hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return hits.slice(0, limit);
  };
}
