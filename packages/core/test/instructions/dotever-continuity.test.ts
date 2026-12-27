/**
 * U8 — Integration & continuity (T022/T023/T024/T025/T026) for the always-on native instruction
 * layer (041-agent-instructions; FR-005/FR-012/FR-014; CON-001; NFR-006; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/dotever-continuity.test.ts
 *
 * 041 is an ADDITIVE layer that consumes the already-landed 036 `ProjectLayoutRef` and feeds the
 * existing `Prompt`/`AgentProvider` path — it adds NO token, NO kernel seam, and MUST NOT change the
 * on-ramp `.ever/` skeleton planner (`onramp/dotever.ts`) or the `AgentProvider` signatures. This
 * suite pins the integration invariants those continuity tasks rely on:
 *
 *   T025 — `onramp/dotever.ts` behavior is UNCHANGED (the `.ever/instructions.md` sink still planned,
 *          byte-identically), AND that planned sink path is recognized as the CANONICAL writable sink
 *          among the aliases (`roleForAlias('.ever/instructions.md') === 'instructions'`,
 *          `CANONICAL_SINK_ROLE === 'instructions'`, `TEACHING_TARGET.writesTo` agrees). The 041 layer
 *          observes the sink the on-ramp authors; it does not author it (additive).
 *   T022 — `recognizeInstructions` consumes the REAL 036 `ProjectLayout` view (typed dependency) and
 *          applies the instruction-role mapping to `layout.locate('instructions')` — no file moved.
 *   T026 — `applyInstructionPrecedence` logging rides the EXISTING ObservabilityPoint via a pure
 *          data-event callback (CON-001): logging is OPTIONAL (no callback ⇒ no throw) and, when wired,
 *          only the pure event shapes are emitted (no new kernel seam, no telemetry channel here).
 *
 * PURE / offline / deterministic: scripted 036 ProjectLayout fake + in-memory bodies + the pure
 * on-ramp planner — no model, no network, no secrets, no real fs of authored files.
 */

import { describe, it, expect } from "vitest";

import { planDotEverSkeleton, planDotEverSkeletonInPlace } from "../../src/onramp/index.js";
import type { ScaffoldOnboardingInputs } from "../../src/onramp/index.js";
import {
  recognizeInstructions,
  applyInstructionPrecedence,
  roleForAlias,
  CANONICAL_SINK_ROLE,
  TEACHING_TARGET,
} from "../../src/instructions/index.js";
import type {
  InstructionPrecedenceEvent,
  PrecedenceCandidate,
} from "../../src/instructions/index.js";
import { fakeProjectLayout, fakeBinding, loadBodyFromText } from "./project-layout-fake.js";

const SCAFFOLD_INPUTS: ScaffoldOnboardingInputs = {
  name: "demo-site",
  seed: { kind: "blank" },
  gitHost: "generic",
  modelServing: "hosted",
};

const SINK_PATH = ".ever/instructions.md";

describe("T025 · onramp/dotever.ts behavior is UNCHANGED (additive — NFR-006)", () => {
  it("still plans the same five .ever/ skeleton files in the same order", () => {
    const planned = planDotEverSkeleton(SCAFFOLD_INPUTS);
    expect(planned.map((f) => f.path)).toEqual([
      ".ever/instructions.md",
      ".ever/state.json",
      ".ever/kit/README.md",
      ".ever/journal/README.md",
      ".ever/evals/README.md",
    ]);
  });

  it("still plans the .ever/instructions.md sink (the canonical writable target)", () => {
    const planned = planDotEverSkeleton(SCAFFOLD_INPUTS);
    const sink = planned.find((f) => f.path === SINK_PATH);
    expect(sink).toBeDefined();
    expect(sink!.contents).toContain("agent instructions");
  });

  it("the in-place planner still appends ONLY the in-place note to the sink (no other drift)", () => {
    const scaffolded = planDotEverSkeleton({ ...SCAFFOLD_INPUTS, name: "in-place-site" });
    const inPlace = planDotEverSkeletonInPlace("in-place-site");
    // every non-sink file is byte-identical between the two planners
    for (const file of inPlace) {
      if (file.path === SINK_PATH) continue;
      const counterpart = scaffolded.find((f) => f.path === file.path);
      expect(counterpart?.contents).toBe(file.contents);
    }
    // the sink differs only by the appended in-place note
    const baseSink = scaffolded.find((f) => f.path === SINK_PATH)!;
    const inPlaceSink = inPlace.find((f) => f.path === SINK_PATH)!;
    expect(inPlaceSink.contents.startsWith(baseSink.contents)).toBe(true);
    expect(inPlaceSink.contents.length).toBeGreaterThan(baseSink.contents.length);
  });
});

