/**
 * proposePlan drives the resolved AgentProvider in PLAN mode to PRODUCE the batched DATA diff, then
 * shapes the propose-only PlanProposal (residual 034: buildPlanProposal does not drive the agent).
 * It APPLIES NOTHING and opens the preview as a LINK, never an iframe (§70.2, §9.4, FR-015).
 */

import { describe, expect, it, vi } from "vitest";
import { proposePlan } from "../../src/console/permission/plan-mode.js";
import { cannedOutput } from "../fakes.js";
import { makeOutput } from "@ever-zero/core";
import type { AgentProvider, Output, Prompt, GenOpts } from "@ever-zero/core";

/** A passthrough Standard Schema stub. */
const schema = { "~standard": { version: 1 as const, vendor: "t", validate: (value: unknown) => ({ value }) } };

/** An agent whose generate returns the given Output (the model's plan). */
function planAgent(output: Output): AgentProvider {
  return {
    generate: vi.fn(async (_p: Prompt, _o?: GenOpts) => output),
    async *stream() {
      yield* [];
    },
  };
}

describe("proposePlan — drives the agent, applies nothing (FR-015)", () => {
  it("drives agent.generate with the plan intent and applies NOTHING", async () => {
    const agent = planAgent(cannedOutput());
    const proposal = await proposePlan({
      objective: "freshen the homepage",
      agent,
      previewUrlFor: (o) => `https://preview.zero.ever.co/${encodeURIComponent(o)}`,
    });
    expect(agent.generate).toHaveBeenCalledTimes(1);
    expect(proposal.applied).toBe(false);
    expect(proposal.previewRender.url).toMatch(/^https?:\/\//);
    expect(proposal).not.toHaveProperty("iframe");
  });

  it("projects the agent's declared plan edits into the batched dataDiff (all DATA, not code)", async () => {
    const output = makeOutput({
      plan: {
        type: "Plan",
        props: {
          edits: [
            { path: "content/home.md", target: "content", diff: "+ warmer copy" },
            { path: ".ever/instructions.md", target: "guidance", diff: "+ tone: warm" },
          ],
        },
      },
      schema,
    });
    const proposal = await proposePlan({
      objective: "warm up",
      agent: planAgent(output),
      previewUrlFor: () => "https://preview.zero.ever.co/x",
    });
    const diff = proposal.dataDiff as { path: string; target: string }[];
    expect(diff).toHaveLength(2);
    expect(diff[0]!.path).toBe("content/home.md");
    expect(diff[1]!.target).toBe("guidance");
  });

  it("projects a multi-SECTION plan tree into one content/<slug>.md DATA edit per section (real multi-file)", async () => {
    // No explicit `plan.props.edits` — the projector WALKS the plan's section tree (a structured plan
    // the agent emitted) into a real multi-file DATA diff, deterministically, no model call.
    const output = makeOutput({
      plan: {
        type: "Site",
        props: {},
        children: [
          { type: "Page", props: { title: "Pricing" }, children: [{ type: "Text", props: { text: "per-seat plans" } }] },
          { type: "Page", props: { heading: "About Us" }, children: [{ type: "Text", props: { text: "our story" } }] },
        ],
      } as never,
      schema,
    });
    const proposal = await proposePlan({
      objective: "rebuild the marketing site",
      agent: planAgent(output),
      previewUrlFor: () => "https://preview.zero.ever.co/x",
    });
    const diff = proposal.dataDiff as { path: string; target: string; diff: string }[];
    expect(diff).toHaveLength(2); // one reviewable content file per titled section.
    expect(diff.map((e) => e.path)).toEqual(["content/pricing.md", "content/about-us.md"]);
    expect(diff.every((e) => e.target === "content")).toBe(true); // all DATA, never code (Principle 1).
    expect(diff[0]!.diff).toContain("# Pricing");
    expect(diff[0]!.diff).toContain("per-seat plans");
    expect(proposal.applied).toBe(false); // still applies NOTHING.
  });

  it("degrades to a single objective-scoped content edit when the Output declares none", async () => {
    const proposal = await proposePlan({
      objective: "Make It Pop!",
      agent: planAgent(cannedOutput()),
      previewUrlFor: () => "https://preview.zero.ever.co/x",
    });
    const diff = proposal.dataDiff as { path: string; target: string }[];
    expect(diff).toHaveLength(1);
    expect(diff[0]!.path).toBe("content/plan-make-it-pop.md");
    expect(diff[0]!.target).toBe("content");
  });

  it("rejects a code-shaped declared edit before it is ever proposed (Principle 1)", async () => {
    const output = makeOutput({
      plan: { type: "Plan", props: { edits: [{ path: "src/Page.tsx", target: "content", diff: "+ code" }] } },
      schema,
    });
    await expect(
      proposePlan({ objective: "x", agent: planAgent(output), previewUrlFor: () => "https://x" }),
    ).rejects.toThrow(/code-shaped/i);
  });
});

describe("proposePlan — degrades gracefully with NO agent (creds-free, residual 034)", () => {
  it("does NOT crash with a null agent: proposes a single objective-scoped DATA edit, applies nothing", async () => {
    const proposal = await proposePlan({
      objective: "Freshen Homepage!",
      agent: null, // no model provisioned
      previewUrlFor: (o) => `https://preview.zero.ever.co/${encodeURIComponent(o)}`,
    });
    expect(proposal.applied).toBe(false);
    const diff = proposal.dataDiff as { path: string; target: string }[];
    expect(diff).toHaveLength(1);
    expect(diff[0]!.path).toBe("content/plan-freshen-homepage.md");
    expect(diff[0]!.target).toBe("content"); // DATA, never code (Principle 1)
    expect(proposal.previewRender.url).toMatch(/^https?:\/\//); // a LINK, never an iframe
    expect(proposal).not.toHaveProperty("iframe");
  });
});
