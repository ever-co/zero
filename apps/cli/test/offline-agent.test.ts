/**
 * the creds-free OFFLINE AgentProvider FLOOR (src/offline-agent.ts). This is the
 * deterministic, model-free provider the CLI binds when no real AgentProvider resolves, so the whole
 * teaching family works out of the box. These tests drive the REAL provider end-to-end and assert
 * genuine observable behavior: the intent-text extraction across prompt shapes, the title casing +
 * clamping, the synthesized one-node UI plan that ECHOES the intent, the offline provenance marker,
 * and the generate/stream contract (stream MUST terminate in exactly one final). No model, no network.
 */

import { describe, expect, it } from "vitest";
import {
  OfflineAgent,
  makeOfflineAgent,
  intentTextOf,
  synthesizeOfflineOutput,
  OFFLINE_NOTICE,
} from "../src/offline-agent.js";
import type { Delta, GenOpts, Output, Prompt } from "@ever-zero/core";

describe("intentTextOf — extracts the human-readable intent across prompt shapes", () => {
  it("a bare string prompt is used verbatim (trimmed)", () => {
    expect(intentTextOf("  teach me  ")).toBe("teach me");
  });

  it("a structured prompt whose intent is a string", () => {
    expect(intentTextOf({ intent: "  remember this  " } as unknown as Prompt)).toBe("remember this");
  });

  it("joins the conventional text-bearing fields of an object intent (in field order)", () => {
    const p = { intent: { verb: "fact", text: "Prices are USD", goal: "clarity", route: "/pricing" } } as unknown as Prompt;
    // Field order is text, goal, body, route, source, value.
    expect(intentTextOf(p)).toBe("Prices are USD — clarity — /pricing");
  });

  it("an object intent with no text-bearing field yields the empty string", () => {
    expect(intentTextOf({ intent: { verb: "noop" } } as unknown as Prompt)).toBe("");
  });

  it("a null/absent intent yields the empty string", () => {
    expect(intentTextOf({} as unknown as Prompt)).toBe("");
    expect(intentTextOf({ intent: null } as unknown as Prompt)).toBe("");
  });
});

describe("synthesizeOfflineOutput — deterministic, intent-echoing one-node plan", () => {
  it("echoes the intent text into the plan props.text and Title-cases props.title", () => {
    const out = synthesizeOfflineOutput({ intent: { text: "prices are usd" } } as unknown as Prompt);
    const plan = (out as { plan: { type: string; props: { text: string; title: string } } }).plan;
    expect(plan.type).toBe("Text");
    expect(plan.props.text).toBe("prices are usd");
    expect(plan.props.title).toBe("Prices Are Usd"); // title-cased
  });

  it("an empty intent falls back to a clear non-empty text + title (never crashes)", () => {
    const out = synthesizeOfflineOutput({} as unknown as Prompt);
    const plan = (out as { plan: { props: { text: string; title: string } } }).plan;
    expect(plan.props.text).toBe("Offline preview — no model configured.");
    expect(plan.props.title).toBe("Ever Zero — Offline Preview");
  });

  it("clamps a very long intent title with an ellipsis (tidy one-liner)", () => {
    const long = "x".repeat(200);
    const out = synthesizeOfflineOutput({ intent: { text: long } } as unknown as Prompt);
    const title = (out as { plan: { props: { title: string } } }).plan.props.title;
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.endsWith("…")).toBe(true);
  });

  it("stamps the offline provenance marker (meta.offline + the human notice)", () => {
    const out = synthesizeOfflineOutput("hello") as Output & { meta?: { offline: boolean; notice: string } };
    expect(out.meta?.offline).toBe(true);
    expect(out.meta?.notice).toBe(OFFLINE_NOTICE);
  });

  it("is pure — the same prompt yields a deeply-equal Output (golden-friendly)", () => {
    const p = { intent: { text: "stable" } } as unknown as Prompt;
    expect(synthesizeOfflineOutput(p)).toEqual(synthesizeOfflineOutput(p));
  });
});

describe("OfflineAgent — the AgentProvider contract (generate + stream)", () => {
  it("generate resolves to the synthesized Output", async () => {
    const agent = new OfflineAgent();
    const out = await agent.generate({ intent: { text: "go live" } } as unknown as Prompt);
    expect((out as { plan: { props: { text: string } } }).plan.props.text).toBe("go live");
  });

  it("stream yields one partial then exactly one terminal final (stream contract)", async () => {
    const agent = makeOfflineAgent();
    const deltas: Delta[] = [];
    for await (const d of agent.stream({ intent: { text: "streamed" } } as unknown as Prompt)) deltas.push(d);
    // The terminal delta is the single `final` carrying the complete Output (kind === "final").
    const finals = deltas.filter((d) => d.kind === "final");
    expect(finals.length).toBe(1);
    // The partial precedes the final (partial→final stream shape).
    expect(deltas[0]!.kind).toBe("partial");
    expect(deltas[deltas.length - 1]!.kind).toBe("final");
    const finalOut = (finals[0] as { kind: "final"; output: Output }).output as { plan: { props: { text: string } } };
    expect(finalOut.plan.props.text).toBe("streamed");
  });

  it("makeOfflineAgent returns a fresh OfflineAgent instance", () => {
    expect(makeOfflineAgent()).toBeInstanceOf(OfflineAgent);
  });

  it("the synthesized Output carries the permissive passthrough schema (its validate echoes the value)", () => {
    // The offline floor stamps a passthrough StandardSchema onto the Output; exercising its `validate`
    // (the standard-schema entrypoint) proves the carried schema is a real, working validator.
    const out = synthesizeOfflineOutput("x") as { schema: { "~standard": { validate: (v: unknown) => { value: unknown } } } };
    expect(out.schema["~standard"].validate({ any: 1 })).toEqual({ value: { any: 1 } });
  });
});

describe("synthesizeOfflineOutput — 041 instruction layer: meta.instructions + provenance (FR-014)", () => {
  const PREAMBLE = { text: "Always be concise.", contentHash: "abc12345" };
  const withPreamble = { providerOptions: { instructionPreamble: PREAMBLE } } as unknown as GenOpts;

  it("records meta.instructions = { contentHash, applied: true } when the layer is applied", () => {
    const out = synthesizeOfflineOutput("hello", withPreamble) as {
      meta?: { instructions?: { contentHash?: string; applied?: boolean } };
    };
    expect(out.meta?.instructions).toEqual({ contentHash: "abc12345", applied: true });
  });

  it("adds an instructions-applied provenance entry carrying the contentHash", () => {
    const out = synthesizeOfflineOutput("hello", withPreamble) as {
      provenance?: Array<{ source: string; ref?: string }>;
    };
    const entry = out.provenance?.find((p) => p.source === "ever:instructions-applied");
    expect(entry?.ref).toBe("abc12345");
  });

  it("WITHOUT a preamble adds nothing (zero-cost, FR-010) and stays byte-identical to before", () => {
    const out = synthesizeOfflineOutput("hello") as {
      meta?: { instructions?: unknown };
      provenance?: unknown;
    };
    expect(out.meta?.instructions).toBeUndefined();
    expect(out.provenance).toBeUndefined();
  });

  it("an EMPTY-text preamble is treated as ABSENT (no meta.instructions; FR-010)", () => {
    const out = synthesizeOfflineOutput("hello", {
      providerOptions: { instructionPreamble: { text: "  \n", contentHash: "x" } },
    } as unknown as GenOpts) as { meta?: { instructions?: unknown } };
    expect(out.meta?.instructions).toBeUndefined();
  });
});
