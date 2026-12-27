/**
 * console/agents/registry — the branches the existing `agents` suite does NOT reach (T035, FR-016/-018):
 *   - `create()` scaffolds a valid `.ever/agents/<name>.md` that `load()` round-trips;
 *   - `has()` true (file present) vs false (absent), and the `directory` getter;
 *   - `load()` honoring a declared `model` (the `model` spread branch in toSubAgentDef);
 *   - `list()` on a MISSING directory → [], AND `list()` SKIPPING an invalid def while keeping valid ones;
 *   - a Markdown file with NO `---` front-matter fence → an empty-front-matter validation failure
 *     (splitFrontMatter no-match path) surfaced as `AgentDefError`, never a silent crash.
 *
 * All creds-free (tmp `.ever/agents/` dirs); no network.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { SubAgentRegistry, AgentDefError } from "../../src/console/agents/registry.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

describe("SubAgentRegistry — create / has / model / list branches (creds-free)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("create() scaffolds a valid def that load() round-trips (the `0 agents create` body)", async () => {
    const reg = new SubAgentRegistry(dir);
    const file = await reg.create({
      name: "doc-writer",
      description: "Writes docs; scoped to learn + why.",
      tools: ["learn", "why"],
    });
    expect(file).toBe(path.join(dir, ".ever", "agents", "doc-writer.md"));
    // The scaffolded file is on disk under the registry directory...
    const raw = await fs.readFile(file, "utf8");
    expect(raw).toMatch(/^---\nname: doc-writer/);
    expect(raw).toMatch(/tools: \[learn, why\]/);
    // ...and load() validates + round-trips it (defaults applied: context separate, background false).
    const def = await reg.load("doc-writer");
    expect(def.name).toBe("doc-writer");
    expect(def.tools).toEqual(["learn", "why"]);
    expect(def.context).toBe("separate");
    expect(def.background).toBe(false);
    expect(def.model).toBeUndefined(); // no `model:` declared → omitted, not null
  });

  it("the directory getter is <repo>/.ever/agents; has() reflects presence then absence", async () => {
    const reg = new SubAgentRegistry(dir);
    expect(reg.directory).toBe(path.join(dir, ".ever", "agents"));
    expect(await reg.has("nope")).toBe(false); // absent (and the dir doesn't even exist yet)
    await reg.create({ name: "present", description: "d", tools: ["why"] });
    expect(await reg.has("present")).toBe(true); // now present
    expect(await reg.has("still-absent")).toBe(false);
  });

  it("load() honors a declared `model` (the toSubAgentDef model spread branch)", async () => {
    await fs.mkdir(path.join(dir, ".ever", "agents"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "agents", "modeled.md"),
      [
        "---",
        "name: modeled",
        'description: "Carries an explicit model."',
        "tools: [why]",
        "model: ever-provider-ai-sdk",
        "context: separate",
        "---",
        "",
        "# modeled",
        "",
      ].join("\n"),
      "utf8",
    );
    const def = await new SubAgentRegistry(dir).load("modeled");
    expect(def.model).toBe("ever-provider-ai-sdk");
  });

  it("list() on a MISSING .ever/agents/ directory yields [] (not an error)", async () => {
    const reg = new SubAgentRegistry(dir); // dir exists, .ever/agents does not
    expect(await reg.list()).toEqual([]);
  });

  it("list() SKIPS an invalid def but keeps the valid ones (a bad file never breaks listing)", async () => {
    const agentsDir = path.join(dir, ".ever", "agents");
    await fs.mkdir(agentsDir, { recursive: true });
    await fs.writeFile(
      path.join(agentsDir, "good.md"),
      "---\nname: good\ndescription: ok\ntools: [why]\n---\n\n# good\n",
      "utf8",
    );
    // Invalid: missing the required `tools` array → load() throws → list() skips it.
    await fs.writeFile(path.join(agentsDir, "bad.md"), "---\nname: bad\ndescription: nope\n---\n", "utf8");

    const defs = await new SubAgentRegistry(dir).list();
    expect(defs.map((d) => d.name)).toEqual(["good"]); // bad is silently skipped; good survives
  });

  it("a Markdown file with NO front-matter fence is an AgentDefError (splitFrontMatter no-match path)", async () => {
    await fs.mkdir(path.join(dir, ".ever", "agents"), { recursive: true });
    // No leading `---` fence → splitFrontMatter returns frontMatter:{} → schema validation fails.
    await fs.writeFile(
      path.join(dir, ".ever", "agents", "plain.md"),
      "# plain\n\nNo YAML front matter here, just a body.\n",
      "utf8",
    );
    await expect(new SubAgentRegistry(dir).load("plain")).rejects.toBeInstanceOf(AgentDefError);
  });
});
