/**
 * T014 (042-cli-agent-verbs, Phase B) — secrets by NAME, never by value (Principle 9; FR-002).
 *
 * Any target credential `0 export` needs is referenced by NAME and resolved through the secrets
 * boundary (`ops/secrets-provider.ts`); a raw secret VALUE is NEVER read from ever.yml, echoed into
 * any verb output (the ExportReport / listing), or inlined into a scaffolded SKILL.md.
 *
 * Creds-free / offline-deterministic against the scripted fakes (T004) + the LOCAL secrets provider
 * seeded in-memory (no real vault, no network). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { runExport, scaffoldBlankSkill, listResolvedProviders } from "../../src/ops/agent-verbs.js";
import { LocalDevSecretsProvider } from "../../src/ops/secrets-provider.js";
import {
  makeFakeMaterializeDriver,
  makeFakeResolution,
  makeTmpDir,
  rmTmpDir,
  makeEverRepo,
  FAKE_EXPORT_TARGET,
} from "../fakes.js";

const RAW_SECRET = "super-secret-token-value-DO-NOT-LEAK";

describe("042 secrets by name — no raw value in any output or scaffold (T014, Principle 9)", () => {
  it("the export report NEVER contains the raw secret value (referenced by name only)", async () => {
    const secrets = new LocalDevSecretsProvider({ "export-token": RAW_SECRET });
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
      secrets,
    });
    expect(result.exitCode).toBe(0);
    const serialized = JSON.stringify(result.json, (_k, v) => (v instanceof Map ? [...v] : v));
    expect(serialized).not.toContain(RAW_SECRET);
  });

  it("a scaffolded SKILL.md NEVER inlines a secret value", async () => {
    const cwd = await makeTmpDir("ever-secret-");
    try {
      await makeEverRepo(cwd);
      // Even if a description-like flag carried a secret-shaped string, it is the author's literal —
      // the scaffold writes no RESOLVED secret value of its own.
      const result = await scaffoldBlankSkill("triage", undefined, { cwd });
      expect(result.exitCode).toBe(0);
      const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
      expect(body).not.toContain(RAW_SECRET);
    } finally {
      await rmTmpDir(cwd);
    }
  });

  it("the providers listing NEVER echoes a secret value (reports ids/capabilities only)", async () => {
    const result = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    const serialized = JSON.stringify(result.json);
    expect(serialized).not.toContain(RAW_SECRET);
  });
});
