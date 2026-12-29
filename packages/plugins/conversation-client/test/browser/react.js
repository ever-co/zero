import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { useConversation } from "@ever-zero/plugin-conversation-client/react";
import { mount } from "./store.js";

mount((store, target, display) => {
  function Answer() { return display(useConversation(store)); }
  const root = createRoot(target);
  root.render(createElement(Answer));
  return () => root.unmount();
});
