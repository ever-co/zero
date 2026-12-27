/**
 * E-F-VERBS-CORE · per-verb CLI smoke for the LIFECYCLE / CONTENT / INTROSPECTION verbs, driven by
 * SPAWNING the real shipped `0` binary (the EXACT `dist/bin/run.js` entry, via the repo's tsx loader).
 *
 * Checks that each command in the CLI works correctly and create e2e tests so CI checks
 * them too." e-f5 walks the flagship on-ramp (init → check → fact → build); this suite COMPLETES the
 * conventional + introspection surface so CI verifies every core verb. Each test asserts the STRONGEST
 * creds-free truth for its verb:
 *   (a) it is a RECOGNIZED command (no oclif "command not found");
 *   (b) it does its REAL creds-free effect (a file on disk / a typed JSON shape / exit 0) OR emits a
 *       TYPED honest not-provisioned / usage result with a clean exit;
 *   (c) it NEVER leaks an unhandled exception / stack trace.
 *
 * CREDS-FREE BY DESIGN (shared harness `_spawn-zero.ts`): every child forces the deterministic offline
 * AgentProvider floor (`EVER_AGENT_OFFLINE=1`) and strips every gateway/model key — no model, no
 * network, no credential (Principle 4). Assertions are on REAL spawned stdout, REAL files, REAL exits.
 *
 * Coverage (this file): init · new · build · dev · serve · content (import + validate) · validate ·
 * check · status · config · plugins · add · remove · targets · providers · adapters · skills · export ·
 * agents · why · learn. (init/check/build are also covered by e-f5's flagship walk; here we assert
 * their RECOGNIZED + typed-shape contract alongside the rest so the per-verb matrix is complete.)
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

describe("E-F-VERBS-CORE · lifecycle / content / introspection verbs (spawned `0` binary)", () => {
  let repo: string;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` (or build ever-zero-cli) before this e2e smoke.`,
      );
    }
    repo = await makeTempRepo("ever-e2e-core-");
    // One inited repo shared across the read/introspection verbs; the few mutating verbs (content
    // import, learn, teaching) write into it additively. `0 init --yes` is itself asserted below.
    await initRepo(repo);
    // Seed one taught fact so content/introspection verbs have a real route + content file to chew on.
    await runZero(["fact", "We ship to 23 countries."], repo);
    // A small import source dir for `0 content import`.
    const src = path.join(repo, "_import");
    await fs.mkdir(src, { recursive: true });
    await fs.writeFile(path.join(src, "about.md"), "# About\nWe build grounded sites.\n", "utf8");
  }, 120_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  /** Shared guard: recognized command + no leaked stack trace, for EVERY verb. */
  function assertHonest(res: RunResult, label: string): void {
    assertRecognized(res, label);
    assertNoStackTrace(res, label);
  }

  it(
    "`0 init --yes` bootstraps a REAL data repo in place (idempotent on re-run)",
    async () => {
      // The shared repo is already inited in beforeAll; a SECOND init must be idempotent + honest.
      const res = await runZero(["init", "--yes"], repo);
      assertHonest(res, "init --yes");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("init");
      // Re-init reports the repo already exists rather than clobbering it.
      expect(output["already"]).toBe(true);
      await expect(fs.access(path.join(repo, "ever.yml"))).resolves.toBeUndefined();
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 new <skill>` scaffolds a blank SKILL.md as a FACT (data, never code)",
    async () => {
      const res = await runZero(["new", "intro-skill"], repo);
      assertHonest(res, "new");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["id"]).toBe("intro-skill");
      // The REAL skill file landed under .ever/skills/ (a data scaffold, not app code).
      const rel = String(output["path"]).replace(/\\/g, "/");
      expect(rel).toMatch(/^\.ever\/skills\/intro-skill\/SKILL\.md$/);
      await expect(fs.access(path.join(repo, rel))).resolves.toBeUndefined();
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 build --no-bake` assembles the deterministic route plan from the data repo",
    async () => {
      const res = await runZero(["build", "--no-bake"], repo);
      assertHonest(res, "build --no-bake");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("build");
      expect(output["baked"]).toBe(false);
      // The seeded fact's content file scanned into at least one stable, crawlable route (Principle 11).
      const routes = output["routes"] as { route: string }[];
      expect(Array.isArray(routes)).toBe(true);
      expect(routes.length).toBeGreaterThanOrEqual(1);
      expect(routes.some((r) => r.route.startsWith("/"))).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 dev --once --json` binds the dev server, reports a preview URL, then exits cleanly (bounded)",
    async () => {
      // `--once` is the CI-safe one-shot form: render baseline + bind + report URL, then exit (FR-006).
      const res = await runZero(["dev", "--once", "--json"], repo);
      assertHonest(res, "dev --once --json");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("dev");
      expect(output["serving"]).toBe(true);
      expect(String(output["previewUrl"])).toMatch(/^http:\/\//);
      expect(typeof output["port"]).toBe("number");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 serve --once --json` (the dev alias) binds + reports + exits cleanly",
    async () => {
      const res = await runZero(["serve", "--once", "--json"], repo);
      assertHonest(res, "serve --once --json");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      // `serve` is the muscle-memory alias of `dev` — same phase + serving contract.
      expect(output["phase"]).toBe("dev");
      expect(output["serving"]).toBe(true);
      expect(String(output["previewUrl"])).toMatch(/^http:\/\//);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 content import <dir>` imports DATA into content/ as one reviewable commit",
    async () => {
      const res = await runZero(["content", "import", "_import"], repo);
      assertHonest(res, "content import");
      expect(res.code).toBe(0);
      const env = lastJson(res.stdout);
      expect(env.ok).toBe(true);
      expect(env.output["phase"]).toBe("content");
      expect(env.output["action"]).toBe("import");
      expect(Number(env.output["count"])).toBeGreaterThanOrEqual(1);
      // A REAL data file landed under content/ AND it was committed (40-hex sha on the local data-plane).
      const files = env.output["files"] as string[];
      expect(files.length).toBeGreaterThanOrEqual(1);
      await expect(fs.access(path.join(repo, files[0]!))).resolves.toBeUndefined();
      expect(env.commit).toMatch(/^[0-9a-f]{40}$/);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 content validate` runs a read-only schema check over content/ (mutates nothing)",
    async () => {
      const res = await runZero(["content", "validate"], repo);
      assertHonest(res, "content validate");
      // Read-only: exit 0 when clean, non-zero only when content has schema errors — never a crash.
      expect([0, 1]).toContain(res.code);
      const { output } = lastJson(res.stdout);
      expect(output["phase"]).toBe("content");
      expect(output["action"]).toBe("validate");
      expect(output["mutated"]).toBe(false);
      expect(Array.isArray(output["errors"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 validate` runs the read-only fact/schema diagnostics (no mutation)",
    async () => {
      const res = await runZero(["validate"], repo);
      assertHonest(res, "validate");
      expect([0, 1]).toContain(res.code);
      const { output } = lastJson(res.stdout);
      expect(output["phase"]).toBe("validate");
      expect(output["mutated"]).toBe(false);
      expect(Array.isArray(output["schemaErrors"])).toBe(true);
      expect(Array.isArray(output["staleFacts"])).toBe(true);
      expect(Array.isArray(output["contradictions"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 check` reports the repo gate, the offline floor, and the resolved verb surface",
    async () => {
      const res = await runZero(["check"], repo);
      assertHonest(res, "check");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["isEverRepo"]).toBe(true);
      expect(output["booted"]).toBe(true);
      // Creds-free: no live model resolved, so the deterministic OFFLINE floor is active + honest.
      expect(output["agentResolved"]).toBe(false);
      expect(output["agentOffline"]).toBe(true);
      const coreVerbs = output["coreVerbs"] as string[];
      expect(coreVerbs).toEqual(expect.arrayContaining(["init", "check", "fact", "build", "deploy"]));
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 status` reports a read-only local status snapshot (link not fabricated)",
    async () => {
      const res = await runZero(["status"], repo);
      assertHonest(res, "status");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["isEverRepo"]).toBe(true);
      const providers = output["providers"] as { booted: boolean; agentOffline: boolean };
      expect(providers.booted).toBe(true);
      expect(providers.agentOffline).toBe(true);
      // No hosted project linked creds-free → the live block is honestly "not-fetched", never invented.
      const live = output["live"] as { source: string };
      expect(live.source).toBe("not-fetched");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 config` reads ever.yml, and `0 config --set` writes a declarative key (data, never code)",
    async () => {
      const read = await runZero(["config"], repo);
      assertHonest(read, "config");
      expect(read.code).toBe(0);
      expect(lastJson(read.stdout).output["config"]).toBeDefined();

      const set = await runZero(["config", "--set", "site.title=Ever Zero Verbs E2E"], repo);
      assertHonest(set, "config --set");
      expect(set.code).toBe(0);
      const setOut = lastJson(set.stdout).output["set"] as { key: string; value: string };
      expect(setOut.key).toBe("site.title");
      expect(setOut.value).toBe("Ever Zero Verbs E2E");
      // The value actually persisted into ever.yml as DATA.
      const yml = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      expect(yml).toContain("Ever Zero Verbs E2E");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 plugins list` lists installed oclif plugins (degrades honestly when the plugin core is absent)",
    async () => {
      const res = await runZero(["plugins", "list"], repo);
      assertHonest(res, "plugins list");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(output["phase"]).toBe("plugins");
      expect(output["action"]).toBe("list");
      expect(Array.isArray(output["installed"])).toBe(true);
      // `pluginManager` honestly reflects whether the oclif plugin core resolved — true or false, never
      // a crash (FR-013 graceful degrade).
      expect(typeof output["pluginManager"]).toBe("boolean");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 add <plugin>` wires the package into ever.yml as a data diff (install honest re: offline)",
    async () => {
      const res = await runZero(["add", "kit-html"], repo);
      assertHonest(res, "add kit-html");
      const { ok, output } = lastJson(res.stdout);
      // The ever.yml data diff lands regardless of whether the package-manager install reaches a
      // registry. Online → install ok; offline/CI → `unavailable`/non-zero is HONEST, not a crash.
      expect(output["phase"]).toBe("add");
      expect(output["kind"]).toBe("plugin");
      expect(String(output["package"])).toContain("kit-html");
      const plugins = output["plugins"] as string[];
      expect(plugins.some((p) => p.includes("kit-html"))).toBe(true);
      // ever.yml now references the plugin (the reviewable, reversible data diff — undone by `0 remove`).
      const yml = await fs.readFile(path.join(repo, "ever.yml"), "utf8");
      expect(yml).toContain("kit-html");
      // ok===true (install reached) OR ok===false with a typed install-failed result — both honest.
      if (!ok) expect(output["error"]).toBe("install-failed");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 remove <plugin>` drops the ever.yml entry (reverses `0 add`)",
    async () => {
      const res = await runZero(["remove", "kit-html"], repo);
      assertHonest(res, "remove kit-html");
      const { output } = lastJson(res.stdout);
      expect(output["phase"]).toBe("remove");
      expect(String(output["package"])).toContain("kit-html");
      // The ever.yml plugin reference is gone (the data diff reversed).
      const plugins = output["plugins"] as string[];
      expect(plugins.some((p) => p.includes("kit-html"))).toBe(false);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 targets` lists the registered output targets + maturity (read-only)",
    async () => {
      const res = await runZero(["targets"], repo);
      assertHonest(res, "targets");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      const targets = output["targets"] as { target: string }[];
      expect(Array.isArray(targets)).toBe(true);
      // The bundled site target is always present out of the box.
      expect(targets.some((t) => t.target === "site")).toBe(true);
      expect(output["defaultTarget"]).toBe("site");
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 providers list` mirrors boot-time provider resolution (read-only, no re-resolve)",
    async () => {
      const res = await runZero(["providers", "list"], repo);
      assertHonest(res, "providers list");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      // `providers` is the resolved-seam mirror; creds-free it is an array (possibly empty), never a lie.
      expect(Array.isArray(output["providers"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 adapters list` (the providers alias) is recognized and returns the same shape",
    async () => {
      const res = await runZero(["adapters", "list"], repo);
      assertHonest(res, "adapters list");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      expect(Array.isArray(output["providers"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 skills list` is recognized and emits a TYPED result (real list OR honest unresolved)",
    async () => {
      const res = await runZero(["skills", "list"], repo);
      assertHonest(res, "skills list");
      // skills is a read-only introspection verb; creds-free it either lists skills (ok, exit 0) OR
      // surfaces a TYPED `layout-unresolved`/`not-implemented` with a clean exit — never a crash.
      expect([0, 1, 2]).toContain(res.code);
      const { ok, output } = lastJson(res.stdout);
      if (ok) {
        expect(output["action"]).toBe("list");
        expect(Array.isArray(output["skills"])).toBe(true);
      } else {
        // honest typed not-resolved (the stub status today) — has a typed code, not a stack trace.
        expect(typeof (output["code"] ?? output["error"])).toBe("string");
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 agents list` then `0 agents create` manages specialist sub-agents under .ever/agents/",
    async () => {
      const list = await runZero(["agents", "list"], repo);
      assertHonest(list, "agents list");
      expect(list.code).toBe(0);
      expect(lastJson(list.stdout).output["action"]).toBe("list");

      const create = await runZero(
        ["agents", "create", "researcher", "--description", "reads facts", "--tools", "read,search"],
        repo,
      );
      assertHonest(create, "agents create");
      expect(create.code).toBe(0);
      const { ok, output } = lastJson(create.stdout);
      expect(ok).toBe(true);
      expect(output["action"]).toBe("create");
      expect(output["name"]).toBe("researcher");
      expect(output["tools"]).toEqual(["read", "search"]);
      // The REAL agent file landed under .ever/agents/ (a data scaffold).
      const file = String(output["file"]);
      await expect(fs.access(file)).resolves.toBeUndefined();
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 export <target>` is recognized and emits a TYPED result (artifact OR honest unresolved)",
    async () => {
      const res = await runZero(["export", "site"], repo);
      assertHonest(res, "export site");
      // export drives the materialization layer; creds-free (no model/provider bound) it surfaces a
      // TYPED `provider-unresolved` with a clean exit rather than fabricating an artifact or crashing.
      expect([0, 1, 2]).toContain(res.code);
      const { ok, output } = lastJson(res.stdout);
      if (ok) {
        expect(output["target"] ?? output["status"]).toBeDefined();
      } else {
        expect(typeof (output["code"] ?? output["error"])).toBe("string");
      }
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 why <url>` is read-only and explains render provenance (honest when no trace exists)",
    async () => {
      const res = await runZero(["why", "/we-ship-to-23-countries"], repo);
      assertHonest(res, "why");
      expect(res.code).toBe(0);
      const { ok, output } = lastJson(res.stdout);
      expect(ok).toBe(true);
      // `0 why` is read-only by construction (FR-015/022) and emits a typed provenance result. Whether a
      // render trace was already recorded for this URL depends on prior renders in this shared repo, so
      // assert the stable read-only contract: `readOnly: true`, a boolean `found`, and a facts array —
      // never an invented value, never a crash.
      expect(output["readOnly"]).toBe(true);
      expect(typeof output["found"]).toBe("boolean");
      expect(Array.isArray(output["facts"])).toBe(true);
    },
    SPAWN_BUDGET_MS,
  );

  it(
    "`0 learn <file>` teaches via the OFFLINE floor → a REAL commit + content/skill files",
    async () => {
      const res = await runZero(["learn", "_import/about.md"], repo);
      assertHonest(res, "learn");
      expect(res.code).toBe(0);
      const env = lastJson(res.stdout);
      expect(env.ok).toBe(true);
      expect(env.output["verb"]).toBe("learn");
      expect(env.output["destination"]).toBe("content+skills");
      // The offline floor distilled the source into REAL committed files (40-hex sha).
      const files = env.output["files"] as string[];
      expect(files.length).toBeGreaterThanOrEqual(1);
      expect(env.commit).toMatch(/^[0-9a-f]{40}$/);
      await expect(fs.access(path.join(repo, files[0]!))).resolves.toBeUndefined();
    },
    SPAWN_BUDGET_MS,
  );
});
