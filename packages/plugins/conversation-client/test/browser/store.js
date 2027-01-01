/** 067 T007. The same browser actions for each framework. */
import { actionTransport, createConversationStore } from "@ever-zero/plugin-conversation-client";

export function mount(render) {
  const transport = actionTransport({
    url: "/ask",
    csrf: () => document.querySelector('meta[name="csrf-token"]').content,
    controls: ["view", "steer", "card"],
  });
  const store = createConversationStore(transport);
  const card = document.querySelector("#report");
  let pending;
  const unsubscribe = store.subscribe(() => {
    pending?.abort();
    card.textContent = "";
    const state = store.getSnapshot();
    if (state.status !== "completed") return;
    pending = new AbortController();
    const { signal } = pending;
    void transport.card(state.operation, signal).then(result => {
      if (!signal.aborted && result.status === "available") {
        card.textContent = result.label + " (" + result.completed + "/" + result.total + ")";
      }
    }).catch(() => { if (!signal.aborted) card.textContent = "Progress unavailable"; });
  });
  const target = document.querySelector("#result");
  const display = view => view.status === "completed" ? view.text : view.status;
  const unmount = render(store, target, display);
  const form = document.querySelector("form");
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const state = store.getSnapshot();
    if (state.status === "running" && state.canSteer) {
      await store.steer(new FormData(form).get("message"));
      return;
    }
    const key = crypto.randomUUID();
    sessionStorage.setItem("reading-operation", key);
    await store.send(new FormData(form).get("message"), key);
  });
  const prior = sessionStorage.getItem("reading-operation");
  if (prior) void store.resume(prior);
  window.addEventListener("pagehide", () => {
    unsubscribe();
    pending?.abort();
    unmount();
    store.dispose();
  }, { once: true });
}
