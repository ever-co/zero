/**
 * @ever-zero/plugin-opengap — U1 fixtures presence + shape (045, T006).
 *
 * Offline-deterministic. Asserts the offline fixtures the later recognition units drive against exist
 * with the right fingerprint topology:
 *   - minimal / full / compliance-high / tools-only / dual-with-dotever / unsupported-field all carry
 *     the OpenGap fingerprint pair (agent.yaml + SOUL.md);
 *   - partial-signal carries ONLY agent.yaml (no SOUL.md) — the incomplete-signal case;
 *   - compliance-high includes a `medium`-variant risk_tier sidecar (normalization fixture);
 *   - dual-with-dotever carries a sibling .ever/ tree.
 * No parsing of behavior — just topology, since recognition is not implemented this unit.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string, ...rest: string[]) => join(fixturesDir, name, ...rest);

const WITH_PAIR = [
  "minimal",
  "full",
  "compliance-high",
  "tools-only",
  "dual-with-dotever",
  "unsupported-field",
];

describe("U1 — fixtures carry the expected OpenGap fingerprint topology (T006)", () => {
  it("the complete fixtures all carry the agent.yaml + SOUL.md pair", () => {
    for (const name of WITH_PAIR) {
      expect(existsSync(fx(name, "agent.yaml")), `${name}/agent.yaml`).toBe(true);
      expect(existsSync(fx(name, "SOUL.md")), `${name}/SOUL.md`).toBe(true);
    }
  });

  it("partial-signal is incomplete: agent.yaml present, SOUL.md ABSENT", () => {
    expect(existsSync(fx("partial-signal", "agent.yaml"))).toBe(true);
    expect(existsSync(fx("partial-signal", "SOUL.md"))).toBe(false);
  });

  it("compliance-high declares high risk + a non-built-in framework, with a medium-variant sidecar", () => {
    const primary = readFileSync(fx("compliance-high", "agent.yaml"), "utf8");
    expect(primary).toContain("risk_tier: high");
    expect(primary).toContain("finra"); // non-built-in framework -> reported partial later
    const variant = readFileSync(fx("compliance-high", "compliance", "agent.medium.yaml"), "utf8");
    expect(variant).toContain("risk_tier: medium"); // normalizes to `standard`
  });

  it("full exercises the recognized concept set (skills/memory/knowledge/tools/agents/hooks/workflows)", () => {
    expect(existsSync(fx("full", "skills", "triage", "SKILL.md"))).toBe(true);
    expect(existsSync(fx("full", "memory", "MEMORY.md"))).toBe(true);
    expect(existsSync(fx("full", "knowledge", "index.yaml"))).toBe(true);
    expect(existsSync(fx("full", "tools", "search.yaml"))).toBe(true);
    expect(existsSync(fx("full", "agents", "researcher", "agent.yaml"))).toBe(true);
    expect(existsSync(fx("full", "hooks", "pre_tool_use.yaml"))).toBe(true);
    expect(existsSync(fx("full", "workflows", "daily.yaml"))).toBe(true);
  });

  it("tools-only carries a bring-your-own-code sidecar alongside the tool YAML", () => {
    expect(existsSync(fx("tools-only", "tools", "fetch.yaml"))).toBe(true);
    expect(existsSync(fx("tools-only", "tools", "fetch.py"))).toBe(true);
  });

  it("dual-with-dotever carries a sibling native .ever/ tree (dual recognition)", () => {
    expect(existsSync(fx("dual-with-dotever", ".ever", "instructions.md"))).toBe(true);
    expect(existsSync(fx("dual-with-dotever", "memory", "MEMORY.md"))).toBe(true);
  });

  it("unsupported-field carries an out-of-scope top-level field reported honestly later", () => {
    const src = readFileSync(fx("unsupported-field", "agent.yaml"), "utf8");
    expect(src).toContain("channels:");
  });
});
