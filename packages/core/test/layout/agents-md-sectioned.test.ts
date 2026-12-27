/**
 * T020/T035 — PURE sectioned-`AGENTS.md` recognition + cross-convention instruction assembly order
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/agents-md-sectioned.test.ts
 *
 * `AGENTS.md` is context-gated (research Decision 9): one sectioned file may carry BOTH
 * repo-tooling guidance AND served-agent instruction sections; only the agent-instruction sections
 * route to instruction assembly — WITHOUT requiring a duplicate file. The recognition over the
 * file's TEXT is pure here; the fs read that supplies the text is U4 (kernel).
 *
 * PURE / offline / deterministic: in-memory text + filename-list fixtures only, no fs (Principle 8).
 * Covers T020 (sectioned AGENTS.md) + the assembly-order surface; T021 (cross-convention order)
 * ships as a skipped TODO pending the open [NEEDS CLARIFICATION].
 */

import { describe, it, expect } from "vitest";
import {
  splitAgentsMd,
  assemblyOrder,
} from "../../src/onramp/layout/conventions.js";

const AGENTS_MD = [
  "# Repo tooling",
  "Run `pnpm build` before pushing.",
  "",
  "## Agent instructions",
  "You are Support. Be calm and precise; never invent facts.",
  "",
  "## Agent: persona",
  "Cite a source for every claim.",
].join("\n");

describe("T020 · sectioned AGENTS.md is split into tooling vs agent-instruction sections", () => {
  it("surfaces the agent-instruction sections without dropping the file", () => {
    const split = splitAgentsMd(AGENTS_MD);
    expect(split.instructions.length).toBeGreaterThan(0);
    expect(split.instructions.join("\n")).toMatch(/You are Support/);
    expect(split.instructions.join("\n")).toMatch(/Cite a source/);
  });

  it("keeps repo-tooling guidance OUT of the instruction sections (context-gated)", () => {
    const split = splitAgentsMd(AGENTS_MD);
    expect(split.instructions.join("\n")).not.toMatch(/pnpm build/);
    expect(split.tooling.join("\n")).toMatch(/pnpm build/);
  });

  it("an AGENTS.md with NO agent-instruction section yields no instruction sections", () => {
    const split = splitAgentsMd("# Repo tooling\nRun the linter.\n");
    expect(split.instructions).toEqual([]);
    expect(split.tooling.length).toBeGreaterThan(0);
  });

  it("is deterministic (same text => same split)", () => {
    expect(splitAgentsMd(AGENTS_MD)).toEqual(splitAgentsMd(AGENTS_MD));
  });
});

describe("T035 · instruction-source assembly order is deterministic + documented", () => {
  it("orders recognized identity files in a stable, documented order", () => {
    const present = ["PROMPT.md", "AGENTS.md", "SOUL.md", "RULES.md", "DUTIES.md"];
    const a = assemblyOrder(present);
    const b = assemblyOrder([...present].reverse());
    expect(a).toEqual(b); // order is canonical, not input-driven
    // SOUL.md (identity) precedes RULES.md (rules) precedes DUTIES.md in the documented order
    expect(a.indexOf("SOUL.md")).toBeLessThan(a.indexOf("RULES.md"));
    expect(a.indexOf("RULES.md")).toBeLessThan(a.indexOf("DUTIES.md"));
  });

  it("only the recognized canonical filenames are surfaced (unknowns dropped)", () => {
    const order = assemblyOrder(["SOUL.md", "README.md", "RULES.md"]);
    expect(order).toContain("SOUL.md");
    expect(order).toContain("RULES.md");
    expect(order).not.toContain("README.md");
  });

  it("is empty when no canonical instruction file is present", () => {
    expect(assemblyOrder(["README.md", "LICENSE"])).toEqual([]);
  });
});

describe("T021 · cross-convention assembly order (open [NEEDS CLARIFICATION])", () => {
  // The total order ACROSS conventions (e.g. repo-root SOUL.md + a sectioned AGENTS.md +
  // .ever/instructions.md) is not yet ratified. Pinned proposal (research): repo-root identity
  // files, then sectioned AGENTS.md agent sections, then .ever/instructions.md — but the final
  // interleave is routed to Governance. Skipped until the clarification lands.
  it.skip("TODO(NEEDS CLARIFICATION): cross-convention interleave order is ratified", () => {
    expect(true).toBe(true);
  });
});
