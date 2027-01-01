import { createApp } from "vue";
import { useConversation } from "@ever-zero/plugin-conversation-client/vue";
import { mount } from "./store.js";

mount((store, target, display) => {
  const app = createApp({
    setup() {
      const current = useConversation(store);
      return () => display(current.value);
    },
  });
  app.mount(target);
  return () => app.unmount();
});
