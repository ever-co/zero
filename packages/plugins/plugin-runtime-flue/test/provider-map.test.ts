/**
 * @ever-zero/plugin-runtime-flue · test/provider-map.test.ts — T014: requestFacet → in-process turn mapping.
 *
 * The request path is the REAL 035 surface: `requestFacet(h)` returns an `AgentProvider` whose
 *   `generate`/`stream` run ONE in-process Flue (pi-ai) turn (corrections #2/#3). `generate` drives a
 *   stubbed `runOnce` and maps the turn to a born-`Untrusted` Ever Zero `Output`; `stream` maps Flue stream
 *   events to `Delta` (text → `partial`, tool → `tool-call`, done → `final`) and terminates in exactly
 *   one `final` (FR-011/FR-012). All creds-free + Flue-free via a stubbed engine.
 *
 * RED until T026.
 */

import { describe, expect, it } from "vitest";

import { makeInProcessFacet } from "../src/run/in-process.js";
import type { FlueInProcessEngine } from "../src/run/in-process.js";
import { toOutputPayload, toDelta } from "../src/map.js";
import { isOutputPayload } from "@ever-zero/core";

/** A stubbed single-turn Flue engine: scripted result + scripted stream events. */
function stubEngine(script: {
  result?: unknown;
  events?: readonly unknown[];
  onRun?: () => void;
}): FlueInProcessEngine {
  return {
    runOnce(_input: unknown): Promise<unknown> {
      script.onRun?.();
      return Promise.resolve(script.result ?? { type: "done", output: { text: "ok" } });
    },
    streamOnce(_input: unknown): AsyncIterable<unknown> {
      const events = script.events ?? [{ type: "done", output: { text: "ok" } }];
      return {
        async *[Symbol.asyncIterator]() {
          for (const e of events) yield e;
        },
      };
    },
  };
}

describe("toOutputPayload / toDelta — pure, vendor-free maps", () => {
  it("toOutputPayload maps a finished turn to a born-Untrusted Output (typed plan)", () => {
    const out = toOutputPayload({ type: "done", output: { text: "hello" } });
    expect(isOutputPayload(out)).toBe(true);
  });

  it("toDelta maps text → partial, tool → tool-call, done → final", () => {
    expect(toDelta({ type: "text", text: "hi" }).kind).toBe("partial");
    const tc = toDelta({ type: "tool", name: "search" });
    expect(tc.kind).toBe("tool-call");
    if (tc.kind === "tool-call") expect(tc.name).toBe("search");
    expect(toDelta({ type: "done", output: { text: "x" } }).kind).toBe("final");
  });
});

describe("makeInProcessFacet — AgentProvider over a stubbed in-process turn", () => {
  it("generate runs runOnce ONCE and returns an Untrusted Output", async () => {
    let runs = 0;
    const facet = makeInProcessFacet(stubEngine({ onRun: () => runs++ }));
    const out = await facet.generate("hi");
    expect(runs).toBe(1);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("stream maps events to deltas and ends in exactly one final", async () => {
    const facet = makeInProcessFacet(
      stubEngine({
        events: [
          { type: "text", text: "thinking" },
          { type: "tool", name: "search" },
          { type: "done", output: { text: "done" } },
        ],
      }),
    );
    const kinds: string[] = [];
    for await (const d of facet.stream("hi")) kinds.push(d.kind);
    expect(kinds).toEqual(["partial", "tool-call", "final"]);
    expect(kinds.filter((k) => k === "final")).toHaveLength(1);
  });
});
