/** 058 FR-004. Isolated TypeScript adapter worker launched by the Rust interop test. */
import { createConversationAction } from "../../../packages/runtime/dist/actions/conversation.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createSqliteActionLedger } from "../../../packages/runtime/dist/actions/sqlite-ledger.js";

const [filename, mode, id] = process.argv.slice(2);
const ledger = await createSqliteActionLedger({ filename });
let writes = 0, invalidations = 0;
if (mode === "conversation") {
  let authenticated = true;
  const url = "https://example.test/a";
  const handler = createConversationAction({
    url, action: "post", binding: "desk-v1", ledger,
    authenticate: () => authenticated ? { tenantId: "org", principalId: "Mélanie", grants: ["post"] } : null,
    verifyCsrf: token => token === "verified",
    audit: () => {}, accepted: () => {}, invalidate: () => {},
    resolve: () => ({
      async send(_, options) {
        writes++;
        return { receipt: "r", status: "completed", ended: false, interactions: [], text: options.idempotencyKey };
      },
    }),
  });
  const request = () => new Request(url, { method: "POST", headers: {
    origin: "https://example.test", "idempotency-key": id, "content-type": "application/json", "x-csrf-token": "verified",
  }, body: '{"message":"Read"}' });
  assert.equal((await handler(request())).status, 200);
  authenticated = false;
  assert.equal((await handler(request())).status, 401);
  assert.equal(writes, 1);
  ledger.close();
  process.exit(0);
}
const result = await ledger.run({
  scope: JSON.stringify(["https://example.test/a", "post", "org", "Mélanie", id]),
  fingerprint: createHash("sha256").update('{"n":1}').digest("hex"),
  async mutate() {
    writes++;
    if (mode === "crash") process.exit(41);
    return { status: 201, body: "saved", invalidate: true };
  },
  async invalidate() {
    invalidations++;
    if (mode === "pending") throw new Error("offline");
  },
});
ledger.close();
assert.equal(writes, Number(mode === "issue" || mode === "pending"));
assert.equal(invalidations, Number(mode !== "replay"));
assert.equal(result.status, mode === "pending" ? 503 : 201);
if (mode !== "pending") assert.equal(result.body, "saved");
