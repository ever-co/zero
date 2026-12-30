/** 071 T001–003. The same records from the runtime, a native reader and the Rust host. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { traceConversation, withSpan } from "@ever-zero/runtime";
import { createTelemetry, measure, observation, type Observation } from "../src/index.js";

const rows = JSON.parse(readFileSync(new URL("../../../../docs/specs/071-operational-telemetry/events.json",
  import.meta.url), "utf8")) as (Observation & {ms: number})[];

it("projects shared events and drops all other fields", () => {
  for (const { ms, ...record } of rows) {
    expect(measure(record.operation, record.outcome, ms)).toEqual(record);
    const input = { ...record, user:"private" };
    expect(observation(input)).toEqual(record);
  }
  expect(() => measure("stage.resolve", "ok", -1)).toThrow();
  expect(() => observation({ ...rows[0]!, operation:"secret" } as unknown as Observation)).toThrow();
});

it("measures a real conversation without ever observing its private payload", async () => {
  const events: Observation[] = [];
  const sink = createTelemetry({write: event => { events.push(event); }});
  const send = async () => ({ status:"completed" as const, text:"private", receipt:"private", interactions:[], ended:false });
  const conversation = traceConversation({send, respond:send, async cancel() { throw new Error("private"); }},sink);
  expect((await conversation.send("private")).text).toBe("private");
  await expect(conversation.cancel("private")).rejects.toThrow("private");
  await expect(withSpan(sink,"stage.resolve",{url:"private"},async () => { throw new Error("private"); })).rejects.toThrow();
  sink.emit("private");
  sink.emit("stage.cache", { outcome: "private" });
  expect((await sink.flush()).pending).toBe(0);
  expect(events.map(e => [e.operation,e.outcome])).toEqual([
    ["conversation.send","completed"], ["conversation.cancel","error"], ["stage.resolve","error"], ["stage.cache","unknown"],
  ]);
  expect(JSON.stringify(events)).not.toContain("private");
});

it("contains observer failures, duplicate endings and a stalled submission", async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const write = vi.fn(() => wait);
  const sink = createTelemetry({ capacity:1, write, trace:()=>{throw new Error("private");} });
  const span = sink.startSpan("stage.ground");
  span.end();
  span.end();
  sink.emit("stage.persist");
  expect(await sink.flush(10)).toEqual({pending:1,dropped:1,failed:2});
  expect(write).toHaveBeenCalledTimes(1);
  release();
  expect((await sink.flush()).pending).toBe(0);
  const bad = createTelemetry({write:async()=>{throw new Error("private");}});
  bad.emit("stage.ingress");
  expect((await bad.flush()).failed).toBe(1);
});
