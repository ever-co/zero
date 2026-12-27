/**
 * U5 (T016/T018/T020/T022, 042-cli-agent-verbs) — the FOUR agent-verb COMMAND MODULES are THIN
 * wrappers over the U4 thin-ops: they parse `<target>`/`<action>`/`<skill>` + the flags, gate on
 * `not-an-ever-repo`, DELEGATE to `ops/agent-verbs.ts`, and MAP the ops' typed `AgentVerbResult` onto
 * the base `VerbResult` (ok ⇔ exit 0; a typed failure ⇔ a non-zero exit, NEVER green-on-failure).
 *
 * These assert the REAL `oneShot` path of each command over a crafted `CommandContext` (mirror idiom:
 * check.test.ts) — creds-free / offline-deterministic (no kernel boot, no model, no network):
 *
 *   - the repo gate: every verb fails `not-an-ever-repo` (exit 2) outside an Ever Zero repo, before any op;
 *   - `0 new <skill>` writes the blank SKILL.md end-to-end into a temp repo (the ONE data-repo write),
 *     maps `invalid-id`/`skill-exists` to a non-zero exit, and never clobbers;
 *   - `0 providers list` mirrors `ctx.resolved` read-only (the scripted fake kernel resolution) and
 *     surfaces a selected-but-unresolved seam honestly;
 *   - `0 export <target>` + `0 skills <action>` honestly report a typed failure (the seam is dormant /
 *     no registry adapter on the bare resolved context) rather than fabricating a success (Principle 5);
 *   - the command NEVER opens an interactive prompt (FR-002) and is native-generic (no product name).
 *
 * The verb owns NO logic beyond parse/render/outcome-map (front-door purity, NFR-001) — the ops are the
 * sole machinery, exercised directly under their own files (export/skills/providers/new .test.ts).
 */

import { describe, expect, it, afterEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import Export from "../../src/commands/export.js";
import Skills from "../../src/commands/skills.js";
import Providers from "../../src/commands/providers.js";
import New from "../../src/commands/new.js";
import { EverCommand } from "../../src/base-command.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { RepoContext } from "../../src/repo-context.js";
import { TeachingJournalStore } from "../../src/journal.js";
import { makeFakeResolution, makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map(rmTmpDir));
  dirs = [];
});

async function everRepo(): Promise<string> {
  const dir = await makeTmpDir("ever-u5-");
  dirs.push(dir);
  await makeEverRepo(dir);
  return dir;
}

/** Build a CommandContext over the fields the four verbs read; `over` tunes the inputs. */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  const dir = over.cwd ?? path.join("/", "repo");
  const { repo: repoOver, ...rest } = over;
  const repo: RepoContext = {
    cwd: dir,
    isEverRepo: true,
    dirState: "ever-repo",
    detectedApp: null,
    everYmlPath: path.join(dir, "ever.yml"),
    everDir: path.join(dir, ".ever"),
    ...(repoOver ?? {}),
  };
  return {
    cwd: dir,
    isEverRepo: repo.isEverRepo,
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(dir),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
    ...rest,
    repo,
  };
}

