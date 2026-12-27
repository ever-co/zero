/**
 * T031 (042-cli-agent-verbs, Phase E — polish/guards) — NATIVE phrasing guard (NFR-007).
 *
 * 042 is a NATIVE spec (035-042): every verb name, help text, output label, AND the docs page MUST
 * describe these as native Ever Zero capabilities in GENERIC terms ("external target", "export adapter",
 * "runtime/provider", "skill") and MUST NOT name any external framework/product. External names live
 * ONLY inside the dedicated per-target plugin packages/docs (`@ever-zero/export-*`, `@ever-zero/plugin-runtime-*`)
 * — out of scope here.
 *
 * This guard scans the four command modules, the thin-ops module, the vendored contract, the typed
 * COMMAND_SURFACE entries, the oclif metadata (summary/description/examples/flag descriptions), the
 * runtime output of each verb against the scripted fakes, AND the new docs page — asserting NONE of
 * the known external product names appears (case-insensitive, word-boundary).
 *
 * Creds-free / offline-deterministic against the scripted fakes (T004). No model, no network.
 */

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import Export from "../../src/commands/export.js";
import Skills from "../../src/commands/skills.js";
import Providers from "../../src/commands/providers.js";
import New from "../../src/commands/new.js";
import { COMMAND_SURFACE } from "../../src/command-surface.js";
import { runExport, listSkills, listResolvedProviders } from "../../src/ops/agent-verbs.js";
import {
  makeFakeMaterializeDriver,
  makeFakeResolution,
  makeFakeSkillsRegistry,
  FAKE_EXPORT_TARGET,
} from "../fakes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", ".."); // apps/cli
const REPO_ROOT = path.resolve(ROOT, "..", ".."); // worktree root

/**
 * The external framework/product names native specs must never name (from the integration specs
 * 043-047). Word-boundary, case-insensitive — these are the ONLY place such names are forbidden.
 */
const FORBIDDEN = [
  "eve",
  "opengap",
  "gitagent",
  "flue",
  "vercel",
  "claude",
  "anthropic",
  "langchain",
  "crewai",
  "autogen",
];

function findForbidden(text: string): string[] {
  const hits: string[] = [];
  for (const name of FORBIDDEN) {
    if (new RegExp(`\\b${name}\\b`, "i").test(text)) hits.push(name);
  }
  return hits;
}

/** The metadata surface oclif exposes for a command — names + help text authors read. */
function metadataOf(Cmd: typeof Export | typeof Skills | typeof Providers | typeof New): string {
  const parts: string[] = [
    Cmd.summary ?? "",
    Cmd.description ?? "",
    ...(Cmd.examples ?? []).map((e) => (typeof e === "string" ? e : (e.command ?? ""))),
    ...(Cmd.aliases ?? []),
    ...Object.entries(Cmd.args ?? {}).map(([k, v]) => `${k} ${(v as { description?: string }).description ?? ""}`),
    ...Object.entries(Cmd.flags ?? {}).map(([k, v]) => `${k} ${(v as { description?: string }).description ?? ""}`),
  ];
  return parts.join("\n");
}

describe("042 native phrasing — no external product names anywhere on the verb surface (T031, NFR-007)", () => {
  it("each verb's oclif metadata (names/help/examples/flags) names no external product", () => {
    for (const Cmd of [Export, Skills, Providers, New]) {
      expect(findForbidden(metadataOf(Cmd)), `${Cmd.name} metadata`).toEqual([]);
    }
  });

  it("the COMMAND_SURFACE entries for the four verbs (+ adapters) name no external product", () => {
    for (const name of ["export", "skills", "providers", "adapters", "new"]) {
      const entry = COMMAND_SURFACE.find((v) => v.name === name)!;
      expect(findForbidden(JSON.stringify(entry)), `surface entry '${name}'`).toEqual([]);
    }
  });

  it("the four command-module source files name no external product", async () => {
    for (const file of ["export.ts", "skills.ts", "providers.ts", "new.ts"]) {
      const src = await readFile(path.join(ROOT, "src", "commands", file), "utf8");
      expect(findForbidden(src), `commands/${file}`).toEqual([]);
    }
  });

  it("the thin-ops module + vendored contract name no external product", async () => {
    for (const file of ["agent-verbs.ts", "agent-verbs-contract.ts"]) {
      const src = await readFile(path.join(ROOT, "src", "ops", file), "utf8");
      expect(findForbidden(src), `ops/${file}`).toEqual([]);
    }
  });

  it("the runtime output of each verb (against the fakes) names no external product", async () => {
    const exportRes = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver: makeFakeMaterializeDriver(),
      resolved: makeFakeResolution(),
    });
    const skillsRes = await listSkills(undefined, { registry: makeFakeSkillsRegistry() });
    const providersRes = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    const serialize = (v: unknown) => JSON.stringify(v, (_k, val) => (val instanceof Map ? [...val] : val));
    expect(findForbidden(serialize(exportRes.json)), "export output").toEqual([]);
    expect(findForbidden(serialize(skillsRes.json)), "skills output").toEqual([]);
    expect(findForbidden(serialize(providersRes.json)), "providers output").toEqual([]);
  });

  it("the docs/cli/agent-verbs.md page describes the verbs in generic terms only", async () => {
    const doc = await readFile(path.join(REPO_ROOT, "docs", "cli", "agent-verbs.md"), "utf8");
    expect(findForbidden(doc), "docs/cli/agent-verbs.md").toEqual([]);
  });
});
