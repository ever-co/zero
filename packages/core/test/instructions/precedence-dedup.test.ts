/**
 * T009 — multi-source precedence + de-duplication for the instruction layer
 * (041-agent-instructions; FR-006/FR-009; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/precedence-dedup.test.ts
 *
 * When ONE role has multiple candidate sources, precedence is `ever.yml layout:` > `.ever/` >
 * the single present convention, and the CHOSEN source is logged (NFR-003). When the SAME
 * constraint appears in both a dedicated file AND an AGENTS.md section, it is de-duplicated once,
 * dedicated-file-first, and the merge is logged. Logging rides a pure data-event callback the
 * kernel wires to the existing ObservabilityPoint (no new kernel seam, CON-001).
 *
 * `applyInstructionPrecedence({ files, agentSections, log })` returns the resolved input set.
 *
 * PURE / offline / deterministic: in-memory + committed-fixture bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import { applyInstructionPrecedence } from "../../src/instructions/index.js";
import type {
  AgentsSection,
  PrecedenceCandidate,
  InstructionPrecedenceEvent,
} from "../../src/instructions/index.js";
import { fixtureFile, loadBodyFromText } from "./project-layout-fake.js";

function collect() {
  const events: InstructionPrecedenceEvent[] = [];
  return { log: (e: InstructionPrecedenceEvent) => events.push(e), events };
}

describe("T009 · precedence chooses one source per role and logs the choice (FR-006)", () => {
  it("ever.yml layout: override wins over .ever/ which wins over a single present convention", async () => {
    const override: PrecedenceCandidate = {
      role: "rules",
      path: "custom/RULES.md",
      alias: "RULES.md",
      scope: "root",
      loadBody: loadBodyFromText("- override rule\n"),
      source: "config",
    };
    const dotever: PrecedenceCandidate = {
      role: "rules",
      path: ".ever/rules.md",
      alias: "RULES.md",
      scope: "root",
      loadBody: loadBodyFromText("- dotever rule\n"),
      source: "dotever",
    };
    const detected: PrecedenceCandidate = {
      role: "rules",
      path: "RULES.md",
      alias: "RULES.md",
      scope: "root",
      loadBody: loadBodyFromText("- detected rule\n"),
      source: "detected",
    };

    const { log, events } = collect();
    const out = await applyInstructionPrecedence({
      files: [detected, dotever, override],
      agentSections: [],
      log,
    });

    const rules = out.files.filter((f) => f.role === "rules");
    expect(rules).toHaveLength(1);
    expect(rules[0]?.path).toBe("custom/RULES.md"); // the config override won
    const chosen = events.find((e) => e.kind === "source-chosen" && e.role === "rules");
    expect(chosen).toBeDefined();
    expect(chosen?.chosen).toBe("custom/RULES.md");
    expect(chosen?.considered).toEqual(
      expect.arrayContaining(["custom/RULES.md", ".ever/rules.md", "RULES.md"]),
    );
  });

  it("a single present source is chosen without ambiguity (still logged)", async () => {
    const { log, events } = collect();
    const out = await applyInstructionPrecedence({
      files: [fixtureFile("rules", "rules.md")],
      agentSections: [],
      log,
    });
    expect(out.files.filter((f) => f.role === "rules")).toHaveLength(1);
    expect(events.some((e) => e.kind === "source-chosen" && e.role === "rules")).toBe(true);
  });
});

describe("T009 · a constraint in BOTH a dedicated file and an AGENTS.md section de-dups once (FR-009)", () => {
  it("keeps the dedicated-file copy, drops the AGENTS.md duplicate, logs the merge", async () => {
    const rulesFile = fixtureFile("rules", "dup-rule/rules.md");
    const dupSection: AgentsSection = {
      heading: "Rules",
      // same constraint as dup-rule/rules.md, verbatim
      body: "Always cite a source for every claim.",
      route: "agent",
      routedBy: "recognized-heading",
      as: "rules",
    };

    const { log, events } = collect();
    const out = await applyInstructionPrecedence({
      files: [rulesFile],
      agentSections: [dupSection],
      log,
    });

    const allText =
      (await Promise.all(out.files.map((f) => f.loadBody()))).join("\n") +
      "\n" +
      out.agentSections.map((s) => s.body).join("\n");
    // the constraint appears exactly once across the resolved inputs
    const occurrences = allText.split("Always cite a source for every claim.").length - 1;
    expect(occurrences).toBe(1);
    // it was kept in the dedicated file (dedicated-file-first), so the AGENTS.md dup is gone
    expect(out.agentSections.every((s) => !/Always cite a source/.test(s.body))).toBe(true);
    const merge = events.find((e) => e.kind === "deduped");
    expect(merge).toBeDefined();
    expect(merge?.keptFrom).toContain("dup-rule/rules.md");
  });

  it("does NOT drop a distinct constraint that only the AGENTS.md section carries", async () => {
    const rulesFile = fixtureFile("rules", "dup-rule/rules.md");
    const uniqueSection: AgentsSection = {
      heading: "Rules",
      body: "Escalate refunds over $100 to a human reviewer.",
      route: "agent",
      routedBy: "recognized-heading",
      as: "rules",
    };
    const { log } = collect();
    const out = await applyInstructionPrecedence({
      files: [rulesFile],
      agentSections: [uniqueSection],
      log,
    });
    expect(out.agentSections.some((s) => /Escalate refunds/.test(s.body))).toBe(true);
  });
});

// [NEEDS CLARIFICATION] (T032 — route to Governance): the EXACT de-dup GRANULARITY (normalized-text
// vs block-level vs token-level) and the truncation/budget policy are interim defaults: 041 de-dups
// on normalized line text, dedicated-file-first, and logs every drop. The final granularity is open.
describe("T009 · de-dup granularity is an open clarification", () => {
  it.skip("TODO(NEEDS CLARIFICATION): the de-dup granularity + budget policy are ratified", () => {
    expect(true).toBe(true);
  });
});
