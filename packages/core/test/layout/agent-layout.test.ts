/**
 * T009 — the recognizer locates concepts in a filesystem `agent/` layout (plugin-gated)
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/agent-layout.test.ts
 *
 * Against the `agent-layout/` fixture (a self-contained `agent/` subtree, NO `.ever/`), each concept
 * (instructions/tools/skills/sub-agents/hooks/channels) is located at its convention WITHIN the
 * agent root, `LayoutBinding.convention` records the `filesystem` source, and NOTHING is moved
 * (FR-001, FR-004, acceptance #2).
 *
 * The `filesystem` (`agent/`) convention is recognized ONLY when a runtime plugin is enabled
 * (OSS-only default; `DetectOptions.runtimePluginEnabled`). With it disabled the `agent/` subtree is
 * NOT a recognized layout convention.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("agent-layout");

describe("T009 · filesystem agent layout is recognized when the runtime plugin is enabled", () => {
  it("detects the filesystem convention (agent/ subtree) when gated on", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { detected } = await resolver.detect(ROOT, { runtimePluginEnabled: true });
    expect(detected).toContain("filesystem");
    expect(detected).not.toContain("ever");
  });

  it("locates instructions/tools/skills/sub-agents/hooks/channels under agent/", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT, { runtimePluginEnabled: true });
    expect(chosen.resolve("instructions")?.paths).toEqual(["agent/instructions.md"]);
    expect(chosen.resolve("tools")?.paths).toEqual(["agent/tools/"]);
    expect(chosen.resolve("skills")?.paths).toEqual(["agent/skills/"]);
    expect(chosen.resolve("agents")?.paths).toEqual(["agent/subagents/"]);
    expect(chosen.resolve("hooks")?.paths).toEqual(["agent/hooks/"]);
    expect(chosen.resolve("channels")?.paths).toEqual(["agent/channels/"]);
  });

  it("records the filesystem convention as the binding source convention", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT, { runtimePluginEnabled: true });
    expect(chosen.resolve("instructions")?.convention).toBe("filesystem");
    expect(chosen.resolve("skills")?.convention).toBe("filesystem");
  });
});

describe("T009 · OSS-only default — the agent/ subtree is NOT recognized without the plugin", () => {
  it("with runtimePluginEnabled omitted/false, the filesystem convention is not detected", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { detected } = await resolver.detect(ROOT, { runtimePluginEnabled: false });
    expect(detected).not.toContain("filesystem");
  });

  it("falls back to the .ever/ default for instructions when the agent/ subtree is gated off", async () => {
    const resolver = createLayoutResolver(realFsReader(ROOT));
    const { chosen } = await resolver.detect(ROOT, { runtimePluginEnabled: false });
    // Nothing recognized -> greenfield .ever/ default (never the gated agent/ path).
    expect(chosen.resolve("instructions")?.convention).toBe("ever");
    expect(chosen.resolve("instructions")?.source).toBe("default");
  });
});
