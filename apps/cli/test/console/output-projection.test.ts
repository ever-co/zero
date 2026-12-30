/**
 * console/output-projection — the REAL Output→text projector (audit Tier-3 console cosmetics: the
 * turn loop's `deltaToText` JSON-stringified the opaque partial patch as "agent text"). These tests
 * assert REAL behavior:
 *   - a FINAL Output's plan tree projects to its human-readable copy (text/title/label leaves), in
 *     document order, NOT a raw JSON dump;
 *   - the adapter's vendor-free partials (`partialPlan`, `toolCall`, `toolResult`) project to readable
 *     streamed copy / concise tool lines;
 *   - an opaque/unknown patch contributes NOTHING (we never surface raw JSON as prose);
 *   - the REAL `usage.totalTokens` is read off the Output when the adapter reports it, else a real
 *     token ESTIMATE over the text — never a char-count.
 */

import { describe, expect, it } from "vitest";
import { makeOutput, partial, final, type StandardSchema } from "@ever-zero/core";
import { makeOfflineAgent } from "../../src/offline-agent.js";
import {
  collectPlanText,
  projectOutputText,
  projectPartialText,
  deltaToText,
  readUsageFromOutput,
  estimateTokens,
} from "../../src/console/output-projection.js";

const schema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) },
};

describe("collectPlanText — lift readable leaves from a plan tree", () => {
  it("collects text/title/label in document order, collapsing an adjacent duplicate", () => {
    const plan = {
      type: "Page",
      props: { title: "Welcome" },
      children: [
        { type: "Heading", props: { heading: "Welcome" } }, // dup of the title → collapsed
        { type: "Text", props: { text: "the body copy" } },
        { type: "Button", props: { label: "Sign up" } },
      ],
    };
    expect(collectPlanText(plan)).toEqual(["Welcome", "the body copy", "Sign up"]);
  });

  it("ignores non-display props and tolerates arbitrary nesting", () => {
    const plan = { type: "Box", props: { className: "p-4", id: "x" }, children: [{ type: "Text", props: { text: "hi" } }] };
    expect(collectPlanText(plan)).toEqual(["hi"]);
  });

  it("lifts a RAW STRING node directly (the visit string-node arm) and collapses an adjacent duplicate", () => {
    // A children array carrying a bare string leaf → `visit` pushes it via `pushUnique`; the repeated
    // adjacent "same" collapses to one (the pushUnique adjacent-dup guard).
    const plan = { type: "Page", props: {}, children: ["alpha", "same", "same", "omega"] };
    expect(collectPlanText(plan)).toEqual(["alpha", "same", "omega"]);
  });
});

describe("projectOutputText — a final Output's readable copy", () => {
  it("projects the plan's copy, never a JSON dump", () => {
    const output = makeOutput({
      plan: { type: "Page", props: { title: "Pricing" }, children: [{ type: "Text", props: { text: "per-seat" } }] } as never,
      schema,
    });
    const text = projectOutputText(output);
    expect(text).toBe("Pricing\nper-seat");
    expect(text).not.toContain("{");
    expect(text).not.toContain("type");
  });
});

