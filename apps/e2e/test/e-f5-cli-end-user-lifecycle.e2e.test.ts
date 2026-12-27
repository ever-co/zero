/**
 * E-F5 · WHOLE-PRODUCT e2e: the END-USER `0` CLI LIFECYCLE, driven by SPAWNING the real binary.
 *
 * Every other suite in this repo exercises the CLI by IMPORTING its source modules in-process. NOTHING
 * drives the SHIPPED `0` binary the way an operator actually does: as a separate child process whose
 * argv routes through oclif's `execute`, prints machine-readable JSON to stdout, and exits with a
 * status code (FR-002, FR-030). This closes that gap by spawning the EXACT `0` entry
 * (`apps/cli/dist/bin/run.js`, the `bin["0"]` from `ever-zero-cli`'s package.json) and walking the real
 * on-ramp a user runs across separate invocations in a fresh temp dir:
 *
 *   1. `0 --help`            — the verb tree renders (the conventional surface is wired).
 *   2. `0 init`             — creates a REAL data repo IN PLACE: ever.yml + .ever/instructions.md +
 *                             .ever/journal/ (Principle 1 — data, never code).
 *   3. `0 check`            — read-only diagnostics: the repo gate flips to an Ever Zero repo, the offline
 *                             agent floor is active (creds-free), and the core verb surface is reported.
 *   4. `0 fact "<text>"`    — teaches a fact through the DETERMINISTIC OFFLINE AgentProvider floor (no
 *                             model, no network) → a REAL git commit (40-hex sha) on the local
 *                             isomorphic-git data-plane, a real content/*.md file, and one journal entry.
 *   5. `0 build`            — assembles the deterministic build PLAN (the content scan → routes) AND
 *                             runs the LIVE bake seam, producing a deployable bundle ON DISK (baked).
 *
 * WHY SPAWN VIA `tsx` AND NOT PLAIN `node`: in-workspace, every `@ever-zero/*` package resolves to its TS
 * SOURCE via the dev `exports` condition (`"default": "./src/index.ts"`), so plain
 * `node dist/bin/run.js` dies on the first `.ts` import. We therefore spawn the binary through the
 * repo's own `tsx` loader (resolved from node_modules, NOT a hardcoded path) — tsx strips types on the
 * fly so the workspace `.ts` exports load exactly as they would from a published `dist`. This is the
 * accepted real end-user smoke: the SAME `dist/bin/run.js` entry, the SAME oclif routing, the SAME
 * verbs — only the module loader differs from a published install.
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key, so the teaching path is the deterministic offline provider and the bake is a
 * purely local fs/Rollup build — no model, no network, no credential (Principle 4, the repo's
 * creds-free rule). Every assertion is on REAL spawned stdout, REAL files on disk, and the REAL commit.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// The real-binary spawn harness — extracted to a SHARED module so e-f5 and the per-verb e-f-verbs-*
// trio drive the SAME `0` entry through the SAME tsx loader with the SAME creds-free child env.
import { runZero, lastJson, ZERO_BIN, SPAWN_BUDGET_MS } from "./_spawn-zero.js";

describe("E-F5 · end-user `0` CLI lifecycle (spawned binary: help → init → check → fact → build)", () => {
  let repo: string;

  beforeAll(async () => {
    // Sanity: the dist entry MUST exist (turbo's `test` depends on `^build`). Fail with a clear,
    // actionable message rather than a confusing spawn error if someone runs vitest without building.
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` (or build ever-zero-cli) before this e2e smoke.`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef5-"));
  });

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it(
    "`0 --help` renders the conventional verb tree (the surface is wired)",
    async () => {
      const { code, stdout } = await runZero(["--help"], repo);
      expect(code).toBe(0);
      // The help text is the human surface; assert the load-bearing verbs of THIS lifecycle are listed
      // (oclif renders the command tree from the resolved `dist/commands`).
      expect(stdout).toMatch(/USAGE/);
      for (const verb of ["init", "check", "fact", "build", "deploy"]) {
        expect(stdout).toContain(verb);
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 init` creates a REAL data repo IN PLACE (ever.yml + .ever/), data-not-code",
    async () => {
      const { code, stdout } = await runZero(["init"], repo);
      expect(code).toBe(0);
      const res = lastJson(stdout);
      expect(res.ok).toBe(true);
      expect(res.exitCode).toBe(0);
      const out = res.output as {
        phase: string;
        created: string[];
        inPlace: boolean;
        committed?: boolean;
        configPath?: string;
        report?: string[];
      };
      expect(out.phase).toBe("init");
      expect(out.inPlace).toBe(true);
      // `0 init` routes to the engine `initInPlace()` writer (FR-025), so it adds the FULL `.ever/`
      // skeleton (instructions + state + kit + journal + evals) + a root ever.yml as ONE reviewable
      // commit — identical to bare-`0` choice (a), which is what makes the two paths unable to diverge.
      expect(out.created).toEqual(
        expect.arrayContaining([
          "ever.yml",
          ".ever/instructions.md",
          ".ever/state.json",
          ".ever/kit/README.md",
          ".ever/journal/README.md",
          ".ever/evals/README.md",
        ]),
      );
      expect(out.committed).toBe(true);
      expect(out.configPath).toBe("ever.yml");
      // The verbatim §71.2 in-place success lines (FR-016).
      expect(out.report).toEqual([
        "+ added .ever/ + ever.yml to THIS repo · your app untouched",
        "✓ Ever Zero now renders alongside what you have",
      ]);

      // The REAL files exist on disk (the verb actually wrote them, not just reported them).
      await expect(fs.access(path.join(repo, "ever.yml"))).resolves.toBeUndefined();
      await expect(fs.access(path.join(repo, ".ever", "state.json"))).resolves.toBeUndefined();
      const journalStat = await fs.stat(path.join(repo, ".ever", "journal"));
      expect(journalStat.isDirectory()).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 check` reports the repo gate flipped, the offline floor active, and the verb surface",
    async () => {
      const { code, stdout } = await runZero(["check"], repo);
      expect(code).toBe(0);
      const res = lastJson(stdout);
      expect(res.ok).toBe(true);
      const out = res.output as {
        isEverRepo: boolean;
        dirState: string;
        agentResolved: boolean;
        agentOffline: boolean;
        booted: boolean;
        coreVerbs: string[];
      };
      // The init above made this an Ever Zero repo; the kernel booted; no real model resolved so the
      // deterministic OFFLINE floor is active (creds-free) — agentResolved is false, agentOffline true.
      expect(out.isEverRepo).toBe(true);
      expect(out.dirState).toBe("ever-repo");
      expect(out.booted).toBe(true);
      expect(out.agentResolved).toBe(false);
      expect(out.agentOffline).toBe(true);
      // The diagnostics expose the resolved core verb surface so another agent can drive `0` (FR-030).
      expect(out.coreVerbs).toEqual(expect.arrayContaining(["init", "check", "fact", "build", "deploy"]));
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 fact \"...\"` teaches via the OFFLINE floor → a REAL commit + content file + journal entry",
    async () => {
      const FACT = "We ship to 23 countries.";
      const { code, stdout } = await runZero(["fact", FACT], repo);
      expect(code).toBe(0);
      const res = lastJson(stdout);
      expect(res.ok).toBe(true);
      expect(res.exitCode).toBe(0);

      // A REAL git commit landed: a full 40-char hex sha (never a placeholder) on the local data-plane.
      expect(res.commit).toMatch(/^[0-9a-f]{40}$/);

      const out = res.output as {
        verb: string;
        destination: string;
        files: string[];
        diff: string;
        journal: { index: number; commit?: string } | null;
      };
      expect(out.verb).toBe("fact");
      expect(out.destination).toBe("content");
      // The model (offline floor) FILED the fact under content/ — assert the real written file + bytes.
      expect(out.files.length).toBe(1);
      const rel = out.files[0]!;
      expect(rel.replace(/\\/g, "/")).toMatch(/^content\/.+\.md$/);
      const contentText = await fs.readFile(path.join(repo, rel), "utf8");
      // The offline floor echoes the operator's own words into the durable fact (deterministic).
      expect(contentText).toContain(FACT);
      // The reviewable diff the verb surfaced added exactly that fact line.
      expect(out.diff).toContain(FACT);

      // Exactly one ordered journal entry was appended AFTER the diff landed (FR-016), index 0 (first).
      // The verb surfaces the entry's index AND its OWN reviewable commit sha — the journal entry is
      // committed as its own artifact through the data-plane (FR-004 / D2), so `out.journal` carries a
      // real 40-hex `commit` alongside the index.
      expect(out.journal?.index).toBe(0);
      expect(out.journal?.commit).toMatch(/^[0-9a-f]{40}$/);
      const journalFiles = (await fs.readdir(path.join(repo, ".ever", "journal"))).filter((f) => f.endsWith(".json"));
      expect(journalFiles.length).toBe(1);
      const entry = JSON.parse(await fs.readFile(path.join(repo, ".ever", "journal", journalFiles[0]!), "utf8")) as {
        index: number;
        verb: string;
        intent: string;
        commit: string;
      };
      expect(entry.index).toBe(0);
      expect(entry.verb).toBe("fact");
      expect(entry.intent).toBe(FACT);
      // The journal entry points at the SAME real commit the verb reported (shared provenance).
      expect(entry.commit).toBe(res.commit);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 build` assembles the route plan AND runs the LIVE bake → a deployable bundle ON DISK",
    async () => {
      // First prove the deterministic PLAN half alone (fast, --no-bake): the fact's content file scans
      // into a real route.
      const planRun = await runZero(["build", "--no-bake"], repo);
      expect(planRun.code).toBe(0);
      const planRes = lastJson(planRun.stdout);
      expect(planRes.ok).toBe(true);
      const plan = planRes.output as {
        phase: string;
        outputDir: string;
        routes: { route: string; source: string }[];
        baked: boolean;
      };
      expect(plan.phase).toBe("build");
      expect(plan.baked).toBe(false); // --no-bake emits the plan only
      // The content scan turned the taught fact's markdown into a stable, crawlable route (Principle 11).
      const routePaths = plan.routes.map((r) => r.route);
      expect(routePaths.length).toBeGreaterThanOrEqual(1);
      expect(routePaths.some((r) => r.startsWith("/"))).toBe(true);

      // Now the LIVE bake: a real local fs build that writes a deployable bundle to ever.output/.
      const bakeRun = await runZero(["build"], repo, 180_000);
      expect(bakeRun.code).toBe(0);
      const bakeRes = lastJson(bakeRun.stdout);
      expect(bakeRes.ok).toBe(true);
      const baked = bakeRes.output as {
        baked: boolean;
        bundle?: { runtimeBundleRef: string; outputDir: string; nitroPreset: string; bytes: number };
      };
      // A REAL deployable artifact was produced (gap #3): `baked: true` with a bundle descriptor.
      expect(baked.baked).toBe(true);
      expect(baked.bundle).toBeDefined();
      const bundle = baked.bundle!;
      expect(bundle.bytes).toBeGreaterThan(0);
      // The bundle's server entry + the bundle root EXIST on disk (the bake wrote real files).
      const entryStat = await fs.stat(bundle.runtimeBundleRef);
      expect(entryStat.isFile()).toBe(true);
      expect(entryStat.size).toBeGreaterThan(0);
      const outDirStat = await fs.stat(bundle.outputDir);
      expect(outDirStat.isDirectory()).toBe(true);
      // The bake mirrors the data repo's content into the bundle's public/ tree (a baked static head).
      const publicDir = path.join(bundle.outputDir, "public");
      await expect(fs.access(publicDir)).resolves.toBeUndefined();
    },
    240_000,
  );
});
