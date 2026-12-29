/** 065 FR-007. A real TypeScript worker shares one approval and effect with the Rust application. */
import assert from "node:assert/strict";
import { createWriteOperation, reviewWriteOperation } from "../../../packages/plugins/proto-rest/dist/write.js";
import { createSqliteActionLedger } from "../../../packages/runtime/dist/actions/sqlite-ledger.js";

const [filename, requestKey, digest] = process.argv.slice(2);
const ledger = await createSqliteActionLedger({ filename });
const properties = { label: { type: "string" }, region: { type: "string" }, notify: { type: "boolean" }, count: { type: "integer" } };
const schema = { type: "object", properties, additionalProperties: false, required: Object.keys(properties) };
const post = {
  operationId: "addLabel", parameters: [{ name: "page", in: "query", schema: { type: "integer" } }],
  requestBody: { required: true, content: { "application/json": { schema } } },
};
const request = { page: 0, body: { notify: false, label: 'Sentier "Bleu" ☀', count: -3 } };
let writes = 0;
const config = {
  name: "label", description: "Save a trail label", requestKey, ledger,
  caller: () => ({ application: "desk", tenant: "north", principal: "Mélanie" }),
  credential: {
    mode: "caller", name: "API", account: "org", generation: "grant-1",
    resolve: async () => ({ account: "org", generation: "grant-1", token: "fixture" }),
  },
  document: { openapi: "3.1.1", paths: { "/labels": { post } } },
  baseUrl: "https://api.example.org", operationId: post.operationId, bindBody: { region: "north" },
  authorize: async () => true,
  confirmation: async () => ({ digest, expiresAt: Date.now() + 60_000 }),
  fetch: async (_url, init) => {
    writes++;
    assert.equal(init.headers.get("idempotency-key"), digest);
    return new Response(null, { status: 201 });
  },
};
try {
  assert.equal((await reviewWriteOperation(config, request)).digest, digest);
  const tool = createWriteOperation(config);
  for (let i = 0; i < 2; i++) assert.deepEqual(await tool.execute(request), { accepted: true });
  assert.equal(writes, requestKey === "node" ? 1 : 0);
} finally { ledger.close(); }
