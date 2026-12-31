/**
 * E-F-VERBS-TEACHING · per-verb CLI smoke for the TEACHING / DATA / AUTONOMOUS verbs, driven by
 * SPAWNING the real shipped `0` binary (the EXACT `dist/bin/run.js` entry, via the repo's tsx loader).
 *
 * These are the verbs that change FACTS + GUIDANCE in the data repo (never code) — the teaching layer
 * (`fact`/`correct`/`forget`/`prefer`/`always`/`never`/`tone`/`goal`/`connect`/`memory`), the data
 * ops (`channels`/`compliance`/`schedule`/`traffic rollup`/`shadow *`), and the autonomous loops
 * (`loop`/`replay`/`review`/`migrate`/`watch`/`workflow`/`eval`). Each asserts the STRONGEST creds-free
 * truth: the REAL effect (a git commit + a content/instructions/ever.yml diff via the OFFLINE agent
 * floor, a `.ever/` write, a typed result) OR an honest typed not-provisioned/usage result + a clean
 * exit — and NEVER a leaked stack trace.
 *
 * CREDS-FREE BY DESIGN (shared harness `_spawn-zero.ts`): the deterministic offline AgentProvider floor
 * (`EVER_AGENT_OFFLINE=1`) IS a resolved agent, so the teaching + autonomous verbs run for REAL with no
 * model + no network (Principle 4). The long-running verbs are exercised in a BOUNDED form: `watch
 * --once`, a two-step local workflow, and `loop` with a required `--eval-bar` + a tool-call ceiling — never
 * an unbounded process that could hang CI.
 *
 * Coverage (this file): fact · correct · forget · prefer · always · never · tone · memory · goal ·
 * connect · migrate · shadow (+ promote/demote/progress) · replay · review · loop · watch · workflow ·
 * schedule · eval · traffic rollup · channels · compliance.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import * as path from "node:path";

import {
  runZero,
  lastJson,
  makeTempRepo,
  initRepo,
  assertRecognized,
  assertNoStackTrace,
  ZERO_BIN,
  SPAWN_BUDGET_MS,
  type RunResult,
} from "./_spawn-zero.js";

describe("E-F-VERBS-TEACHING · teaching / data / autonomous verbs (spawned `0` binary)", () => {
  let repo: string;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e smoke.`,
      );
    }
    repo = await makeTempRepo("ever-e2e-teach-");
    await initRepo(repo);
    // Seed one fact so the autonomous verbs (loop/replay/review/migrate) + traffic have real material.
    await runZero(["fact", "We ship to 23 countries."], repo);
  }, 120_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  function assertHonest(res: RunResult, label: string): void {
    assertRecognized(res, label);
    assertNoStackTrace(res, label);
  }

  /**
   * Drive a content/instructions TEACHING verb through the OFFLINE floor and assert the REAL effect: a
   * 40-hex commit, a written file under the declared destination, the operator's text echoed into the
   * diff, and one appended journal entry. Shared across the 7 pure teaching verbs.
   */
  async function assertTeaches(
    verb: string,
    text: string,
    destination: "content" | "instructions",
  ): Promise<void> {
    const res = await runZero([verb, text], repo);
    assertHonest(res, verb);
    expect(res.code).toBe(0);
    const env = lastJson(res.stdout);
    expect(env.ok).toBe(true);
    expect(env.output["verb"]).toBe(verb);
    expect(env.output["destination"]).toBe(destination);
    // A REAL git commit landed (full 40-hex sha, never a placeholder) on the local data-plane.
    expect(env.commit).toMatch(/^[0-9a-f]{40}$/);
    // The reviewable diff carries the operator's own words (deterministic offline echo).
    expect(String(env.output["diff"])).toContain(text);
    // Exactly one ordered journal entry was appended (FR-016).
    expect(env.output["journal"]).toMatchObject({ index: expect.any(Number) });
    const files = env.output["files"] as string[];
    expect(files.length).toBeGreaterThanOrEqual(1);
    await expect(fs.access(path.join(repo, files[0]!))).resolves.toBeUndefined();
  }

  it(
    "`0 fact` files a fact under content/ via the OFFLINE floor (commit + journal)",
    () => assertTeaches("fact", "We operate in 5 regions.", "content"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 correct` files a correction under content/",
    () => assertTeaches("correct", "Actually we operate in 6 regions.", "content"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 forget` files a retraction under content/",
    () => assertTeaches("forget", "Drop the legacy pricing page.", "content"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 prefer` writes durable guidance into .ever/instructions.md",
    () => assertTeaches("prefer", "Prefer concise answers.", "instructions"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 always` writes a durable rule into .ever/instructions.md",
    () => assertTeaches("always", "Always cite the source fact.", "instructions"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 never` writes a prohibition into .ever/instructions.md",
    () => assertTeaches("never", "Never invent statistics.", "instructions"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 tone` writes a tone instruction into .ever/instructions.md",
    () => assertTeaches("tone", "Keep a warm, professional voice.", "instructions"),
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 memory <edit>` directly edits .ever/instructions.md (the explicit escape hatch)",
    async () => {
      const res = await runZero(["memory", "note: prefer metric units"], repo);
      assertHonest(res, "memory");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("memory");
      expect(String(output["target"]).replace(/\\/g, "/")).toBe(".ever/instructions.md");
      // The edit text actually persisted into the instructions file (direct, no model).
      const instructions = await fs.readFile(path.join(repo, ".ever", "instructions.md"), "utf8");
      expect(instructions).toContain("prefer metric units");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 goal <objective>` persists the objective into ever.yml (always, creds-free floor)",
    async () => {
      const res = await runZero(["goal", "Reach 95% cache hit rate."], repo);
      assertHonest(res, "goal");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["verb"]).toBe("goal");
      // The objective is ALWAYS persisted to ever.yml's goals block (a data write, Principle 1).
      const goals = output["goals"] as string[];
      expect(goals).toContain("Reach 95% cache hit rate.");
      const yml = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      expect(yml).toContain("Reach 95% cache hit rate.");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 connect <ref>` wires a by-NAME secret reference (REJECTS an inline secret value)",
    async () => {
      // Honesty gate FIRST: an inline credential is refused with a TYPED error + clean exit (Principle 9).
      const inline = await runZero(["connect", "postgres://user:pass@host/db"], repo);
      assertHonest(inline, "connect (inline secret)");
      expect(inline.code).toBe(2);
      expect(lastJson(inline.stdout).output["error"]).toBe("secret-value-inline");

      // A by-NAME reference IS accepted and committed through the offline floor (commit + skill).
      const byName = await runZero(["connect", "DATABASE_URL"], repo);
      assertHonest(byName, "connect (by-name)");
      expect(byName.code).toBe(0);
      const env = lastJson(byName.stdout);
      expect(env.ok).toBe(true);
      expect(env.output["verb"]).toBe("connect");
      expect(env.commit).toMatch(/^[0-9a-f]{40}$/);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 migrate` detects + maps a foreign app (creds-free offline floor, source untouched)",
    async () => {
      const res = await runZero(["migrate"], repo);
      assertHonest(res, "migrate");
      // No foreign app under this data repo, but the offline floor drives the detect→map→verify flow to
      // a TYPED result with a clean exit — never a crash. (exit 0 = ran; 2 = honest no-app-detected.)
      expect([0, 2]).toContain(res.code);
      const { output } = lastJson(res.stdout);
      if (res.code === 0) {
        expect(output["phase"]).toBe("migrate");
        expect(output["summary"]).toBeDefined();
      } else {
        expect(typeof output["error"]).toBe("string");
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 shadow <url>` fronts a live origin as an owner-only learning proxy (typed result)",
    async () => {
      const res = await runZero(["shadow", "https://example.com"], repo);
      assertHonest(res, "shadow");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("shadow");
      expect(String(output["origin"])).toContain("example.com");
      expect(output["ownerOnly"]).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 shadow <bad-url>` rejects a non-http origin with a TYPED error",
    async () => {
      const res = await runZero(["shadow", "ftp://nope"], repo);
      assertHonest(res, "shadow (bad url)");
      expect(res.code).toBe(2);
      expect(lastJson(res.stdout).output["error"]).toBe("bad-url");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 shadow promote` then `0 shadow demote` record + reverse a route cut-over",
    async () => {
      const promote = await runZero(["shadow", "promote", "/about"], repo);
      assertHonest(promote, "shadow promote");
      expect(promote.code).toBe(0);
      const promOut = lastJson(promote.stdout).output;
      expect(promOut["phase"]).toBe("shadow:promote");
      expect(Array.isArray(promOut["cutovers"])).toBe(true);
      expect(Array.isArray(promOut["refused"])).toBe(true);

      const demote = await runZero(["shadow", "demote", "/about"], repo);
      assertHonest(demote, "shadow demote");
      expect(demote.code).toBe(0);
      const demOut = lastJson(demote.stdout).output;
      expect(demOut["phase"]).toBe("shadow:demote");
      expect(demOut["route"]).toBe("/about");
      expect(demOut["reversible"]).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 shadow progress` reports learned routes + parity (read-only)",
    async () => {
      const res = await runZero(["shadow", "progress"], repo);
      assertHonest(res, "shadow progress");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("shadow:progress");
      expect(Array.isArray(output["learnedRoutes"])).toBe(true);
      expect(Array.isArray(output["perRoute"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 replay` re-runs the journal in order through the OFFLINE floor (no auto-promote)",
    async () => {
      const res = await runZero(["replay"], repo);
      assertHonest(res, "replay");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      // Replays the recorded teaching journal in order; never auto-promotes (D6).
      expect(Array.isArray(output["appliedOrdinals"])).toBe(true);
      expect(Array.isArray(output["skippedSideEffecting"])).toBe(true);
      expect(output["promoted"]).toBe(false);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 review` runs a self-improvement review pass that PROPOSES (never auto-mutates)",
    async () => {
      const res = await runZero(["review"], repo);
      assertHonest(res, "review");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("review");
      expect(output["observed"]).toBeDefined();
      // Review proposes; it never auto-promotes (delivery-only, eval-gated).
      expect(output["mutated"]).toBe(false);
      expect(Array.isArray(output["proposals"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 loop` runs a BOUNDED autonomous loop (refuses uncapped; stops on the eval bar / ceiling)",
    async () => {
      // A loop MUST be capped (NFR-004): missing budget = a TYPED `missing-budget` refusal.
      const uncapped = await runZero(["loop", "Improve the home page."], repo);
      assertHonest(uncapped, "loop (uncapped)");
      expect(uncapped.code).toBe(2);
      expect(lastJson(uncapped.stdout).output["error"]).toBe("missing-budget");

      // Capped: an eval bar + a tool-call ceiling of 1 → it runs ONE bounded iteration and stops.
      const capped = await runZero(
        ["loop", "Improve the home page.", "--eval-bar", "0.8", "--max-tool-calls", "1"],
        repo,
      );
      assertHonest(capped, "loop (capped)");
      expect(capped.code).toBe(0);
      const { ok, output } = lastJson(capped.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("loop");
      // It stopped because of a bound (the eval bar or a ceiling) — never an unbounded run.
      expect(["eval-bar", "budget", "tool-calls", "file-touch"]).toContain(output["stoppedBy"]);
      expect(Number(output["iterations"])).toBeGreaterThanOrEqual(1);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 watch --once` renders the baseline + reports roots, then exits (bounded — never hangs)",
    async () => {
      const res = await runZero(["watch", "--once"], repo);
      assertHonest(res, "watch --once");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("watch");
      expect(Array.isArray(output["watching"])).toBe(true);
      // The offline floor IS an agent, so `--once` regenerates the baseline rather than degrading.
      expect(output["regenerating"]).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "runs a real workflow through the built CLI with source workspace dependencies",
    async () => {
      const wfDir = path.join(repo, ".ever", "workflows");
      await fs.mkdir(wfDir, { recursive: true });
      await fs.writeFile(path.join(wfDir, "local.yml"), "# read-only\nwhy /\n--version\n", "utf8");
      // The parent and both sequential children each boot the CLI in this external data repo.
      const run = await runZero(["workflow", "local"], repo, 3 * SPAWN_BUDGET_MS - 5_000);
      assertHonest(run, "workflow local");
      expect(run.code).toBe(0);
      expect(run.stderr).not.toContain("MODULE_NOT_FOUND");
      expect(lastJson(run.stdout).output["results"]).toEqual([
        { step: "why /", exitCode: 0, ok: true },
        { step: "--version", exitCode: 0, ok: true },
      ]);
    },
    3 * SPAWN_BUDGET_MS,
  );

  it(
    "`0 workflow <name> --dry-run` parses + lists steps without executing; honest when missing",
    async () => {
      // No such workflow file → a TYPED `workflow-not-found` with a clean exit (never a crash).
      const missing = await runZero(["workflow", "nightly", "--dry-run"], repo);
      assertHonest(missing, "workflow (missing)");
      expect(missing.code).toBe(2);
      expect(lastJson(missing.stdout).output["error"]).toBe("workflow-not-found");

      // Author a real workflow file, then `--dry-run` parses + lists its steps WITHOUT executing them.
      const wfDir = path.join(repo, ".ever", "workflows");
      await fs.mkdir(wfDir, { recursive: true });
      await fs.writeFile(path.join(wfDir, "nightly.yml"), "- status\n- validate\n", "utf8");
      const dry = await runZero(["workflow", "nightly", "--dry-run"], repo);
      assertHonest(dry, "workflow --dry-run");
      expect(dry.code).toBe(0);
      const { ok, output } = lastJson(dry.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("workflow");
      expect(output["name"]).toBe("nightly");
      expect(output["dryRun"]).toBe(true);
      expect(Array.isArray(output["steps"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 schedule <cmd> <cadence>` records a schedule into ever.yml (rejects a bad cadence)",
    async () => {
      const bad = await runZero(["schedule", "0 review", "every-blue-moon"], repo);
      assertHonest(bad, "schedule (bad cadence)");
      expect(bad.code).toBe(2);
      expect(lastJson(bad.stdout).output["error"]).toBe("bad-cadence");

      const ok = await runZero(["schedule", "0 review", "daily"], repo);
      assertHonest(ok, "schedule");
      expect(ok.code).toBe(0);
      const env = lastJson(ok.stdout);
      expect(env.ok).toBe(true);
      expect(env.output["phase"]).toBe("schedule");
      // The schedule landed in ever.yml as DATA (no code).
      const schedule = env.output["schedule"] as { command: string }[];
      expect(schedule.some((s) => s.command === "0 review")).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 eval` runs the golden eval corpus read-only (typed scores, never a crash)",
    async () => {
      const res = await runZero(["eval"], repo);
      assertHonest(res, "eval");
      // Read-only: exit 0 when the (empty) corpus passes, non-zero when an eval fails — never a crash.
      expect([0, 1]).toContain(res.code);
      const { output } = lastJson(res.stdout);
      expect(output["phase"]).toBe("eval");
      expect(output["corpus"]).toBe("golden");
      expect(Array.isArray(output["scores"])).toBe(true);
      expect(typeof output["passed"]).toBe("number");
      expect(typeof output["total"]).toBe("number");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 traffic rollup` rolls recorded demand into versioned .ever/traffic/ summaries",
    async () => {
      const res = await runZero(["traffic", "rollup"], repo);
      assertHonest(res, "traffic rollup");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("traffic:rollup");
      // A REAL versioned summary + a latest.json were written to .ever/traffic/.
      await expect(fs.access(String(output["latestPath"]))).resolves.toBeUndefined();
      await expect(fs.access(String(output["summaryPath"]))).resolves.toBeUndefined();
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 channels list` surfaces declared channels by NAME (read-only diagnostic)",
    async () => {
      const res = await runZero(["channels", "list"], repo);
      assertHonest(res, "channels list");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["action"]).toBe("list");
      expect(Array.isArray(output["channels"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 compliance` reports the boot-resolved risk-tier posture (never re-decided)",
    async () => {
      const res = await runZero(["compliance"], repo);
      assertHonest(res, "compliance");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["action"]).toBe("show");
      expect(output["posture"]).toBeDefined();
      expect(typeof output["killSwitchEngaged"]).toBe("boolean");
    },
    SPAWN_BUDGET_MS,
  );
});
