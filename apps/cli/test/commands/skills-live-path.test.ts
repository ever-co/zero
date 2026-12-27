/**
 * 042 FR-005/FR-006/FR-007 — the SHIPPED `0 skills list` / `0 skills info <id>` command path reads
 * REAL on-disk skills, NOT a fake registry.
 *
 * This is the integration test the completeness audit called for: it drives the LIVE command
 * (`Skills.oneShot` → the production `makeSkillsRegistry` adapter → `node:fs` read of the 036 layout's
 * `.ever/skills/<id>/SKILL.md` + the `@ever-zero/catalog` rows → the thin ops), against a REAL temp Ever Zero
 * repo with a real SKILL.md scaffolded by the REAL `0 new` command. No fake registry is injected — the
 * wiring the audit found dead (`layout-unresolved` because no registry was threaded) is exercised
 * end-to-end. Creds-free / offline (no kernel boot, no model, no network): `ctx.resolved` is `null`, so
 * the registry projects the on-disk layout + the static catalog only.
 *
 *   - `0 new <id>` writes `.ever/skills/<id>/SKILL.md` (the real authoring verb);
 *   - `0 skills list` then LISTS that real layout skill (source `layout`, the on-disk origin) alongside
 *     the catalog rows — a REAL listing, not a typed failure;
 *   - `0 skills info <id>` returns the scaffolded skill's manifest + provenance from disk;
 *   - an unknown id fails typed `unknown-skill` (the FR-006 path unreachable before this wiring).
 */

import { describe, expect, it, afterEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import Skills from "../../src/commands/skills.js";
import New from "../../src/commands/new.js";
import { EverCommand } from "../../src/base-command.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { RepoContext } from "../../src/repo-context.js";
import { TeachingJournalStore } from "../../src/journal.js";
import type {
  SkillSummary,
  SkillDetail,
} from "../../src/ops/agent-verbs-contract.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map(rmTmpDir));
  dirs = [];
});

/** A real temp Ever Zero repo (`.ever/` + `ever.yml`) the live command path resolves the layout under. */
async function everRepo(): Promise<string> {
  const dir = await makeTmpDir("ever-skills-live-");
  dirs.push(dir);
  await makeEverRepo(dir);
  return dir;
}