/** Instantiate a REAL command with the given argv and run its `oneShot` against `ctx`. */
async function runVerb(
  Cmd: typeof EverCommand,
  argv: readonly string[],
  ctx: CommandContext,
): Promise<VerbResult> {
  const inst = new (Cmd as never as {
    new (a: readonly unknown[], b: unknown): Record<string, unknown>;
  })(argv, { runHook: async () => ({ successes: [], failures: [] }) });
  return (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

describe("U5 — the four agent-verb command modules are thin wrappers (T016/T018/T020/T022)", () => {
  describe("repo gate — every verb fails `not-an-ever-repo` outside an Ever Zero repo (before any op)", () => {
    const notRepo = (): CommandContext => makeCtx({ isEverRepo: false });

    it("0 export gates", async () => {
      const r = await runVerb(Export as never, ["export:a"], notRepo());
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
      expect((r.output as { error?: string }).error).toBe("not-an-ever-repo");
    });
    it("0 skills gates", async () => {
      const r = await runVerb(Skills as never, ["list"], notRepo());
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
    });
    it("0 providers gates", async () => {
      const r = await runVerb(Providers as never, ["list"], notRepo());
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
    });
    it("0 new gates", async () => {
      const r = await runVerb(New as never, ["triage"], notRepo());
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
    });
  });

  describe("0 new <skill> — scaffolds end-to-end through the command (the ONE data-repo write)", () => {
    it("writes the blank SKILL.md and maps ok ⇒ exit 0", async () => {
      const cwd = await everRepo();
      const r = await runVerb(New as never, ["triage"], makeCtx({ cwd }));
      expect(r.ok).toBe(true);
      expect(r.exitCode).toBe(0);
      const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
      expect(body).toContain("name: triage");
    });

    it("threads --title / --description through the wrapper into the frontmatter", async () => {
      const cwd = await everRepo();
      const r = await runVerb(
        New as never,
        ["triage", "--title", "Triage", "--description", "routes reports"],
        makeCtx({ cwd }),
      );
      expect(r.ok).toBe(true);
      const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
      expect(body).toContain("name: Triage");
      expect(body).toContain("routes reports");
    });

    it("maps an invalid id to a non-zero exit (typed `invalid-id`), writes nothing", async () => {
      const cwd = await everRepo();
      const r = await runVerb(New as never, ["Not Valid!"], makeCtx({ cwd }));
      expect(r.ok).toBe(false);
      expect(r.exitCode).not.toBe(0);
      expect((r.output as { code?: string }).code).toBe("invalid-id");
    });

    it("refuses to overwrite an existing skill (typed `skill-exists`), never clobbers", async () => {
      const cwd = await everRepo();
      await runVerb(New as never, ["triage", "--title", "Original"], makeCtx({ cwd }));
      const r = await runVerb(New as never, ["triage", "--title", "Clobber"], makeCtx({ cwd }));
      expect(r.ok).toBe(false);
      expect((r.output as { code?: string }).code).toBe("skill-exists");
      const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
      expect(body).toContain("name: Original");
      expect(body).not.toContain("Clobber");
    });
  });

  describe("0 providers list — read-only mirror of ctx.resolved (the scripted fake resolution)", () => {
    it("maps the resolved-registry snapshot to ok ⇒ exit 0 and lists the bound seams", async () => {
      const resolved = makeFakeResolution();
      const r = await runVerb(Providers as never, ["list"], makeCtx({ resolved }));
      expect(r.ok).toBe(true);
      expect(r.exitCode).toBe(0);
      const seams = (r.output as { providers: { seam: string }[] }).providers.map((p) => p.seam);
      expect(seams).toContain("ever.runtime");
    });

    it("surfaces a selected-but-unresolved seam honestly (named, never omitted)", async () => {
      const r = await runVerb(Providers as never, ["list"], makeCtx({ resolved: makeFakeResolution() }));
      const degraded = (r.output as { providers: { seam: string; unresolved?: boolean }[] }).providers.find(
        (p) => p.seam === "deploy-target",
      );
      expect(degraded).toBeTruthy();
      expect(degraded!.unresolved).toBe(true);
    });

    it("0 adapters resolves to the same command (static alias)", () => {
      expect(Providers.aliases).toContain("adapters");
    });

    it("is read-only — it never mutates the resolved registry", async () => {
      const resolved = makeFakeResolution();
      const before = resolved.registry.boundIds().length;
      await runVerb(Providers as never, ["list"], makeCtx({ resolved }));
      expect(resolved.registry.boundIds().length).toBe(before);
    });
  });

  describe("0 export / 0 skills — honest typed failure on a bare resolved context (no fabricated success)", () => {
    it("0 export reports a typed failure (dormant materialize seam), never a fake artifact", async () => {
      const r = await runVerb(Export as never, ["export:a"], makeCtx({ resolved: makeFakeResolution() }));
      expect(r.ok).toBe(false);
      expect(r.exitCode).not.toBe(0);
      // The verb never fabricates an ExportReport — it surfaces the ops' typed code.
      expect((r.output as { code?: string }).code).toBeTruthy();
    });

    it("0 export rejects an --out INSIDE the data repo (typed `io`) before touching the seam", async () => {
      const r = await runVerb(
        Export as never,
        ["export:a", "--out", ".ever/leak"],
        makeCtx({ resolved: makeFakeResolution() }),
      );
      expect(r.ok).toBe(false);
      expect((r.output as { code?: string }).code).toBe("io");
    });

    it("0 skills list threads the REAL SkillsRegistry adapter and lists resolved skills (FR-005)", async () => {
      // The command now builds a production SkillsRegistry from the resolved context (layout ▸ point ▸
      // catalog). Even with no `.ever/skills/` on disk, the `@ever-zero/catalog` rows resolve, so the verb
      // returns a REAL listing (exit 0) instead of the old `layout-unresolved` failure — the wiring gap.
      const r = await runVerb(Skills as never, ["list"], makeCtx({ resolved: makeFakeResolution() }));
      expect(r.ok).toBe(true);
      expect(r.exitCode).toBe(0);
      const rows = (r.output as { skills: ReadonlyArray<{ id: string; source: string }> }).skills;
      expect(Array.isArray(rows)).toBe(true);
      expect(rows.length).toBeGreaterThan(0);
      // The catalog surface contributed at least one honest `catalog`-sourced row.
      expect(rows.some((s) => s.source === "catalog")).toBe(true);
    });

    it("0 skills info requires an id (usage error, exit 2)", async () => {
      const r = await runVerb(Skills as never, ["info"], makeCtx({ resolved: makeFakeResolution() }));
      expect(r.ok).toBe(false);
      expect(r.exitCode).toBe(2);
    });
  });

  describe("FR-002 — a one-shot verb never opens an interactive prompt", () => {
    for (const Cmd of [Export, Skills, Providers, New]) {
      it(`${Cmd.name} declares opensPrompt=false`, () => {
        const inst = new (Cmd as never as {
          new (a: readonly unknown[], b: unknown): { opensPrompt: boolean };
        })([], {});
        expect(inst.opensPrompt).toBe(false);
      });
    }
  });
});