describe("T025 · the planned .ever/instructions.md is the canonical writable sink among aliases", () => {
  it("roleForAlias resolves the planned sink path to the 'instructions' role", () => {
    const planned = planDotEverSkeleton(SCAFFOLD_INPUTS);
    expect(planned.some((f) => f.path === SINK_PATH)).toBe(true);
    expect(roleForAlias(SINK_PATH)).toBe(CANONICAL_SINK_ROLE);
    expect(CANONICAL_SINK_ROLE).toBe("instructions");
  });

  it("TEACHING_TARGET.writesTo agrees with the planned sink path (one canonical writable target)", () => {
    expect(TEACHING_TARGET.writesTo).toBe(SINK_PATH);
    expect(TEACHING_TARGET.conflictWinner).toBe("sink");
    expect(TEACHING_TARGET.authoredFilesAreReadOnly).toBe(true);
  });

  it("recognizes the on-ramp-planned sink as role 'instructions' when located by the layout", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", [SINK_PATH])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
    });
    expect(files.map((f) => f.role)).toEqual(["instructions"]);
    expect(files[0]?.path).toBe(SINK_PATH);
  });
});

describe("T022 · recognizeInstructions consumes the REAL 036 ProjectLayout view (typed dependency)", () => {
  it("applies the role mapping to layout.locate('instructions') output, moving no file", async () => {
    const located: string[] = [];
    const baseLayout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["SOUL.md", "RULES.md", SINK_PATH])],
    });
    // wrap the real ProjectLayout view to record that recognition drives it through `locate`
    const layout = Object.freeze({
      ...baseLayout,
      locate(concept: Parameters<typeof baseLayout.locate>[0]) {
        located.push(concept);
        return baseLayout.locate(concept);
      },
    });
    const reads: string[] = [];
    const files = await recognizeInstructions(layout, {
      readBody: (p) => async () => {
        reads.push(p);
        return `# ${p}\n`;
      },
    });
    // recognition asked the layout for the 'instructions' concept
    expect(located).toContain("instructions");
    // each located alias was mapped to its role; no file was moved (read nothing during recognition)
    expect(files.map((f) => f.role).sort()).toEqual(["identity", "instructions", "rules"]);
    expect(reads).toEqual([]);
  });
});

describe("T026 · precedence logging rides the existing ObservabilityPoint (CON-001)", () => {
  function rulesAt(path: string, source: PrecedenceCandidate["source"]): PrecedenceCandidate {
    return {
      role: "rules",
      path,
      alias: "RULES.md",
      scope: "root",
      source,
      loadBody: loadBodyFromText("- a shared rule\n"),
    };
  }

  it("emits only the pure data-event shapes through the injected callback", async () => {
    const events: InstructionPrecedenceEvent[] = [];
    await applyInstructionPrecedence({
      files: [rulesAt(".ever/rules.md", "dotever"), rulesAt("RULES.md", "detected")],
      agentSections: [
        { heading: "Rules", body: "- a shared rule\n", route: "agent", routedBy: "recognized-heading", as: "rules" },
      ],
      log: (e) => events.push(e),
    });
    // the callback received a chosen-source decision AND a de-dup decision — pure data, no kernel seam
    expect(events.some((e) => e.kind === "source-chosen")).toBe(true);
    expect(events.some((e) => e.kind === "deduped")).toBe(true);
    // every event is a plain serializable object (the kernel forwards it to obs.emit)
    for (const e of events) {
      expect(typeof e.kind).toBe("string");
      expect(() => JSON.stringify(e)).not.toThrow();
    }
  });

  it("logging is OPTIONAL — omitting the callback does not throw (no new kernel seam required)", async () => {
    const result = await applyInstructionPrecedence({
      files: [rulesAt("RULES.md", "detected")],
      agentSections: [],
    });
    expect(result.files.map((f) => f.role)).toEqual(["rules"]);
  });
});
