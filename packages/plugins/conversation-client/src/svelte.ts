/** 067 FR-005. One subscription for the lifetime of a Svelte readable. */
import { readable } from "svelte/store";
import type { ConversationStore } from "./index.js";

export function conversationState(store: ConversationStore) {
  return readable(store.getSnapshot(), set => {
    set(store.getSnapshot());
    return store.subscribe(() => set(store.getSnapshot()));
  });
}
