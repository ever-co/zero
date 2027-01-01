/** 067 T007. Bundle the public entries and exercise real cookie, origin and reload behavior. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium } from "playwright";
import { compile } from "svelte/compiler";
import { makeOutput } from "@ever-zero/core";
import { createConversationEndpoint, createMemoryActionLedger } from "@ever-zero/runtime";
import { memoryRecords } from "@ever-zero/runtime-native/records";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";

const frameworks = ["plain", "react", "vue", "svelte", "solid"];
async function bundle(name) {
  const result = await build({
    entryPoints: ["test/browser/" + name + ".js"], bundle: true, minify: true,
    write: false, metafile: true, platform: "browser", format: "esm",
    define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "false", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
    plugins: [{
      name: "compile-answers",
      setup(build) {
        build.onLoad({ filter: /\.svelte$/ }, async ({ path }) => ({
          contents: compile(await readFile(path, "utf8"), { generate: "client", filename: path }).js.code,
          loader: "js",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert(inputs.includes("dist/index.js"));
  for (const other of frameworks.slice(1)) {
    assert.equal(inputs.includes("dist/" + other + ".js"), name === other);
  }
  assert(!inputs.some(path => path.includes("/@ever-zero/runtime") || path.includes("node_modules/eve/")));
  return result.outputFiles[0].contents;
}

const message = "Which room?";
const answer = "Reading room <b>opens at nine</b>.";
const edit = "Only upstairs.";
async function exercise(browser, name, steering = false) {
  const js = await bundle(name);
  const cookie = "reader=" + randomUUID();
  const csrf = randomUUID();
  const store = memorySessionStore();
  let calls = 0;
  const runtime = makeNativeRuntime({
    async generate(_, { signal }) {
      calls++;
      if (steering && calls === 1) {
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
        throw new Error("Discarded");
      }
      await report(session.conversation.transcript().activeTurnId).emit({
        key: "first", id: "index", value: { label: "<b>Indexed</b>", completed: 1, total: 2, internal: "omit" },
      });
      return makeOutput({
        plan: { type: "text", props: { text: answer } },
        schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
      });
    },
    async *stream() {},
  }, {
    store, scope: () => ({ application: "desk", tenant: "org", principal: "reader" }),
    steering: steering ? { id: "reader-v1", repeatable: true, authorize: () => true } : undefined,
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  const records = memoryRecords();
  function report(turnId) {
    assert(turnId);
    return session.conversation.data({ records, kind: "report", turnId,
      authorize: ({ scope }) => scope.principal === "reader", validate: value => typeof value.label === "string" });
  }
  const receipts = new Map();
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const endpoint = createConversationEndpoint({
    card: { id: "index", reader: (_, turnId) => report(turnId) },
    steering, url: origin + "/ask", action: "ask", binding: randomUUID(), ledger: createMemoryActionLedger(),
    authenticate: req => req.headers.get("cookie") === cookie
      ? { tenantId: "org", principalId: "reader", grants: ["ask", "ask.view", "ask.steer", "ask.card"] } : null,
    verifyCsrf: token => token === csrf,
    resolve: async () => session.conversation,
    accepted: (actor, id) => { receipts.set(actor.idempotencyKey, [id]); },
    receipts: async (_, operation) => receipts.get(operation),
    continued() { throw new Error("No interactions in fixture"); },
    audit() {}, invalidate() {}, invalidateControl() {},
  });
  let posts = 0, edits = 0;
  async function handle(request, response) {
    if (request.headers.host !== server.address().address + ":" + server.address().port) {
      response.writeHead(400).end();
      return;
    }
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store",
        "set-cookie": cookie + "; Path=/; HttpOnly; SameSite=Strict",
        "content-security-policy": "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'",
      });
      response.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reading desk</title>' +
        '<meta name="csrf-token" content="' + csrf + '"></head><body><main><h1>Reading desk</h1>' +
        '<form method="post"><label>Question <input required name="message"></label><button>Ask</button></form>' +
        '<output id="result" aria-live="polite"></output><output id="report"></output></main><script type="module" src="/app.js"></script></body></html>');
      return;
    }
    if (request.method === "GET" && request.url === "/app.js") {
      response.writeHead(200, { "content-type": "text/javascript" }).end(js);
      return;
    }
    if (request.method !== "POST" || !["/ask", "/ask/view", "/ask/steer", "/ask/card"].includes(request.url)) {
      response.writeHead(404).end();
      return;
    }
    if (request.url === "/ask") posts++;
    if (request.url === "/ask/steer") edits++;
    const action = await endpoint(new Request(origin + request.url, {
      method: "POST", headers: request.headers, body: request, duplex: "half",
    }));
    response.writeHead(action.status, Object.fromEntries(action.headers)).end(await action.text());
  }
  const errors = [];
  server.on("request", (req, res) => void handle(req, res).catch(error => {
    errors.push(error);
    res.writeHead(500).end();
  }));
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(origin);
    await page.getByText("idle", { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Question" }).fill(message);
    await page.getByRole("button", { name: "Ask" }).click();
    if (steering) {
      await page.getByText("running", { exact: true }).waitFor();
      await page.getByRole("textbox", { name: "Question" }).fill(edit);
      await page.getByRole("button", { name: "Ask" }).click();
    }
    await page.getByText(answer, { exact: true }).waitFor();
    await page.getByText("<b>Indexed</b> (1/2)", { exact: true }).waitFor();
    assert.equal(await page.locator("output b").count(), 0);
    const [turn] = (await session.conversation.inspect()).turns;
    await report(turn.turnId).emit({
      key: "next", id: "index", expected: 1, value: { label: "Indexed", completed: 2, total: 2 },
    });
    await page.reload();
    await page.getByText("Indexed (2/2)", { exact: true }).waitFor();
    await page.getByText(answer, { exact: true }).waitFor();
    assert.equal(await page.locator("output b").count(), 0);
    assert.equal(posts, 1);
    assert.equal(edits, Number(steering));
    assert.equal(calls, steering ? 2 : 1);
    const { turns } = await session.conversation.inspect();
    assert.equal(turns.length, 1);
    assert.equal(turns[0].message, steering ? message + "\n" + edit : message);
    assert.equal(turns[0].receipts.length, steering ? 2 : 1);
    assert.equal(receipts.size, 1);
    assert.deepEqual(errors, []);
    console.log(name + (steering ? " passed correction and card refresh." : " passed submission, literal text and card refresh."));
  } finally {
    await page.close();
    server.close();
    server.closeAllConnections();
    store.close();
  }
}

const browser = await chromium.launch({ headless: true });
try {
  for (const framework of frameworks) {
    await exercise(browser, framework);
    await exercise(browser, framework, true);
  }
} finally {
  await browser.close();
}
