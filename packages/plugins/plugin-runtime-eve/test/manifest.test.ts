/**
 * @ever-zero/plugin-runtime-eve · test/manifest.test.ts — T008 manifest half (RED-first) for T020.
 *
 * Asserts the Eve `agent/` required-artifacts manifest (FR-004, acceptance #3):
 *   - `EVE_REQUIRED_ARTIFACTS(ctx)` / `declareEveManifest(ctx)` declare the Eve `agent/` tree
 *     mapped to the 037 `ArtifactKind` + `GeneratorHint`:
 *       agent/agent.ts           agent-entry         deterministic
 *       agent/instructions.md    instructions        deterministic
 *       agent/sandbox.ts         sandbox-module      deterministic
 *       agent/tools/<n>.ts       tool-module         ai
 *       agent/channels/<n>.ts    channel-module      deterministic   (root-only; opt-in)
 *       agent/connections/<n>.ts connection-module   deterministic
 *       agent/schedules/<n>.ts   schedule-module     deterministic   (root-only; opt-in)
 *       agent/skills/<n>/SKILL.md skill-copy         copy (verbatim)
 *   - the manifest is PURE over presence/shape (the 037 `TargetContext`): a tool present in the
 *     layout produces a `tools/<n>.ts` slot; an absent fact produces NO slot (fabricates nothing);
 *   - channels/schedules are root-only + capability-gated (declared only when present);
 *   - the target id is the GENERIC `runtime:eve` (no product name in 037);
 *   - each AI tool slot keeps `generatorHint: "ai"`; SKILL.md keeps `copy` (hard zero-translation).
 *
 * The pending/use-existing hand-off (037 register + typed pending) is owned by T021 — not here.
 * RED until T020 replaces the NotImplemented stubs.
 */

import { describe, expect, it } from "vitest";

import {
  EVE_REQUIRED_ARTIFACTS,
  declareEveManifest,
  EVE_TARGET_ID,
} from "../src/index.js";
import type { ArtifactDescriptor } from "@ever-zero/core";
import { createFakeTargetContext, createFakeLayout } from "./fixtures/materialize.js";

function byPath(
  artifacts: readonly ArtifactDescriptor[],
  path: string,
): ArtifactDescriptor | undefined {
  return artifacts.find((a) => a.path === path);
}

describe("manifest — declareEveManifest (FR-004; pure over presence/shape)", () => {
  it("uses the generic 037 target id (no product name in 037)", () => {
    const manifest = declareEveManifest(createFakeTargetContext());
    expect(manifest.target).toBe(EVE_TARGET_ID);
    expect(EVE_TARGET_ID).toBe("runtime:eve");
  });

  it("always declares the agent entry + instructions + sandbox (deterministic)", () => {
    const { artifacts } = declareEveManifest(createFakeTargetContext());

    const entry = byPath(artifacts, "agent/agent.ts");
    expect(entry?.kind).toBe("agent-entry");
    expect(entry?.generatorHint).toBe("deterministic");

    const instructions = byPath(artifacts, "agent/instructions.md");
    expect(instructions?.kind).toBe("instructions");
    expect(instructions?.generatorHint).toBe("deterministic");

    const sandbox = byPath(artifacts, "agent/sandbox.ts");
    expect(sandbox?.kind).toBe("sandbox-module");
    expect(sandbox?.generatorHint).toBe("deterministic");
  });

  it("maps a present tool fact to a tools/<n>.ts AI-codegen slot", () => {
    const { artifacts } = declareEveManifest(createFakeTargetContext());
    const tool = byPath(artifacts, "agent/tools/search.ts");
    expect(tool).toBeDefined();
    expect(tool?.kind).toBe("tool-module");
    expect(tool?.generatorHint).toBe("ai");
    expect(tool?.sourceFacts).toContainEqual({ source: "tool", key: "search" });
  });

  it("maps a present skill fact to a SKILL.md verbatim copy slot (hard zero-translation)", () => {
    const { artifacts } = declareEveManifest(createFakeTargetContext());
    const skill = byPath(artifacts, "agent/skills/triage/SKILL.md");
    expect(skill).toBeDefined();
    expect(skill?.kind).toBe("skill-copy");
    expect(skill?.generatorHint).toBe("copy");
    expect(skill?.sourceFacts).toContainEqual({ source: "skill", key: "triage" });
  });

  it("fabricates NO slot for an absent fact (pure over presence)", () => {
    // The default layout has no connections/channels/schedules → no such slots.
    const { artifacts } = declareEveManifest(createFakeTargetContext());
    expect(byPath(artifacts, "agent/tools/missing.ts")).toBeUndefined();
    expect(artifacts.some((a) => a.path.startsWith("agent/connections/"))).toBe(false);
    expect(artifacts.some((a) => a.path.startsWith("agent/channels/"))).toBe(false);
    expect(artifacts.some((a) => a.path.startsWith("agent/schedules/"))).toBe(false);
  });

  it("declares connections from present connection facts (deterministic config wiring)", () => {
    const ctx = createFakeTargetContext({
      layout: createFakeLayout({
        instructions: ["instructions"],
        connection: ["notion"],
      }),
    });
    const conn = byPath(declareEveManifest(ctx).artifacts, "agent/connections/notion.ts");
    expect(conn?.kind).toBe("connection-module");
    expect(conn?.generatorHint).toBe("deterministic");
    expect(conn?.sourceFacts).toContainEqual({ source: "connection", key: "notion" });
  });

  it("declares NO channel slot from the manifest (channels are config-driven; wired by T027)", () => {
    // `channel` is not a 037 FactSource; the enabled channel set is config-declared, not
    // layout-enumerable, so the manifest fabricates no channel slot even with the capability on.
    const ctx = createFakeTargetContext({
      layout: createFakeLayout({ instructions: ["instructions"] }),
      capabilities: new Set(["channels"]),
    });
    expect(
      declareEveManifest(ctx).artifacts.some((a) => a.path.startsWith("agent/channels/")),
    ).toBe(false);
  });

  it("declares schedules only when the schedules capability is present (root-only; opt-in)", () => {
    const ctx = createFakeTargetContext({
      layout: createFakeLayout({
        instructions: ["instructions"],
        schedule: ["nightly"],
      }),
      capabilities: new Set(["schedules"]),
    });
    const sched = byPath(declareEveManifest(ctx).artifacts, "agent/schedules/nightly.ts");
    expect(sched?.kind).toBe("schedule-module");
    expect(sched?.generatorHint).toBe("deterministic");
    expect(sched?.sourceFacts).toContainEqual({ source: "schedule", key: "nightly" });
  });

  it("EVE_REQUIRED_ARTIFACTS delegates to declareEveManifest (same shape)", () => {
    const ctx = createFakeTargetContext();
    expect(EVE_REQUIRED_ARTIFACTS(ctx)).toEqual(declareEveManifest(ctx));
  });

  it("marks the agent entry + instructions required, optional facets non-required", () => {
    const { artifacts } = declareEveManifest(createFakeTargetContext());
    expect(byPath(artifacts, "agent/agent.ts")?.required).toBe(true);
    expect(byPath(artifacts, "agent/instructions.md")?.required).toBe(true);
    expect(byPath(artifacts, "agent/tools/search.ts")?.required).toBe(false);
  });
});
