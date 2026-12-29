/** 067 FR-005. Dispose the subscription with its reactive owner. */
import { createSignal, getOwner, onCleanup } from "solid-js";
import type { ConversationStore } from "./index.js";

export function createConversationState(store: ConversationStore) {
  if (!getOwner()) throw new Error("Missing Solid owner");
  const [state, set] = createSignal(store.getSnapshot());
  onCleanup(store.subscribe(() => set(store.getSnapshot())));
  return state;
}
