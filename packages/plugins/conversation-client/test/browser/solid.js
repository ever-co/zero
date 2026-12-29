import { createEffect, createRoot } from "solid-js";
import { createConversationState } from "@ever-zero/plugin-conversation-client/solid";
import { mount } from "./store.js";

mount((store, target, display) => createRoot(dispose => {
  const state = createConversationState(store);
  createEffect(() => display(state()), text => { target.textContent = text; });
  return dispose;
}));
