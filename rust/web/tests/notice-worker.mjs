/** 066 FR-011. Local exchange with an independent Rust worker. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createNoticeDelivery, noticeReceipt } from "../../../packages/plugins/conversation-channel/dist/index.js";
import { createSqliteActionLedger } from "../../../packages/runtime/dist/actions/sqlite-ledger.js";

const [filename, writer, expectedOperation] = process.argv.slice(2);
const { request, grant } = JSON.parse(readFileSync(
  new URL("../../../docs/specs/066-conversation-channels/notices-v1.json", import.meta.url), "utf8",
));
const ledger = await createSqliteActionLedger({ filename });
try {
  let count = 0;
  let outcome = "posted";
  const send = createNoticeDelivery({
    channel: grant.channel, audience: grant.audience, ledger, now: () => 100,
    authorize: async () => grant,
    async post(_destination, _text, operation) {
      count++;
      if (outcome === "posted" && operation !== expectedOperation) return "indeterminate";
      return outcome;
    },
  });
  const active = () => true;
  const input = { ...request, occurrence: writer };
  assert.equal(noticeReceipt(input, grant).operation, expectedOperation);
  assert.equal(await send(input, active), "posted");
  assert.equal(await send({ ...input, text: "changed" }, active), "conflict");
  outcome = "indeterminate";
  assert.equal(await send({ ...request, occurrence: writer + "-unknown" }, active), outcome);
  assert.equal(count, writer === "node" ? 2 : 0);
} finally { ledger.close(); }