describe("projectPartialText — vendor-free partial patches", () => {
  it("reads the same plan text from the offline provider's wrapped partial and final", async () => {
    const text: string[] = [];
    for await (const event of makeOfflineAgent().stream("Nearby Trails")) text.push(deltaToText(event));
    expect(text).toEqual(["Nearby Trails", "Nearby Trails"]);
  });

  it("reads only display leaves inside the wrapper, preserving direct plan nodes", () => {
    const plan = { type: "Text", props: { text: "Visible" } };
    const meta = { props: { text: "internal" } };
    expect(projectPartialText({ partialPlan: { plan, meta, schema: meta } })).toBe("Visible");
    expect(projectPartialText({ partialPlan: { plan: null, meta } })).toBe("");
    expect(projectPartialText({ partialPlan: { plan: "opaque", meta } })).toBe("");
    expect(projectPartialText({ partialPlan: { plan: ["opaque"], meta } })).toBe("");
    expect(projectPartialText({ partialPlan: { ...plan, plan: meta } })).toBe("Visible");
  });

  it("projects a half-arrived partialPlan into its readable leaves", () => {
    expect(projectPartialText({ partialPlan: { type: "Text", props: { text: "streaming…" } } })).toBe("streaming…");
  });

  it("renders a toolCall as `→ tool(args)` and a toolResult as `← tool: result`", () => {
    expect(projectPartialText({ toolCall: { tool: "read_file", args: { path: "a.md" } } })).toBe(
      '→ read_file({"path":"a.md"})',
    );
    expect(projectPartialText({ toolResult: { tool: "read_file", result: "ok" } })).toBe("← read_file: ok");
  });

  it("falls back to the `tool` label when the tool name is NOT a string (toolCall + toolResult)", () => {
    // A toolCall/toolResult whose `tool` is non-string → the `"tool"` default fallback runs, and the
    // number/boolean/JSON-blob args are compactly summarized.
    expect(projectPartialText({ toolCall: { tool: 123, args: 7 } })).toBe("→ tool(7)");
    expect(projectPartialText({ toolResult: { tool: null, result: true } })).toBe("← tool: true");
    // A long string arg is truncated with an ellipsis (the >80 char summarizeArgs arm).
    const long = "x".repeat(200);
    expect(projectPartialText({ toolCall: { tool: "t", args: long } })).toBe(`→ t(${"x".repeat(77)}…)`);
    // A long JSON object is truncated too (the JSON.stringify >80 arm).
    const bigObj = { k: "y".repeat(200) };
    expect(projectPartialText({ toolResult: { tool: "t", result: bigObj } })).toMatch(/← t: .{77}…$/);
    // A value JSON.stringify THROWS on (a BigInt) → the summarizeArgs catch returns "" (no crash).
    expect(projectPartialText({ toolCall: { tool: "t", args: 9n } })).toBe("→ t()");
  });

  it("contributes NOTHING for an opaque/unknown patch (never raw JSON as prose)", () => {
    expect(projectPartialText({ step: 1 })).toBe("");
    expect(projectPartialText(42)).toBe("");
    expect(projectPartialText(null)).toBe("");
  });
});

describe("deltaToText — partial OR final", () => {
  it("projects a final delta's Output and an opaque partial to ''", () => {
    const output = makeOutput({ plan: { type: "Text", props: { text: "done" } } as never, schema });
    expect(deltaToText(final(output))).toBe("done");
    expect(deltaToText(partial({ step: 9 }))).toBe("");
  });
});

describe("usage projection — REAL tokens, not char-count", () => {
  it("estimateTokens counts word/symbol tokens, not characters", () => {
    expect(estimateTokens("alpha beta gamma")).toBe(3); // 3 words (16 chars) → 3 tokens, not 16.
    expect(estimateTokens("a, b!")).toBe(4); // a , b ! → 4 tokens.
    expect(estimateTokens("")).toBe(0);
  });

  it("reads usage.totalTokens off the Output when the adapter reports it", () => {
    // An adapter that attaches real usage to the Output (provider-ai-sdk surfaces usage.totalTokens).
    const withUsage = makeOutput({ plan: { type: "Text", props: { text: "x" } } as never, schema });
    (withUsage as unknown as Record<string, unknown>)["usage"] = { totalTokens: 1234, costUsd: 0.02 };
    expect(readUsageFromOutput(withUsage)).toEqual({ totalTokens: 1234, costUsd: 0.02 });
  });

  it("reads usage from meta.usage and ignores a non-finite count", () => {
    const out = makeOutput({ plan: { type: "Text", props: { text: "x" } } as never, schema });
    (out as unknown as Record<string, unknown>)["meta"] = { usage: { totalTokens: 7 } };
    expect(readUsageFromOutput(out)).toEqual({ totalTokens: 7 });

    const bad = makeOutput({ plan: { type: "Text", props: { text: "x" } } as never, schema });
    (bad as unknown as Record<string, unknown>)["usage"] = { totalTokens: NaN };
    expect(readUsageFromOutput(bad)).toBeUndefined();
  });

  it("returns undefined when the adapter reports no usage (offline provider)", () => {
    const out = makeOutput({ plan: { type: "Text", props: { text: "x" } } as never, schema });
    expect(readUsageFromOutput(out)).toBeUndefined();
  });
});
