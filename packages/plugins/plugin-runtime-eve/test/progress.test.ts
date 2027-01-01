/** 059 FR-001. Overlapping snapshot reads from a real client and no submission. */
import { expect, it } from "vitest";
import { loadEveClient } from "../src/index.js";

const scope = { turnId: "root" };
const line = (...facts: unknown[]) => ({ at: "2026-01-01T00:00:00Z", facts });
const admission = (deliveryId: string) => ({
  type: "delivery.admitted", data: { deliveryId, source: { channel: "http" } },
});
const consume = (deliveryId: string) => ({
  type: "delivery.consumed", data: { deliveryId, ...scope, parts: [] },
});
const tool = (callId: string, hidden: boolean) => ({
  type: "call.requested", scope, data: { callId, owner: scope, capability: { kind: "tool", name: "private", hidden } },
});
const delta = (partId: string, delta: string, kind?: string, owner: object = scope) => ({
  progress: { type: "content.delta", scope: owner, data: { partId, kind, delta } },
});

function setup() {
  let reads = 0;
  const lines: unknown[] = [line(admission("d"), admission("q"))];
  const connect = async (tenantId = "tenant") => {
    const client = await loadEveClient({
      baseUrl: "https://agent.example.org", tenantId,
      async fetch(input, init) {
        reads++;
        const url = new URL(String(input));
        expect(url.pathname.endsWith("/s/stream")).toBe(true);
        expect(init?.method ?? "GET").toBe("GET");
        return new Response(lines.map(item => JSON.stringify(item)).join("\n") + "\n", { headers: {
          "content-type": "application/x-ndjson", "x-eve-session-id": "s",
          "x-eve-stream-version": "27", "x-eve-stream-tail-index": String(lines.length),
        } });
      },
    });
    return (await client.createSession("s")).controls!;
  };
  const start = () => lines.push(line(
    { type: "turn.started", data: { ...scope, cause: { deliveryId: "d" }, follows: null } },
    consume("d"), tool("one", false), tool("two", true),
  ), delta("p", "Read", "text"));
  return { connect, lines, start, reads: () => reads };
}

it("replaces a preview across connections and discards interrupted, foreign and private material", async () => {
  const { connect, lines, start } = setup();
  const first = await connect();
  expect(await first.progress!("d")).toMatchObject({ status: "queued" });
  start();
  const a = await first.progress!("d");
  expect(a).toMatchObject({ status: "running", preview: "Read", toolCalls: 1 });
  const resumed = await connect();
  const after = a!.cursor;
  expect(await resumed.progress!("d", { after })).toBeUndefined();
  await expect((await connect("other")).progress!("d", { after })).rejects.toThrow("cursor");
  await expect(resumed.progress!("q", { after })).rejects.toThrow("cursor");
  await expect(resumed.progress!("d", { after: after + "00" })).rejects.toThrow("cursor");
  lines.push(delta("p", "ing"), delta("r", "private", "reasoning"),
    delta("foreign", "private", "text", { turnId: "other" }),
    delta("nested", "private", "text", { ...scope, taskId: "child" }),
    delta("context", "private", "text", { ...scope, changeId: "change" }));
  const next = await resumed.progress!("d", { after });
  expect(next?.preview).toBe("Reading");
  expect(JSON.stringify(next)).not.toContain("private");
  expect((await resumed.progress!("q"))?.preview).toBeUndefined();
  expect(await resumed.recover!("d")).toBeUndefined();
  lines.push(line({ type: "content.completed", scope, data: {
    partId: "p", kind: "text", phase: "reply", value: "private", interrupted: true,
  } }));
  expect((await resumed.progress!("d"))?.preview).toBeUndefined();
  lines.push(line({ type: "turn.settled", data: { ...scope, outcome: "cancelled" } },
    { type: "delivery.settled", data: { ...scope, deliveryId: "d", outcome: "failed" } }));
  expect(await resumed.progress!("d")).toMatchObject({ status: "cancelled" });
  expect(await resumed.recover!("d")).toBeUndefined();
});

it("suppresses shared-turn previews and refuses a superseded branch", async () => {
  const { connect, lines, start } = setup();
  start();
  lines.push(line(consume("q")));
  const controls = await connect();
  for (const id of ["q","d"]) expect((await controls.progress!(id))?.preview).toBeUndefined();
  lines.push(line(
    { type: "content.completed", scope, data: { partId: "p", kind: "text", phase: "reply", value: "Done" } },
    { type: "turn.settled", data: { ...scope, outcome: "completed", reply: ["p"] } },
    { type: "delivery.settled", data: { ...scope, deliveryId: "d", outcome: "handled" } },
  ));
  expect((await controls.recover!("d"))?.text).toBe("Done");
  lines.push(line(
    { type: "context.started", data: { changeId: "clear", kind: "clear" } },
    { type: "context.settled", data: { changeId: "clear", kind: "clear", outcome: "completed", selects: null } },
  ));
  expect((await controls.inspect!()).turns).toEqual([]);
  expect((await controls.progress!("d"))?.status).toBe("missing");
  expect(await controls.recover!("d")).toBeUndefined();
});

it("inspects and projects a live delivery from one authorized service read", async () => {
  const { connect, lines, start, reads } = setup();
  start();
  const controls = await connect();
  lines.push(delta("private", "private", "text", { ...scope, taskId: "child" }));
  // A finite snapshot can issue more than one GET to cover its tail.
  const baseline = reads();
  expect((await controls.inspect!()).observation).toBeUndefined();
  const ordinary = reads() - baseline;
  expect(ordinary).toBeGreaterThan(0);
  const before = reads();
  const first = await controls.inspect!(undefined, { observe: "d" });
  expect(first.observation).toMatchObject({ receipt: "d", status: "running", preview: "Read", toolCalls: 1 });
  expect(JSON.stringify(first)).not.toContain("private");
  expect(reads() - before).toBe(ordinary);
  lines.push(line(
    { type: "content.completed", scope, data: { partId: "p", kind: "text", phase: "reply", value: "Done" } },
    { type: "turn.settled", data: { ...scope, outcome: "completed", reply: ["p"] } },
    { type: "delivery.settled", data: { ...scope, deliveryId: "d", outcome: "handled" } },
  ));
  const settled = reads();
  await controls.inspect!();
  const settledReads = reads() - settled;
  const prior = reads();
  const second = await controls.inspect!(undefined, { observe: "d" });
  expect(second.observation).toEqual({ receipt: "d", status: "completed", text: "Done" });
  expect(settledReads).toBeGreaterThan(0);
  expect(reads() - prior).toBe(settledReads);
});
