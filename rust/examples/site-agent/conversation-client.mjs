/** 067 FR-006. Use the same browser transport against an isolated Rust HTTP host. */
import assert from "node:assert/strict";
import { actionTransport, createConversationStore } from "../../../packages/plugins/conversation-client/dist/index.js";

const origin = process.argv[2];
const authorization = "Bearer " + process.env.TEST_READER;
const signal = AbortSignal.timeout(20000);
const desk = () => fetch(origin + "/desk", { headers: { authorization }, signal, redirect: "error" });
const home = await desk();
assert.equal(home.status, 200);
await home.text();
const transport = actionTransport({
  url: origin + "/ask",
  csrf: () => home.headers.get("x-csrf-token"),
  fetch(request) {
    // Node supplies the test identity and same-origin header. A browser supplies its own origin.
    request.headers.set("authorization", authorization);
    request.headers.set("origin", origin);
    return fetch(request, { signal: AbortSignal.any([signal, request.signal]) });
  },
});
const store = createConversationStore(transport);
for (let i = 0; i < 2; i++) {
  await store.send("When does the garden close?", "ask-garden");
  const reply = store.getSnapshot();
  assert.equal(reply.status, "completed");
  assert.equal(reply.text, "The garden closes at sunset.");
}
await store.send("Changed", "ask-garden");
assert.equal(store.getSnapshot().status, "conflict");
assert.equal(transport.view, undefined);
assert.equal(transport.cancel, undefined);
store.dispose();
assert.match(await (await desk()).text(), /Questions submitted: 1/);
