/**
 * The always-on ORCHESTRATOR folds recognize → precedence → assemble into ONE preamble for the live
 * prompt path (041-agent-instructions; FR-005/FR-007/FR-010/FR-014; CON-001).
 * @ever-zero/core · packages/core/test/instructions/orchestrate.test.ts
 *
 * The recognizer, precedence pass, and assembler are each unit-tested; this pins the missing seam that
 * composes them — `assembleInstructionPreamble` — the one the runtime/CLI host calls at boot:
 *   - a repo with a recognized identity file (SOUL.md) yields a non-empty preamble whose text carries
 *     the file body and whose contentHash is stable + deterministic (FR-005/FR-007);
 *   - a greenfield repo (nothing recognized) yields an EMPTY preamble — no parts, empty text, a stable
 *     hash — so the host threads NOTHING onto the prompt (zero-cost, FR-010);
 *   - the canonical sink (`.ever/instructions.md`) is assembled LAST and wins on conflict (D3);
 *   - the unified AGENTS.md agent sections are routed into the preamble;
 *   - a sub-agent scope returns ONLY that scope's files (no cross-scope bleed, FR-015).
 *
 * PURE / offline: in-memory layout + injected readBody, no fs/model/network.
 */

import { describe, it, expect } from "vitest";
import { assembleInstructionPreamble } from "../../src/instructions/index.js";
import type { AgentsDocument, ProjectLayout } from "../../src/instructions/index.js";

/** A minimal ProjectLayout that locates the `instructions` concept at the given candidate paths. */
function layoutWith(paths: readonly string[]): ProjectLayout {
  return {
    root: "/repo",
    conventions: Object.freeze([]) as never,
    locate(concept) {
      if (concept !== "instructions") return [];
      return [{ concept: "instructions", convention: "repo-root", paths: [...paths], source: "detected" }] as never;
    },
  } as unknown as ProjectLayout;
}

/** An injected reader over an in-memory file map; a missing path resolves to '' (treated as ABSENT). */
function readerFor(files: Record<string, string>): (path: string) => () => Promise<string> {
  return (path: string) => async (): Promise<string> => files[path] ?? "";
}

describe("041 orchestrate · assembleInstructionPreamble (the live-prompt seam)", () => {
  it("a recognized identity file yields a non-empty, deterministic preamble (FR-005/FR-007)", async () => {
    const layout = layoutWith(["SOUL.md"]);
    const readBody = readerFor({ "SOUL.md": "I am a calm, concise agent.\n" });
    const a = await assembleInstructionPreamble({ layout, readBody });
    const b = await assembleInstructionPreamble({ layout, readBody });
    expect(a.text).toContain("calm, concise agent");
    expect(a.parts.some((p) => p.role === "identity")).toBe(true);
    // deterministic: identical inputs ⇒ identical preamble + hash (FR-008)
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.text).toBe(b.text);
  });

  it("a greenfield repo (nothing recognized) yields an EMPTY, zero-cost preamble (FR-010)", async () => {
    const layout = layoutWith([]); // nothing located
    const pre = await assembleInstructionPreamble({ layout, readBody: readerFor({}) });
    expect(pre.parts).toHaveLength(0);
    expect(pre.text).toBe("");
    expect(pre.contentHash).toMatch(/\S/); // still a concrete, stable hash
  });

  it("an empty-bodied recognized file contributes nothing (treated as ABSENT, FR-010)", async () => {
    const layout = layoutWith(["SOUL.md"]);
    const pre = await assembleInstructionPreamble({ layout, readBody: readerFor({ "SOUL.md": "   \n" }) });
    expect(pre.text).toBe("");
    expect(pre.parts).toHaveLength(0);
  });

  it("the canonical sink (.ever/instructions.md) is assembled LAST and wins on conflict (D3)", async () => {
    const layout = layoutWith(["SOUL.md", ".ever/instructions.md"]);
    const readBody = readerFor({
      "SOUL.md": "I am the identity.\n",
      ".ever/instructions.md": "SINK-WINS: prefer concise answers.\n",
    });
    const pre = await assembleInstructionPreamble({ layout, readBody });
    const sinkPart = pre.parts.find((p) => p.role === "instructions");
    expect(sinkPart?.slot).toBe(7);
    expect(pre.text.indexOf("I am the identity")).toBeLessThan(pre.text.indexOf("SINK-WINS"));
    expect(pre.text.trimEnd().endsWith("SINK-WINS: prefer concise answers.")).toBe(true);
  });

  it("the unified AGENTS.md agent sections are routed into the preamble", async () => {
    const layout = layoutWith([]);
    const agentsDoc: AgentsDocument = {
      path: "AGENTS.md",
      hasAgentSections: true,
      sections: [
        { heading: "Tooling", body: "Run pnpm build.", route: "tooling", routedBy: "default" },
        { heading: "Agent", body: "BE HELPFUL TO USERS.", route: "agent", routedBy: "recognized-heading", as: "fallback" },
      ],
    };
    const pre = await assembleInstructionPreamble({ layout, readBody: readerFor({}), agentsDoc });
    // only the agent-routed section enters the served prompt; the tooling section is left out (FR-003)
    expect(pre.text).toContain("BE HELPFUL TO USERS");
    expect(pre.text).not.toContain("Run pnpm build");
  });

  it("a sub-agent scope returns ONLY that scope's files (no cross-scope bleed, FR-015)", async () => {
    const layout = layoutWith(["SOUL.md", "agents/triage/SOUL.md"]);
    const readBody = readerFor({
      "SOUL.md": "ROOT identity.\n",
      "agents/triage/SOUL.md": "TRIAGE identity.\n",
    });
    const sub = await assembleInstructionPreamble({ layout, readBody, scope: { subAgent: "triage" } });
    expect(sub.text).toContain("TRIAGE identity");
    expect(sub.text).not.toContain("ROOT identity");
    const root = await assembleInstructionPreamble({ layout, readBody, scope: "root" });
    expect(root.text).toContain("ROOT identity");
    expect(root.text).not.toContain("TRIAGE identity");
  });
});
