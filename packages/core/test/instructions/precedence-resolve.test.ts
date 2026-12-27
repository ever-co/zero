/**
 * T019 — applyInstructionPrecedence: pin the multi-source precedence + cross-source de-dup contract
 * (041-agent-instructions; FR-006/FR-009; NFR-003; CON-001; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/precedence-resolve.test.ts
 *
 * The happy-path override/single-source/dup cases are pinned by precedence-dedup.test.ts (T009).
 * This dedicated test pins the precedence pass's INTERNAL contract that T009 leaves implicit and
 * that downstream units (assembly) rely on:
 *
 *   PRECEDENCE (one source per role, logged — NFR-003):
 *     - the FULL tier order config > dotever > detected > default is honored, not just the top pair;
 *     - the `default` tier LOSES to any present convention;
 *     - a candidate with NO `source` tag defaults to the 'detected' tier;
 *     - precedence is PER-ROLE — two different roles each keep their own winner (no cross-role
 *       contamination);
 *     - the `source-chosen` event reports the winning `source` tier and lists EVERY considered path.
 *
 *   DE-DUP (cross-source only, dedicated-file-first, logged — FR-009):
 *     - the normalize key is interim-granularity: trimmed + whitespace-collapsed + list-marker- and
 *       case-INSENSITIVE, so a constraint that differs ONLY by bullet marker / case / spacing is
 *       still recognized as the same and dropped from the AGENTS.md section;
 *     - de-dup is CROSS-SOURCE ONLY: a constraint shared by TWO dedicated files is NOT dropped
 *       (file-to-file is not the dedicated-vs-section case FR-009 governs);
 *     - an AGENTS.md section whose body is FULLY consumed by de-dup is removed from the result
 *       (no empty section leaks into assembly);
 *     - headings inside a section body are never treated as constraints (not de-dup keys).
 *
 *   SHAPE: the result `files`/`agentSections` arrays are FROZEN; the pass is deterministic and emits
 *   only the pure data-event shape on the injected callback (no new kernel seam — CON-001).
 *
 * PURE / offline / deterministic: in-memory `loadBody` closures only — no model, no network, no fs.
 */

import { describe, it, expect } from "vitest";

import { applyInstructionPrecedence } from "../../src/instructions/index.js";
import type {
  AgentsSection,
  PrecedenceCandidate,
  InstructionPrecedenceEvent,
  SourceChosenEvent,
  DedupEvent,
} from "../../src/instructions/index.js";
import { loadBodyFromText } from "./project-layout-fake.js";

function collect() {
  const events: InstructionPrecedenceEvent[] = [];
  return { log: (e: InstructionPrecedenceEvent) => events.push(e), events };
}

/** A rules candidate at `path` from the given precedence `source` tier. */
function rulesAt(
  path: string,
  source: PrecedenceCandidate["source"],
  body = "- a rule\n",
): PrecedenceCandidate {
  return {
    role: "rules",
    path,
    alias: "RULES.md",
    scope: "root",
    loadBody: loadBodyFromText(body),
    source,
  };
}

describe("T019 · precedence honors the full tier order config > dotever > detected > default", () => {
  it("dotever beats detected beats default (the non-top pairs, FR-006)", async () => {
    const { log, events } = collect();
    const out = await applyInstructionPrecedence({
      files: [
        rulesAt("RULES.md", "default"),
        rulesAt(".ever/rules.md", "dotever"),
        rulesAt("detected/RULES.md", "detected"),
      ],
      agentSections: [],
      log,
    });
    const rules = out.files.filter((f) => f.role === "rules");
    expect(rules).toHaveLength(1);
    expect(rules[0]?.path).toBe(".ever/rules.md"); // dotever (2) > detected (1) > default (0)

    const chosen = events.find(
      (e): e is SourceChosenEvent => e.kind === "source-chosen" && e.role === "rules",
    );
    expect(chosen?.source).toBe("dotever");
    expect(chosen?.considered).toEqual(
      expect.arrayContaining(["RULES.md", ".ever/rules.md", "detected/RULES.md"]),
    );
    expect(chosen?.considered).toHaveLength(3);
  });

  it("the `default` tier loses to any present convention (detected wins over default)", async () => {
    const out = await applyInstructionPrecedence({
      files: [rulesAt("greenfield/RULES.md", "default"), rulesAt("RULES.md", "detected")],
      agentSections: [],
    });
    expect(out.files.filter((f) => f.role === "rules")[0]?.path).toBe("RULES.md");
  });

  it("an untagged candidate is ranked as the 'detected' tier (and reported as such)", async () => {
    const { log, events } = collect();
    const untagged: PrecedenceCandidate = {
      role: "rules",
      path: "RULES.md",
      alias: "RULES.md",
      scope: "root",
      loadBody: loadBodyFromText("- a rule\n"),
      // no `source` field
    };
    const out = await applyInstructionPrecedence({
      files: [untagged, rulesAt(".ever/rules.md", "dotever")],
      agentSections: [],
      log,
    });
    // dotever still beats the untagged (detected) candidate
    expect(out.files.filter((f) => f.role === "rules")[0]?.path).toBe(".ever/rules.md");
    // and when the untagged one is alone, it is reported at the 'detected' tier
    const solo = await applyInstructionPrecedence({ files: [untagged], agentSections: [], log });
    expect(solo.files[0]?.path).toBe("RULES.md");
    const ev = events.find(
      (e): e is SourceChosenEvent =>
        e.kind === "source-chosen" && e.chosen === "RULES.md",
    );
    expect(ev?.source).toBe("detected");
  });

  it("precedence is PER-ROLE: distinct roles each keep their own winner", async () => {
    const identity: PrecedenceCandidate = {
      role: "identity",
      path: "SOUL.md",
      alias: "SOUL.md",
      scope: "root",
      loadBody: loadBodyFromText("# Identity\n"),
      source: "detected",
    };
    const out = await applyInstructionPrecedence({
      files: [identity, rulesAt(".ever/rules.md", "dotever"), rulesAt("RULES.md", "detected")],
      agentSections: [],
    });
    expect(out.files.filter((f) => f.role === "identity")).toHaveLength(1);
    expect(out.files.filter((f) => f.role === "rules")).toHaveLength(1);
    expect(out.files.filter((f) => f.role === "rules")[0]?.path).toBe(".ever/rules.md");
    expect(out.files.find((f) => f.role === "identity")?.path).toBe("SOUL.md");
  });
});

