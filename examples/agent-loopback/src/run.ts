/** 056 FR-001–004, 059 FR-001. Real service and client, deterministic model. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { compareReceipts, unwrap, type RuntimeCtx } from "@ever-zero/core";
import { createTelemetry, type Observation } from "@ever-zero/plugin-telemetry";
import { createEveRuntime, EVE_SPAN_NAMES } from "@ever-zero/plugin-runtime-eve";
import { createMemoryActionLedger, planGroundedPage, traceConversation, transferConversation, type TransferHost } from "@ever-zero/runtime";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { localAnswers, principal, reader } from "./library.js";
import { verifyProtocols } from "./protocols.js";
import { browserScenario } from "./browser.js";
import { nativeScenario, scenario, verifyMemory } from "./scenario.js";

import { offerSpecialist } from "./release.js";

assert.deepEqual(await Promise.all([
  offerSpecialist(true, "cohort_a"), offerSpecialist(true, "cohort_b"), offerSpecialist(false, "cohort_a"),
]), [true, false, false]);
await nativeScenario();
console.log("Passed 17 reading desk requests with native sessions.");

const observations: Observation[] = [];
const meter = createTelemetry({ write: event => { observations.push(event); } });
const phases = new Map<string,string>([
  [EVE_SPAN_NAMES.boot,"runtime.boot"], [EVE_SPAN_NAMES.request,"runtime.request"],
  [EVE_SPAN_NAMES.teardown,"runtime.teardown"],
]);
const token = randomUUID();
const ctx: RuntimeCtx = {
  trace: { emit(name) {
    const operation = phases.get(name);
    if (operation) meter.emit(operation);
  } },
  options: {
    mode: "subprocess",
    codegen: { outDir: fileURLToPath(new URL("../", import.meta.url)) },
    readiness: { maxAttempts: 100, intervalMs: 500 },
  },
  secret: name => name === "EVE_ROUTE_AUTH_TOKEN" ? token : undefined,
};

const runtime = createEveRuntime(ctx, {
  scope: () => ({ application: "guide", tenant: "local", principal: principal() }),
  // Give each test user their own route credential. On fresh attachment we
  // deliberately exercise service membership enforcement as a second boundary.
  authorize: async actor => createHmac("sha256", token).update(actor.principal).digest("base64url"),
});
const handle = await runtime.boot(ctx);
async function verifyFollowUp() {
  const session = await runtime.sessions.openSession(handle);
  try {
    const controls = session.conversation!;
    const accepted = await controls.send("Review the catalog", { idempotencyKey: "review" });
    assert.equal(accepted.status, "completed");
    const signal = AbortSignal.timeout(12_000);
    const allowed = principal() === "checker";
    for (;;) {
      const current = await controls.inspect!(signal);
      if (allowed && current.turns[1]?.status !== "completed") {
        assert(current.turns.length <= 2);
        signal.throwIfAborted();
        await new Promise(resolve => setTimeout(resolve, 100));
        continue;
      }
      assert.equal(current.turns.length, allowed ? 2 : 1);
      if (allowed) assert.equal(current.turns[1]?.text, "Index verified.");
      break;
    }
    const final = await controls.send("Finish", { idempotencyKey: "finish" });
    assert.equal(final.status, "completed");
    const resumed = await runtime.sessions.resumeSession(handle, session.id);
    assert.equal((await resumed.conversation!.inspect!()).turns.length, allowed ? 3 : 2);
    const policy: import("@ever-zero/core").ApplicationDataPolicy = {
      kind: "report",
      authorize: access => access.action === "read" && access.scope.principal === principal(),
      validate: value => !!value && typeof value === "object" && "checked" in value && Number.isInteger(value.checked),
    };
    const data = runtime.applicationData(resumed, policy);
    assert.deepEqual(await data.items(), allowed ? [{ id: "index", value: { checked: 3 } }] : []);
    if (allowed) {
      assert.deepEqual(await data.latest("index"), { id: "index", value: { checked: 3 } });
      await assert.rejects(runtime.applicationData(resumed, { ...policy, validate: () => false }).items());
      await reader.run("viewer", () => assert.rejects(data.items()));
    }
    await assert.rejects(runtime.applicationData(resumed, { ...policy, authorize: () => false }).items());
  } finally { await runtime.sessions.closeSession(session); }
}

async function verifyPageLayout() {
  const { brief, layout } = JSON.parse(readFileSync(
    new URL("../../../packages/runtime/test/web/grounded-v1.json", import.meta.url), "utf8"));
  const result = await planGroundedPage(brief, { planner: runtime.pagePlanner() });
  assert.deepEqual(result.layout, layout);
  assert(JSON.stringify(result.plan).includes("R-7819"));
  if (process.argv[2] === "--save-layout" && process.argv[3]) {
    writeFileSync(process.argv[3], JSON.stringify(result.layout), { flag: "wx" });
  }
  console.log("Arranged the pickup page through a private service session.");
}

async function verifyTransfer() {
  const store = memorySessionStore();
  const native = makeNativeRuntime(localAnswers, {
    store, scope: () => ({ application: "guide", tenant: "local", principal: principal() }),
  });
  const local = await native.boot({ options: {}, secret: () => undefined });
  try {
    await native.attach(local);
    const origin = await native.sessions.openSession(local);
    const reply = await traceConversation(origin.conversation, meter).send("Private reader note about the garden");
    const request = {
      application: "guide", tenant: "local", principal: principal(), idempotencyKey: randomUUID(),
      source: origin.id, destination: randomUUID(), mode: "new" as const, receipt: reply.receipt,
      question: "Check", excerpt: "closes at sunset",
    };
    const accepted: string[] = [];
    const targets: string[] = [];
    const host: TransferHost = {
      ledger: createMemoryActionLedger(),
      authorizeSource: async r => principal() === r.principal && r.source === origin.id,
      authorizeDestination: async r => principal() === "reader" && r.destination === request.destination,
      async source() { return origin.conversation; },
      review: async r => r.question === "Check" && r.excerpt === "closes at sunset",
      async destination() {
        const session = await runtime.sessions.openSession(handle);
        targets.push(session.id);
        return session.conversation;
      },
      accepted(_request, id) { accepted.push(id); },
    };
    assert.equal(await transferConversation(request, host), "completed");
    assert.equal(await transferConversation(request, host), "completed");
    await reader.run("guest", async () => {
      assert.equal(await transferConversation(request, host), "denied");
    });
    assert.equal(targets.length, 1);
    assert.equal(accepted.length, 1);
    const target = await runtime.sessions.resumeSession(handle, targets[0]!);
    const view = await target.conversation!.inspect!();
    assert.equal(view.turns.length, 1);
    assert.equal(view.turns[0]?.message, "Check");
    assert.deepEqual(view.turns[0]?.receipts, accepted);
    assert.deepEqual(view.turns[0]?.files, [
      { filename: "evidence.txt", mediaType: "text/plain", size: Buffer.byteLength(request.excerpt) },
    ]);
    assert(!JSON.stringify(view).includes("Private reader note"));
    assert.equal((await origin.conversation.inspect!()).turns.length, 1);
    await runtime.sessions.closeSession(target);
    console.log("Transferred one reviewed native excerpt to a private service session.");
  } finally {
    await native.teardown(local);
    store.close();
  }
}

async function verifyDelegation(actor: "reader" | "guest") {
  const session = await runtime.sessions.openSession(handle);
  try {
    assert(session.conversation?.recover);
    const reply = await session.conversation.send("delegate-reference", {
      idempotencyKey: "reference", signal: AbortSignal.timeout(60000),
    });
    assert.equal(reply.status, "completed");
    assert.equal(reply.text, actor === "reader" ? "Reference verified." : "No specialist.");
    const saved = await session.conversation.recover(reply.receipt);
    assert.equal(saved?.text, reply.text);
  } finally { await runtime.sessions.closeSession(session); }
}

async function verifyWorkspace() {
  const session = await runtime.sessions.openSession(handle);
  try {
    assert(session.conversation);
    const reply = await session.conversation.send("sandbox-shelf", { idempotencyKey: "shelf" });
    assert.equal(reply.status, "completed");
    assert.equal(reply.text, "Shelf 19.");
    console.log("Read selected sandbox evidence through a scoped text workspace.");
  } finally { await runtime.sessions.closeSession(session); }
}

async function verifyReader() {
  const session = await runtime.sessions.openSession(handle);
  assert(session.conversation);
  const receipts: string[] = [];
  const measured = traceConversation(session.conversation, meter);
  assert(measured.attachments);
  const bytes = new TextEncoder().encode("Approved local attachment");
  const reply = await measured.attachments.send("Check", [
    { filename: "note.txt", mediaType: "text/plain", data: bytes },
  ], {
    idempotencyKey: "once", onAccepted(id) { receipts.push(id); },
  });
  assert.equal(reply.status, "completed");
  assert.equal(reply.text, "local-ready");
  assert.deepEqual(receipts, [reply.receipt]);
  await reader.run("guest", async () => {
    const refused = (error: unknown) => error instanceof Error && "status" in error &&
      (error.status === 403 || error.status === 404);
    await assert.rejects(session.conversation!.inspect!(), refused);
    const guest = await runtime.sessions.resumeSession(handle, session.id);
    await assert.rejects(guest.conversation!.inspect!(), refused);
    console.log("Rejected an existing handle and a fresh attachment for the other reader.");
  });
  const resumed = await runtime.sessions.resumeSession(handle, session.id);
  const saved = await resumed.conversation?.recover?.(reply.receipt);
  assert.equal(saved?.text, reply.text);
  const journal = await resumed.conversation?.inspect?.();
  assert(journal);
  assert.equal(journal.ended, false);
  assert.equal(journal.turns.length, 1);
  const [first] = journal.turns;
  assert(first);
  assert.equal(first.status, "completed");
  assert.deepEqual(first.receipts, receipts);
  assert.equal(first.message, "Check");
  assert.equal(first.text, reply.text);
  assert.deepEqual(first.files, [{ filename: "note.txt", mediaType: "text/plain", size: bytes.length }]);
  assert.equal(journal.usage?.inputTokens, 10);
  assert.equal(journal.usage.outputTokens, 1);
  console.log("Inspected one attachment, committed text and aggregate usage.");
  await runtime.sessions.closeSession(resumed);
  console.log("Conversation completed, recovered and closed.");
  const output = await runtime.requestFacet(handle).generate("Render the local page");
  assert.deepEqual(unwrap(output).plan, { type: "Page", props: { label: "local" } });
  console.log("Received a structured plan from an isolated render.");
}

async function verifySteering() {
  const session = await runtime.sessions.openSession(handle);
  const controls = session.conversation!;
  assert(controls.behavior?.steer);
  assert.equal(controls.behavior.withdrawal, "turn");
  const signal = AbortSignal.timeout(35_000);
  let receipt: string | undefined;
  const first = controls.send("slow-library-steering", {
    signal, policy: "queue", onAccepted(id) { receipt = id; },
  });
  const reply = await Promise.race([
    first.then(() => { throw new Error("Missing running turn"); }),
    (async () => {
      while (!receipt || (await controls.progress!(receipt, { signal }))?.status !== "running") {
        signal.throwIfAborted();
        await new Promise(resolve => setTimeout(resolve, 120));
      }
      return receipt;
    })(),
  ]);
  const revised = await controls.send("steer-library", { signal, policy: "steer" });
  assert.equal((await first).receipt, reply);
  assert.equal(revised.text, "Revised request.");
  const view = await controls.inspect!();
  assert.equal(view.turns.length, 1);
  assert.deepEqual(view.turns[0]!.receipts, [reply, revised.receipt]);
  await runtime.sessions.closeSession(session);
  console.log("Steered an active service turn and verified both receipts.");
}

async function verifyProgress() {
  const session = await runtime.sessions.openSession(handle);
  let record!: (receipt: string) => void;
  const accepted = new Promise<string>(resolve => { record = resolve; });
  const disconnect = new AbortController();
  const response = session.conversation!.send("slow-library", {
    idempotencyKey: "slow-once", onAccepted: record, signal: disconnect.signal,
  });
  const receipt = await Promise.race([accepted, response.then(() => { throw new Error("Missing admission"); })]);
  const signal = AbortSignal.timeout(30_000);
  let after: string | undefined;
  let observed = false;
  for (;;) {
    const resumed = await runtime.sessions.resumeSession(handle, session.id);
    const controls = resumed.conversation!;
    const update = await controls.progress!(receipt, { after, signal });
    if (update) {
      after = update.cursor;
      if (update.status === "completed") {
        assert.equal(update.preview, undefined);
        assert.equal((await controls.recover!(receipt))?.text, "Reading room open.");
        break;
      }
      if (update.preview) {
        assert.equal(update.status, "running");
        assert("Reading room open.".startsWith(update.preview));
        if (!observed) {
          disconnect.abort();
          await assert.rejects(response, { name: "AbortError" });
          await reader.run("guest", () => assert.rejects(controls.progress!(receipt, { after, signal })));
        }
        observed = true;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  assert(observed, "expected provisional text from a reattached reader");
  const before = await session.conversation!.inspect!();
  assert.equal(before.turns.length, 1);
  const fresh = await runtime.sessions.resumeSession(handle, session.id);
  assert.deepEqual(compareReceipts(before, await fresh.conversation!.inspect!(), [receipt]), ["stable"]);
  await session.conversation!.clear!();
  assert.deepEqual(compareReceipts(before, await fresh.conversation!.inspect!(), [receipt]), ["missing"]);
  assert.equal((await session.conversation!.progress!(receipt))?.status, "missing");
  assert.equal(await session.conversation!.recover!(receipt), undefined);
  await runtime.sessions.closeSession(session);
  console.log("Read provisional text and recovered one answer across fresh private handles.");
}

async function verifyQuestion() {
  const original = await runtime.sessions.openSession(handle);
  const paused = await original.conversation!.send("choose-library", { policy: "queue" });
  assert.equal(paused.status, "awaiting-input");
  const session = await runtime.sessions.resumeSession(handle, original.id);
  const controls = session.conversation!;
  const view = await controls.inspect!();
  const question = view.turns.at(-1)?.prompts?.[0];
  assert(question);
  assert.equal(question.kind, "question");
  assert.equal(question.prompt, "Which library?");
  assert(question.allowFreeform);
  assert.equal(question.id, paused.interactions[0]?.id);
  await reader.run("guest", async () => {
    await assert.rejects(controls.inspect!());
    await assert.rejects(controls.respond([{ interactionId: question.id, text: "Other" }]));
  });
  const reply = await controls.respond([{ interactionId: question.id, text: "Central" }]);
  assert.equal(reply.status, "completed");
  assert.equal(reply.text, "Central selected.");
  const after = await controls.inspect!();
  // This service allocates another delivery for the answer. Check the exact
  // group before treating the membership change as an expected continuation.
  assert.notEqual(reply.receipt, paused.receipt);
  assert.equal(after.turns.at(-1)?.turnId, view.turns.at(-1)?.turnId);
  assert.deepEqual(after.turns.at(-1)?.receipts, [paused.receipt, reply.receipt]);
  assert.deepEqual(compareReceipts(view, after, [paused.receipt, reply.receipt]), ["changed", "unverified"]);
  const fresh = await runtime.sessions.resumeSession(handle, session.id);
  assert.deepEqual(compareReceipts(after, await fresh.conversation!.inspect!(), [paused.receipt, reply.receipt]),
    ["stable", "stable"]);
  assert(after.turns.every(turn => !turn.pending.length && !turn.prompts?.length));
  await runtime.sessions.closeSession(session);
  console.log("Restored a private question and accepted the authorized reader's answer.");
}

try {
  for (const actor of ["checker", "viewer"]) await reader.run(actor, verifyFollowUp);
  console.log("Verified a bounded follow-up, private application data and an isolated second reader.");
  for (const actor of ["guest", "reader"] as const) {
    await reader.run(actor, () => verifyDelegation(actor));
  }
  console.log("Delegated a reference lookup to the authorized local model and denied the guest.");
  await verifyProtocols(subject => createHmac("sha256", token).update(subject).digest("base64url"));
  await verifyMemory(runtime.sessions, handle);
  await reader.run("reader", verifyPageLayout);
  await reader.run("reader", verifySteering);
  await reader.run("reader", verifyProgress);
  await reader.run("reader", verifyQuestion);
  await reader.run("reader", verifyReader);
  await reader.run("reader", verifyWorkspace);
  await reader.run("reader", verifyTransfer);
  await reader.run("reader", () => browserScenario(runtime.sessions, handle));
  await scenario(runtime.sessions, handle);
  console.log("Passed 17 reading desk requests with service sessions.");
} finally {
  await runtime.teardown(handle);
}

assert.deepEqual(await meter.flush(), { pending: 0, dropped: 0, failed: 0 });
for (const name of ["runtime.boot", "runtime.request", "runtime.teardown", "conversation.send", "conversation.sendFiles"])
  assert(observations.some(event => event.operation === name), "Missing operation " + name);
assert(observations.every(event => Object.keys(event).sort().join() === "latency,operation,outcome"));
console.log("Recorded only named lifecycle and conversation measurements.");
