# Private conversation client

`@ever-zero/plugin-conversation-client` is a transport and a subscription store for a private web application. The root entry point has no UI or provider dependency. Optional subpaths bind one store to your view.

```ts
import { actionTransport, createConversationStore } from "@ever-zero/plugin-conversation-client";

const store = createConversationStore(actionTransport({
  url: "/ask",
  csrf: () => currentCsrfToken(),
  controls: ["view", "respond", "cancel"],
}));

const unsubscribe = store.subscribe(() => {
  const view = store.getSnapshot();
  output.textContent = view.status === "completed" ? view.text ?? ""
    : view.status === "running" ? view.preview ?? "" : view.status;
});

await store.send(question, operationKey);
```

Generate a fresh random operation key per question. Store it privately before sending if a reload should offer recovery. Reuse the key only to retry the same request. Call `store.resume(operationKey)` on a fresh instance to read the current view without sending a question. Remove the listener with `unsubscribe()` and dispose the store on sign-out or conversation switch.

| View | Import from package subpath | Read |
|---|---|---|
| React | `useConversation` from `/react` | `const state = useConversation(store)` |
| Vue | `useConversation` from `/vue` | `const state = useConversation(store)` in setup, then `state.value` |
| Svelte | `conversationState` from `/svelte` | `const state = conversationState(store)`, then `$state` |
| Solid | `createConversationState` from `/solid` | `const state = createConversationState(store)`, then `state()` |

A view releases its subscription when unmounted. The host owns store lifetime. Create one store per authenticated reader and thread. For server rendering, use request-local state and hydrate from the same initial value.

See the [host and client guide](../../../docs/specs/067-conversation-clients/guide.md) for private actions, interruption and provider capabilities.
