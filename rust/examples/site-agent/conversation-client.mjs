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
  url: origin + "/ask", controls: ["view", "respond", "cancel", "upload"],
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
store.dispose();
assert.match(await (await desk()).text(), /Questions submitted: 1/);
const restored = createConversationStore(transport);
await restored.resume("ask-garden");
assert.equal(restored.getSnapshot().text, "The garden closes at sunset.");
await restored.resume("unknown");
assert.equal(restored.getSnapshot().status, "missing");
await restored.send("Review first: When does the garden close?", "review");
restored.dispose();
const next = createConversationStore(transport);
await next.resume("review");
const prompt = next.getSnapshot().prompts[0];
assert.equal(prompt.kind, "approval");
await next.respond({ interactionId: prompt.id, optionId: "approve" });
assert.equal(next.getSnapshot().text, "The garden closes at sunset.");
await next.resume("review");
assert.equal(next.getSnapshot().status, "completed");
next.dispose();
assert.match(await (await desk()).text(), /Questions submitted: 2/);
const evidence = new File(["The garden hosts Cedar Gate readings."], "garden.txt", { type: "text/plain" });
const uploads = createConversationStore(transport);
for (let i = 0; i < 2; i++) {
  await uploads.upload("Which garden?", [evidence], "note");
  assert.equal(uploads.getSnapshot().text, "The garden hosts Cedar Gate readings.");
}
await uploads.upload("Which garden?", [new File(["Updated"], "garden.txt", { type: "text/plain" })], "note");
assert.equal(uploads.getSnapshot().status, "conflict");
await uploads.send("Which garden?", "note");
assert.equal(uploads.getSnapshot().status, "conflict");
await uploads.resume("note");
assert.equal(uploads.getSnapshot().text, "The garden hosts Cedar Gate readings.");
assert.match(await (await desk()).text(), /Questions submitted: 3/);
uploads.dispose();
