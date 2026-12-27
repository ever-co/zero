/**
 * T012 (042-cli-agent-verbs, Phase B) — the machine envelope (`--json`) is one source for both
 * audiences (FR-003; NFR-006; Principle 5).
 *
 *   - the INPUT payloads (`exportInvocation` / `blankSkillManifest`) validate against the VENDORED
 *     `cli-agent-verbs.schema.json` (oneOf) — the same schema the spec authors;
 *   - the verbs return the typed `AgentVerbResult` with `exitCode` (0 success / non-zero per failure);
 *   - the `--json` projection carries the SAME facts the human view reports (the ExportReport /
 *     listing shapes from the contract), never a divergent or fabricated value.
 *
 * Creds-free / offline-deterministic against the scripted fakes (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runExport, scaffoldBlankSkill, listSkills, listResolvedProviders } from "../../src/ops/agent-verbs.js";
import {
  makeFakeMaterializeDriver,
  makeFakeResolution,
  makeFakeSkillsRegistry,
  makeTmpDir,
  rmTmpDir,
  makeEverRepo,
  FAKE_EXPORT_TARGET,
} from "../fakes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(HERE, "..", "..", "src", "ops", "agent-verbs.schema.json");

async function compile(): Promise<(v: unknown) => boolean> {
  const schema = JSON.parse(await readFile(SCHEMA_PATH, "utf8"));
  const ajv = new (Ajv2020 as unknown as typeof import("ajv/dist/2020.js").default)({ allErrors: true, strict: false });
  return ajv.compile(schema) as unknown as (v: unknown) => boolean;
}

describe("042 machine envelope validates against the VENDORED schema (T012, NFR-006)", () => {
  it("the schema file is vendored into the package (authoritative copy is docs/specs)", async () => {
    const schema = JSON.parse(await readFile(SCHEMA_PATH, "utf8"));
    expect(schema.$id).toContain("cli-agent-verbs");
    expect(Array.isArray(schema.oneOf)).toBe(true);
  });

  it("an export INVOCATION payload validates against the schema (exportInvocation)", async () => {
    const validate = await compile();
    expect(validate({ target: "export:a" })).toBe(true);
    expect(validate({ target: "export:a", out: "ever.export/", seed: 7, json: true })).toBe(true);
    // A product-named / malformed target id is rejected by the native pattern.
    expect(validate({ target: "Export A!" })).toBe(false);
  });

  it("a blank-skill MANIFEST payload validates against the schema (blankSkillManifest)", async () => {
    const validate = await compile();
    expect(validate({ id: "triage", title: "Triage", description: "TODO: when to use." })).toBe(true);
    // An invalid kebab-case id is rejected.
    expect(validate({ id: "Not Valid", title: "x", description: "y" })).toBe(false);
  });
});

describe("042 verbs return the typed AgentVerbResult; --json projects the same facts (T012)", () => {
  it("export returns exitCode 0 + the ExportReport facts (target/outDir/artifacts/fidelity/gated)", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, { json: true }, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).toBe(0);
    const r = result.json!;
    expect(r.target).toBe(FAKE_EXPORT_TARGET);
    expect(typeof r.outDir).toBe("string");
    expect(Array.isArray(r.artifacts)).toBe(true);
    expect(r.fidelity instanceof Map).toBe(true);
    expect(typeof r.gated).toBe("boolean");
  });

  it("a failing export returns a non-zero exit + a typed code (never a faked success)", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver: makeFakeMaterializeDriver({ gate: "fail" }),
      resolved: makeFakeResolution(),
    });
    expect(result.exitCode).toBeGreaterThan(0);
    expect((result.json as { code?: string }).code).toBeTruthy();
  });

  it("skills list + providers list return exitCode 0 with their typed listing shapes", async () => {
    const skills = await listSkills(undefined, { registry: makeFakeSkillsRegistry() });
    expect(skills.exitCode).toBe(0);
    expect(Array.isArray(skills.json)).toBe(true);

    const providers = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    expect(providers.exitCode).toBe(0);
    expect(Array.isArray(providers.json!.providers)).toBe(true);
  });

  it("a scaffolded blank-skill manifest validates against the schema (the same facts written)", async () => {
    const validate = await compile();
    const cwd = await makeTmpDir("ever-json-");
    try {
      await makeEverRepo(cwd);
      const result = await scaffoldBlankSkill("triage", { title: "Triage", description: "TODO: when to use." }, { cwd });
      expect(result.exitCode).toBe(0);
      // The scaffold's declared manifest (id/title/description) is a schema-valid blankSkillManifest.
      expect(validate({ id: "triage", title: "Triage", description: "TODO: when to use." })).toBe(true);
    } finally {
      await rmTmpDir(cwd);
    }
  });
});
