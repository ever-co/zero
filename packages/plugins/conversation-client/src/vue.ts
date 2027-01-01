/** 067 FR-005. Dispose the subscription with its component or effect scope. */
import { getCurrentScope, onScopeDispose, shallowRef } from "vue";
import type { ConversationStore } from "./index.js";

export function useConversation(store: ConversationStore) {
  if (!getCurrentScope()) throw new Error("Missing Vue effect scope");
  const state = shallowRef(store.getSnapshot());
  onScopeDispose(store.subscribe(() => { state.value = store.getSnapshot(); }));
  return state;
}
