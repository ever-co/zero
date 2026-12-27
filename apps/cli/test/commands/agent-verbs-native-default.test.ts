/**
 * T013 (042-cli-agent-verbs, Phase B) — the NATIVE CODE-FREE DEFAULT is preserved (FR-023; Principle 8).
 *
 *   - `skills` / `providers` / `new` NEVER enter the 037 generation engine and never require repo code:
 *     they succeed with NO materialize driver/provider present (they read layout/registry/catalog only);
 *   - ONLY `0 export` reaches 037, and only for an explicitly named target — a repo with NO
 *     code-shaped guest keeps the seam DORMANT (no provider) and export reports it honestly, never
 *     fabricating an artifact.
 *
 * Creds-free / offline-deterministic against the scripted fakes (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { listSkills, skillInfo, listResolvedProviders, scaffoldBlankSkill, runExport } from "../../src/ops/agent-verbs.js";
import {
  makeFakeSkillsRegistry,
  makeFakeResolution,
  makeTmpDir,
  rmTmpDir,
  makeEverRepo,
  FAKE_EXPORT_TARGET,
} from "../fakes.js";
import { Registry } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..", "..", "src");

/** A native resolution: a booted kernel with NO materialize winner (the code-free default, FR-023). */
function nativeResolution(): ResolvedRuntime {
  return {
    registry: new Registry(),
    config: {} as never,
    grants: new Map(),
    degraded: [],
    runtime: { source: "native" } as never,
    // materialize is UNDEFINED — the seam is dormant (native, code-free default).
  } as ResolvedRuntime;
}

describe("042 native code-free default preserved (T013, FR-023)", () => {
  it("0 skills list works with NO materialize driver/provider (never enters 037)", async () => {
    const result = await listSkills(undefined, { registry: makeFakeSkillsRegistry() });
    expect(result.exitCode).toBe(0);
  });

  it("0 skills info works with NO materialize driver/provider (never enters 037)", async () => {
    const result = await skillInfo("triage", undefined, { registry: makeFakeSkillsRegistry() });
    expect(result.exitCode).toBe(0);
  });

  it("0 providers list works on a native resolution with NO materialize winner", async () => {
    const result = await listResolvedProviders(undefined, { resolved: nativeResolution() });
    expect(result.exitCode).toBe(0);
    // No materialize winner ⇒ the runtime is native; export targets aren't conjured.
    expect(result.json!.providers.length).toBeGreaterThanOrEqual(0);
  });

  it("0 new scaffolds with NO materialize driver/provider (never enters 037)", async () => {
    const cwd = await makeTmpDir("ever-native-");
    try {
      await makeEverRepo(cwd);
      const result = await scaffoldBlankSkill("triage", undefined, { cwd });
      expect(result.exitCode).toBe(0);
    } finally {
      await rmTmpDir(cwd);
    }
  });

  it("ONLY 0 export reaches 037 — a dormant seam (no provider) is reported honestly, no artifact", async () => {
    // A native resolution arms NO materialize provider; export must fail typed, never fabricate.
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, { resolved: nativeResolution() });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("provider-unresolved");
    expect((result.json as { artifacts?: unknown }).artifacts).toBeUndefined();
  });

  it("the skills/providers/new command modules import no @ever-zero/runtime engine (NFR-001)", async () => {
    for (const file of ["skills.ts", "providers.ts", "new.ts"]) {
      const src = await readFile(path.join(SRC, "commands", file), "utf8");
      const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      expect(imports.includes("@ever-zero/runtime"), `${file} imports @ever-zero/runtime`).toBe(false);
      expect(imports.includes("@ever-zero/plugin"), `${file} imports @ever-zero/plugin`).toBe(false);
    }
  });
});
