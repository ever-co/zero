/** 067 FR-005. Components subscribe to a host-owned store. */
import { useSyncExternalStore } from "react";
import type { ConversationStore } from "./index.js";

export function useConversation(store: ConversationStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
