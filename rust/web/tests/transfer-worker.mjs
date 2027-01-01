/** 059 FR-008. Exercise the built TypeScript function against Rust's private ledger. */
import assert from "node:assert/strict";
import { transferConversation } from "../../../packages/runtime/dist/actions/transfer.js";
import { createSqliteActionLedger } from "../../../packages/runtime/dist/actions/sqlite-ledger.js";

const [filename, idempotencyKey, receipt, expected] = process.argv.slice(2);
const ledger = await createSqliteActionLedger({ filename });
const request = {
  application: "desk", tenant: "org", principal: "Mélanie", source: "first", destination: "second",
  mode: "new", receipt, question: "Please describe", excerpt: "café 🌿", idempotencyKey,
};
let deliveries = 0;
const host = {
  ledger,
  async authorizeSource() { return true; },
  async authorizeDestination() { return true; },
  async review() { return true; },
  async source() {
    return { async recover() { return { status: "completed", receipt, text: "private café 🌿 details" }; } };
  },
  async destination() {
    deliveries++;
    return {
      async inspect() { return { ended: false, turns: [] }; },
      attachments: {
        mediaTypes: ["text/plain"],
        async send(question, files, options) {
          assert.equal(options.idempotencyKey, expected);
          assert.equal(question, request.question);
          assert.equal(new TextDecoder().decode(files[0].data), request.excerpt);
          await options.onAccepted("admitted");
          return { status: "completed" };
        },
      },
    };
  },
  accepted() {},
};
try {
  assert.equal(await transferConversation(request, host), "completed");
  assert.equal(await transferConversation({ ...request, destination: "third" }, host), "conflict");
  assert.equal(deliveries, Number(idempotencyKey === "node"));
} finally {
  ledger.close();
}
