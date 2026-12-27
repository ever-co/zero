/**
 * U2 (T003) — the four 042 agent-verb COMMAND MODULES are scaffolded as stubs that extend
 * `EverCommand` and DELEGATE to the (stub) thin-ops, so the command tree compiles and the verb
 * tests can drive a real `oneShot` path that FAILS honestly (the ops still throw 'not-implemented').
 *
 * This unit asserts ONLY the SHELL (additive surface, NFR-001/CON-001):
 *   - each command file exists and default-exports a class extending `EverCommand`;
 *   - the static oclif metadata matches the contract (args/flags/aliases) — `0 export <target>`,
 *     `0 skills <action> [id]`, `0 providers <action>` (+ the `0 adapters` alias), `0 new <skill>`;
 *   - each command DELEGATES to `ops/agent-verbs.ts` (it imports the thin-ops, owns no engine — the
 *     front-door-purity invariant; no `@ever-zero/runtime`/`@ever-zero/plugin` import in a command stub);
 *   - the stubs are native-generic (no product name in a command module).
 *
 * The HONEST-failure behavior (a verb surfacing the ops' 'not-implemented' as a typed failure, never
 * a fabricated success) lands with the real ops in Phase B; here the stubs only have to compile and
 * carry the surface. No kernel boot, no model, no network (Principle 3/8).
 */

import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { EverCommand } from "../../src/base-command.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CMD_DIR = path.resolve(HERE, "..", "..", "src", "commands");

/** Dynamically import a command module's default export (the oclif command class). */
async function load(file: string): Promise<{ default: typeof EverCommand }> {
  switch (file) {
    case "export.js":
      return import("../../src/commands/export.js");
    case "skills.js":
      return import("../../src/commands/skills.js");
    case "providers.js":
      return import("../../src/commands/providers.js");
    case "new.js":
      return import("../../src/commands/new.js");
    default:
      throw new Error(`unknown command module: ${file}`);
  }
}

describe("042 agent-verb command modules are scaffolded (T003) — additive `0` surface", () => {
  const files = ["export.ts", "skills.ts", "providers.ts", "new.ts"] as const;

  for (const file of files) {
    it(`${file} exists and default-exports a class extending EverCommand`, async () => {
      const mod = await load(file.replace(/\.ts$/, ".js"));
      expect(mod.default, `${file} has no default export`).toBeTruthy();
      expect(
        mod.default.prototype instanceof EverCommand,
        `${file} default export does not extend EverCommand`,
      ).toBe(true);
    });
  }

  it("0 export declares the <target> positional arg + the materialize flags (out/commit/seed/json)", async () => {
    const Export = (await load("export.js")).default as unknown as {
      args: Record<string, unknown>;
      flags: Record<string, unknown>;
    };
    expect(Object.keys(Export.args)).toContain("target");
    for (const flag of ["out", "commit", "seed", "json"]) {
      expect(Object.keys(Export.flags), `export is missing --${flag}`).toContain(flag);
    }
  });

  it("0 skills declares the <action> positional (list|info) + the optional <id> + --json", async () => {
    const Skills = (await load("skills.js")).default as unknown as {
      args: Record<string, unknown>;
      flags: Record<string, unknown>;
    };
    expect(Object.keys(Skills.args)).toEqual(expect.arrayContaining(["action", "id"]));
    expect(Object.keys(Skills.flags)).toContain("json");
  });

  it("0 providers declares the <action> positional (list) + --json, and aliases `adapters`", async () => {
    const Providers = (await load("providers.js")).default as unknown as {
      args: Record<string, unknown>;
      flags: Record<string, unknown>;
      aliases: readonly string[];
    };
    expect(Object.keys(Providers.args)).toContain("action");
    expect(Object.keys(Providers.flags)).toContain("json");
    // `0 adapters` is the alias view of `0 providers list` (mirror precedent: check.ts aliases=['doctor']).
    expect(Providers.aliases).toContain("adapters");
  });

  it("0 new declares the <skill> positional + the --title/--description/--json flags", async () => {
    const New = (await load("new.js")).default as unknown as {
      args: Record<string, unknown>;
      flags: Record<string, unknown>;
    };
    expect(Object.keys(New.args)).toContain("skill");
    for (const flag of ["title", "description", "json"]) {
      expect(Object.keys(New.flags), `new is missing --${flag}`).toContain(flag);
    }
  });

  describe("front-door purity — a command stub delegates to the thin-ops, owns no engine (NFR-001)", () => {
    for (const file of files) {
      it(`${file} imports ops/agent-verbs and NOT @ever-zero/runtime or @ever-zero/plugin`, async () => {
        const src = await fs.readFile(path.join(CMD_DIR, file), "utf8");
        const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
        expect(
          imports.some((i) => i.includes("ops/agent-verbs")),
          `${file} does not delegate to ops/agent-verbs`,
        ).toBe(true);
        for (const bad of ["@ever-zero/runtime", "@ever-zero/plugin"]) {
          expect(imports.includes(bad), `${file} imports forbidden ${bad} (NFR-001)`).toBe(false);
        }
      });

      it(`${file} is native-generic — no external product name`, async () => {
        const lower = (await fs.readFile(path.join(CMD_DIR, file), "utf8")).toLowerCase();
        for (const product of ["vercel", "openai", "anthropic", "claude", "next.js", "nextjs", "astro"]) {
          expect(lower.includes(product), `${file} names a product: ${product}`).toBe(false);
        }
      });
    }
  });
});
