// @vitest-environment jsdom
/** 067 FR-005. Real framework subscription lifetimes. */
import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { createRoot as solidRoot, flush } from "solid-js";
import { effectScope } from "vue";
import { createConversationStore, type ConversationState } from "../src/index.js";
import { useConversation } from "../src/react.js";
import { useConversation as vueConversation } from "../src/vue.js";
import { conversationState } from "../src/svelte.js";
import { createConversationState } from "../src/solid.js";

const message = "<strong>untrusted text</strong>";
function setup() {
  const store = createConversationStore({ async send() { return { status: "completed", text: message }; } });
  const unsubscribe = vi.fn();
  const subscribe = store.subscribe;
  store.subscribe = listener => {
    const off = subscribe(listener);
    return () => { unsubscribe(); off(); };
  };
  return { store, unsubscribe };
}

it("React subscribes while mounted and renders answer text literally", async () => {
  const { store, unsubscribe } = setup();
  const container = document.createElement("main");
  const root = createRoot(container);
  function Page() {
    const state = useConversation(store);
    return createElement("p", null, state.status === "completed" ? state.text : state.status);
  }
  flushSync(() => root.render(createElement(Page)));
  expect(container.textContent).toBe("idle");
  await store.send("Hello");
  await vi.waitFor(() => expect(container.textContent).toBe(message));
  expect(container.querySelector("strong")).toBeNull();
  root.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("Vue reflects a completed turn and releases its effect scope", async () => {
  const { store, unsubscribe } = setup();
  const scope = effectScope();
  const state = scope.run(() => vueConversation(store))!;
  await store.send("Hello");
  expect(state.value).toMatchObject({ status: "completed", text: message });
  scope.stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it("Svelte attaches one listener for two subscribers and removes it after the last one", async () => {
  const { store, unsubscribe } = setup();
  const state = conversationState(store);
  const events: ConversationState[] = [];
  const first = state.subscribe(data => events.push(data));
  const other = state.subscribe(() => {});
  await store.send("Hello");
  first();
  expect(unsubscribe).not.toHaveBeenCalled();
  other();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(events.map(e => e.status)).toEqual(["idle", "sending", "completed"]);
});

it("Solid tracks an immutable snapshot until disposal", async () => {
  const { store, unsubscribe } = setup();
  const { state, dispose } = solidRoot(dispose => ({ state: createConversationState(store), dispose }));
  await store.send("Hello");
  flush();
  expect(state()).toMatchObject({ status: "completed", text: message });
  dispose();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