/** A CommandContext rooted at a REAL cwd, `resolved: null` (creds-free; layout + catalog only). */
function makeCtx(cwd: string): CommandContext {
  const repo: RepoContext = {
    cwd,
    isEverRepo: true,
    dirState: "ever-repo",
    detectedApp: null,
    everYmlPath: path.join(cwd, "ever.yml"),
    everDir: path.join(cwd, ".ever"),
  };
  return {
    cwd,
    isEverRepo: true,
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: new TeachingJournalStore(cwd),
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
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

describe("0 skills — the LIVE command path reads real on-disk `.ever/skills/*/SKILL.md` (042 FR-005/006/007)", () => {
  it("0 new → 0 skills list surfaces the real layout skill (source `layout`, on-disk origin)", async () => {
    const dir = await everRepo();
    const ctx = makeCtx(dir);

    // Scaffold a REAL skill via the REAL `0 new` command (the audit-suggested reuse).
    const scaffold = await runVerb(
      New as never,
      ["support-triage", "--description", "routes incoming support reports to the right owner"],
      ctx,
    );
    expect(scaffold.ok).toBe(true);
    // The SKILL.md really landed on disk.
    const onDisk = await fs.readFile(
      path.join(dir, ".ever", "skills", "support-triage", "SKILL.md"),
      "utf8",
    );
    expect(onDisk).toContain("name: support-triage");

    // The LIVE `0 skills list` builds the production registry (no fake injected) and lists it.
    const list = await runVerb(Skills as never, ["list"], ctx);
    expect(list.ok).toBe(true);
    expect(list.exitCode).toBe(0);
    const rows = (list.output as { skills: readonly SkillSummary[] }).skills;
    const layoutSkill = rows.find((s) => s.id === "support-triage");
    expect(layoutSkill).toBeDefined();
    expect(layoutSkill!.source).toBe("layout");
    expect(layoutSkill!.origin).toBe(".ever/skills/support-triage/SKILL.md");
    expect(layoutSkill!.description).toBe("routes incoming support reports to the right owner");
    // The catalog surface still contributes its ranked rows alongside the on-disk skill.
    expect(rows.some((s) => s.source === "catalog")).toBe(true);
  });

  it("0 skills info <id> returns the real scaffolded manifest + provenance from disk (FR-006)", async () => {
    const dir = await everRepo();
    const ctx = makeCtx(dir);
    await runVerb(New as never, ["query-runbook", "--description", "answers a runbook query"], ctx);

    const info = await runVerb(Skills as never, ["info", "query-runbook"], ctx);
    expect(info.ok).toBe(true);
    expect(info.exitCode).toBe(0);
    const detail = info.output as SkillDetail;
    expect(detail.manifest.name).toBe("query-runbook");
    expect(detail.manifest.description).toBe("answers a runbook query");
    expect(detail.summary.source).toBe("layout");
    expect(detail.summary.origin).toBe(".ever/skills/query-runbook/SKILL.md");
  });

  it("0 skills info reads a hand-authored SKILL.md with an allowed-tools frontmatter list (FR-007, P9)", async () => {
    const dir = await everRepo();
    const ctx = makeCtx(dir);
    // Author a SKILL.md directly (not via `0 new`) with a least-privilege allow-list.
    const skillDir = path.join(dir, ".ever", "skills", "incident-summary");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, "SKILL.md"),
      "---\nname: incident-summary\ndescription: condenses an incident thread\nallowed-tools:\n  - read\n  - search\n---\n\nSummarize the incident.\n",
      "utf8",
    );

    const info = await runVerb(Skills as never, ["info", "incident-summary"], ctx);
    expect(info.ok).toBe(true);
    const detail = info.output as SkillDetail;
    expect(detail.manifest.name).toBe("incident-summary");
    expect(detail.allowedTools).toEqual(["read", "search"]);
  });

  it("0 skills info <unknown> fails typed `unknown-skill` against the real resolved skills (FR-006)", async () => {
    const dir = await everRepo();
    const ctx = makeCtx(dir);
    // The FR-006 typed-error path — unreachable before the registry was wired (it failed earlier with
    // `layout-unresolved`); now it consults the real registry and rejects an id no source resolved.
    const info = await runVerb(Skills as never, ["info", "does-not-exist-anywhere"], ctx);
    expect(info.ok).toBe(false);
    expect(info.exitCode).not.toBe(0);
    expect((info.output as { code?: string }).code).toBe("unknown-skill");
  });

  it("a layout skill SHADOWS a catalog id of the same name (layout ▸ catalog precedence)", async () => {
    const dir = await everRepo();
    const ctx = makeCtx(dir);
    // `query-postgres` is a real `@ever-zero/catalog` row; author a layout skill with the SAME id.
    const skillDir = path.join(dir, ".ever", "skills", "query-postgres");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, "SKILL.md"),
      "---\nname: query-postgres\ndescription: locally-authored override\n---\n\nLocal.\n",
      "utf8",
    );

    const info = await runVerb(Skills as never, ["info", "query-postgres"], ctx);
    expect(info.ok).toBe(true);
    const detail = info.output as SkillDetail;
    // The on-disk layout skill wins the dedup (first-source-wins), reported with honest provenance.
    expect(detail.summary.source).toBe("layout");
    expect(detail.manifest.description).toBe("locally-authored override");

    // And `list` reports the id exactly ONCE (deduped), keeping the layout winner.
    const list = await runVerb(Skills as never, ["list"], ctx);
    const rows = (list.output as { skills: readonly SkillSummary[] }).skills;
    expect(rows.filter((s) => s.id === "query-postgres")).toHaveLength(1);
    expect(rows.find((s) => s.id === "query-postgres")!.source).toBe("layout");
  });
});