describe("T019 · cross-source de-dup uses the interim-granularity normalized key (FR-009)", () => {
  it("a constraint differing only by bullet marker / case / spacing is still de-duped from AGENTS.md", async () => {
    const dedicated = rulesAt(
      "RULES.md",
      "detected",
      "# Rules\n- Always Cite a Source for every claim.\n",
    );
    // same constraint, but a `*` marker, lower-case, and extra interior spacing
    const section: AgentsSection = {
      heading: "Rules",
      body: "* always cite a   source for every claim.",
      route: "agent",
      routedBy: "recognized-heading",
      as: "rules",
    };
    const { log, events } = collect();
    const out = await applyInstructionPrecedence({
      files: [dedicated],
      agentSections: [section],
      log,
    });
    // the section was fully consumed -> removed entirely (no empty section leaks)
    expect(out.agentSections).toHaveLength(0);
    const merge = events.find((e): e is DedupEvent => e.kind === "deduped");
    expect(merge).toBeDefined();
    expect(merge?.keptFrom).toBe("RULES.md");
    expect(merge?.droppedFrom).toBe("Rules");
  });

  it("does NOT de-dup the same constraint shared by TWO dedicated files (cross-source only)", async () => {
    const a = rulesAt("RULES.md", "detected", "- shared rule\n");
    const b: PrecedenceCandidate = {
      role: "duties",
      path: "DUTIES.md",
      alias: "DUTIES.md",
      scope: "root",
      loadBody: loadBodyFromText("- shared rule\n"),
      source: "detected",
    };
    const { log, events } = collect();
    const out = await applyInstructionPrecedence({ files: [a, b], agentSections: [], log });
    // both dedicated files survive precedence (different roles) and neither body is edited
    expect(out.files).toHaveLength(2);
    const bodies = await Promise.all(out.files.map((f) => f.loadBody()));
    expect(bodies.filter((t) => /shared rule/.test(t))).toHaveLength(2);
    // file-to-file is NOT the FR-009 dedicated-vs-section case -> no dedup event
    expect(events.some((e) => e.kind === "deduped")).toBe(false);
  });

  it("a heading line inside a section body is never a de-dup key (only constraints are)", async () => {
    // the dedicated file's body contains a heading whose text matches the section heading line;
    // headings must not be treated as constraints, so the section heading line is preserved.
    const dedicated = rulesAt("RULES.md", "detected", "## Conduct\n- be kind\n");
    const section: AgentsSection = {
      heading: "Rules",
      body: "## Conduct\n- escalate disputes",
      route: "agent",
      routedBy: "recognized-heading",
      as: "rules",
    };
    const out = await applyInstructionPrecedence({
      files: [dedicated],
      agentSections: [section],
    });
    expect(out.agentSections).toHaveLength(1);
    expect(out.agentSections[0]?.body).toContain("## Conduct");
    expect(out.agentSections[0]?.body).toContain("escalate disputes");
  });
});

describe("T019 · result shape is frozen + deterministic", () => {
  it("the result arrays are frozen and the pass is byte-stable across repeated runs", async () => {
    const inputs = {
      files: [rulesAt(".ever/rules.md", "dotever"), rulesAt("RULES.md", "detected")],
      agentSections: [
        {
          heading: "Rules",
          body: "- be helpful",
          route: "agent",
          routedBy: "recognized-heading",
          as: "rules",
        } satisfies AgentsSection,
      ],
    };
    const a = await applyInstructionPrecedence(inputs);
    const b = await applyInstructionPrecedence(inputs);
    expect(Object.isFrozen(a.files)).toBe(true);
    expect(Object.isFrozen(a.agentSections)).toBe(true);
    expect(a.files.map((f) => f.path)).toEqual(b.files.map((f) => f.path));
    expect(a.agentSections.map((s) => s.body)).toEqual(b.agentSections.map((s) => s.body));
  });

  it("omitting the `log` callback is safe (logging is optional, CON-001)", async () => {
    const out = await applyInstructionPrecedence({
      files: [rulesAt("RULES.md", "detected")],
      agentSections: [],
    });
    expect(out.files).toHaveLength(1);
  });
});
