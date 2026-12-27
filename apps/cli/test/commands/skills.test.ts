/**
 * T008 (042-cli-agent-verbs, Phase B) — `0 skills list` / `0 skills info <id>` are READ-ONLY over the
 * EXISTING skills registry/catalog across the resolved layout (FR-005..FR-007; Principle 5).
 *
 *   - `list` DEDUPES a skill that resolves from more than one recognized location, keeping HONEST
 *     provenance (source: layout|point|catalog + origin path) — never inventing or dropping a row.
 *   - `info <id>` shows one skill's manifest + provenance + allowed tools.
 *   - an unknown id ⇒ typed `unknown-skill`, never a fabricated detail.
 *   - both write NOTHING.
 *
 * Creds-free / offline-deterministic against the scripted fake skills registry (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { listSkills, skillInfo } from "../../src/ops/agent-verbs.js";
import { makeFakeSkillsRegistry } from "../fakes.js";

describe("0 skills list — read-only, deduped with honest provenance (T008, FR-005)", () => {
  it("lists every resolved skill, DEDUPED by id across recognized locations", async () => {
    const registry = makeFakeSkillsRegistry();
    const result = await listSkills(undefined, { registry });
    expect(result.exitCode).toBe(0);
    const ids = result.json!.map((s) => s.id);
    // `triage` resolves from BOTH the layout and a plugin point — it appears ONCE after dedup.
    expect(ids.filter((id) => id === "triage")).toHaveLength(1);
    expect(ids).toContain("summarize");
  });

  it("keeps HONEST provenance on a deduped row (source + origin reported, not invented)", async () => {
    const registry = makeFakeSkillsRegistry();
    const result = await listSkills(undefined, { registry });
    const triage = result.json!.find((s) => s.id === "triage")!;
    expect(["layout", "point", "catalog"]).toContain(triage.source);
    expect(typeof triage.origin).toBe("string");
    expect(triage.origin).toBeTruthy();
  });

  it("is read-only — listing returns the registry rows without mutating the registry", async () => {
    const registry = makeFakeSkillsRegistry();
    const before = registry.all().length;
    await listSkills(undefined, { registry });
    expect(registry.all().length).toBe(before);
  });
});

describe("0 skills info <id> — one resolved manifest + provenance (T008, FR-006/FR-007)", () => {
  it("shows the manifest + provenance + allowed tools for a known id", async () => {
    const registry = makeFakeSkillsRegistry();
    const result = await skillInfo("triage", undefined, { registry });
    expect(result.exitCode).toBe(0);
    const detail = result.json!;
    expect(detail.manifest.name).toBe("triage");
    expect(detail.manifest.description).toBeTruthy();
    expect(detail.summary.source).toBeTruthy();
    expect(detail.allowedTools).toEqual(["read", "search"]);
  });

  it("an unknown id fails typed `unknown-skill` (never a fabricated detail)", async () => {
    const registry = makeFakeSkillsRegistry();
    const result = await skillInfo("does-not-exist", undefined, { registry });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("unknown-skill");
  });
});
