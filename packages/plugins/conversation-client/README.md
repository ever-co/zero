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

For [a correction to a running question](../../../docs/specs/067-conversation-clients/guide.md#correct-a-running-question), enable both `view` and `steer` on the transport. Check `canSteer` while running. `store.steer(message, editKey)` keeps the original operation for recovery.

See the [host and client guide](../../../docs/specs/067-conversation-clients/guide.md) for private actions, interruption and provider capabilities.

## Check the browser bindings

From the repository root, build this workspace package and its dependencies. Install the matching Playwright headless browser for development. Run the five client fixtures with the workspace package manager.

```sh
pnpm --filter '@ever-zero/plugin-conversation-client...' build
pnpm --filter @ever-zero/plugin-conversation-client exec playwright install chromium --only-shell
pnpm --filter @ever-zero/plugin-conversation-client run test:browser
```

The test compiles the browser entry points separately. Each fixture mounts its own subscription, submits an authenticated question on an ephemeral loopback host and reloads the document. The test checks that untrusted markup stays text, recovery reads the original answer and one question produces one inference. The client entry points and Playwright runner are under `test/browser` in the source repository.

For [private file input](../../../docs/specs/058-portable-web/uploads.md), enable the optional `upload` control on a compatible host. Use `store.upload(question, files, operation)` when available. Reconnect with the operation key. Leave file selection and persistence under reader control.
