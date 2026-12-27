/**
 * `0 eval` now RUNS the local golden evals under `.ever/evals/` (audit Tier-2: the verb returned an
 * empty `scores: []` stub — deferred to M2). These tests assert REAL behavior:
 *   - a passing scenario (its file/key assertions hold) scores as passed;
 *   - a FAILING scenario (a missing file / absent key / wrong text) scores as failed with reasons;
 *   - an empty corpus is a vacuous pass (0/0);
 *   - the Eval command exits non-zero when a scenario fails (CI gate, FR-022) and is READ-ONLY.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { runEvals, runMigrationParity, MIGRATION_EVALS_DIR, MIGRATION_PARITY_DIR } from "../../src/eval-runner.js";
import Eval from "../../src/commands/eval.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

async function writeEval(dir: string, file: string, scenario: unknown): Promise<void> {
  const evals = path.join(dir, ".ever", "evals");
  await fs.mkdir(evals, { recursive: true });
  await fs.writeFile(path.join(evals, file), JSON.stringify(scenario), "utf8");
}

function makeCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

function runEvalCmd(
  ctx: CommandContext,
  flags: { migration: boolean } = { migration: false },
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Eval as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ flags });
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

async function writeMigrationEval(dir: string, file: string, scenario: unknown): Promise<void> {
  const evals = path.join(dir, MIGRATION_EVALS_DIR);
  await fs.mkdir(evals, { recursive: true });
  await fs.writeFile(path.join(evals, file), JSON.stringify(scenario), "utf8");
}

describe("runEvals — score local golden scenarios (FR-022)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("an empty corpus is a vacuous pass (0/0)", async () => {
    const report = await runEvals(dir);
    expect(report).toMatchObject({ passed: 0, total: 0, ok: true });
  });

  it("scores a PASSING scenario whose assertions all hold", async () => {
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "# Pricing\nper-seat\n", "utf8");
    await writeEval(dir, "pricing.json", {
      name: "pricing-present",
      assert: [
        { kind: "file-exists", path: "content/pricing.md" },
        { kind: "file-contains", path: "content/pricing.md", text: "per-seat" },
        { kind: "yaml-has-key", key: "plugins" },
      ],
    });
    const report = await runEvals(dir);
    expect(report.ok).toBe(true);
    expect(report).toMatchObject({ passed: 1, total: 1 });
    expect(report.scores[0]).toMatchObject({ name: "pricing-present", passed: true, failures: [] });
  });

  it("scores a FAILING scenario with concrete reasons", async () => {
    await writeEval(dir, "missing.json", {
      name: "should-fail",
      assert: [
        { kind: "file-exists", path: "content/absent.md" },
        { kind: "yaml-has-key", key: "no-such-key" },
      ],
    });
    const report = await runEvals(dir);
    expect(report.ok).toBe(false);
    expect(report).toMatchObject({ passed: 0, total: 1 });
    expect(report.scores[0]!.passed).toBe(false);
    expect(report.scores[0]!.failures).toEqual([
      "expected file to exist: content/absent.md",
      "expected ever.yml to declare key: no-such-key",
    ]);
  });

  it("reports passed + total across a mixed corpus", async () => {
    await writeEval(dir, "a-pass.json", { name: "a", assert: [{ kind: "yaml-has-key", key: "plugins" }] });
    await writeEval(dir, "b-fail.json", { name: "b", assert: [{ kind: "file-exists", path: "nope" }] });
    const report = await runEvals(dir);
    expect(report).toMatchObject({ passed: 1, total: 2, ok: false });
  });
});

describe("0 eval — the command gates CI and stays read-only", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("exits 0 on an all-pass corpus, NON-zero on a failure, and writes nothing", async () => {
    await writeEval(dir, "pass.json", { name: "p", assert: [{ kind: "yaml-has-key", key: "plugins" }] });
    const before = (await fs.readdir(path.join(dir, ".ever", "evals"))).sort();

    const ok = await runEvalCmd(makeCtx(dir));
    expect(ok.ok).toBe(true);
    expect((ok.output as { passed: number; total: number }).passed).toBe(1);

    await writeEval(dir, "fail.json", { name: "f", assert: [{ kind: "file-exists", path: "nope" }] });
    const bad = await runEvalCmd(makeCtx(dir));
    expect(bad.ok).toBe(false);
    expect(bad.exitCode).toBe(1); // a failing scenario is a non-zero exit (CI gate).

    // READ-ONLY: the evals dir is unchanged (the runner only reads).
    const after = (await fs.readdir(path.join(dir, ".ever", "evals"))).sort();
    expect(after).toEqual([...before, "fail.json"].sort()); // only our test write, no runner write.
  });
});

describe("0 eval --migration — runs the deterministic §24.2 migration parity corpus", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("--migration runs the migration subdir corpus, NOT the top-level golden floor", async () => {
    // Top-level golden scenario that PASSES; a migration scenario that FAILS. The flag must select the
    // migration corpus so the result reflects the migration scenario (the flag CHANGES behavior).
    await writeEval(dir, "golden.json", { name: "g", assert: [{ kind: "yaml-has-key", key: "plugins" }] });
    await writeMigrationEval(dir, "parity.json", {
      name: "migrated-content-present",
      assert: [{ kind: "file-exists", path: "content/migrated/blog.md" }],
    });

    // Plain `0 eval` runs the golden floor (the migration subdir is ignored, no extension) → passes.
    const golden = await runEvalCmd(makeCtx(dir), { migration: false });
    expect(golden.ok).toBe(true);
    expect((golden.output as { corpus: string; total: number })).toMatchObject({ corpus: "golden", total: 1 });

    // `0 eval --migration` runs the migration corpus → the parity scenario fails (no migrated file yet).
    const migration = await runEvalCmd(makeCtx(dir), { migration: true });
    expect(migration.ok).toBe(false);
    expect((migration.output as { corpus: string; migration: boolean; total: number })).toMatchObject({
      corpus: "migration",
      migration: true,
      total: 1,
    });
  });

  it("--migration passes once the migrated content the parity scenario asserts exists", async () => {
    await fs.mkdir(path.join(dir, "content", "migrated"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "migrated", "blog.md"), "# Blog\nmigrated", "utf8");
    await writeMigrationEval(dir, "parity.json", {
      name: "migrated-content-present",
      assert: [
        { kind: "file-exists", path: "content/migrated/blog.md" },
        { kind: "file-contains", path: "content/migrated/blog.md", text: "migrated" },
      ],
    });
    const res = await runEvalCmd(makeCtx(dir), { migration: true });
    expect(res.ok).toBe(true);
    expect((res.output as { corpus: string; passed: number })).toMatchObject({ corpus: "migration", passed: 1 });
  });

  it("an empty migration corpus is a vacuous pass (0/0) — a fresh repo's --migration is green", async () => {
    const report = await runEvals(dir, "migration");
    expect(report).toMatchObject({ passed: 0, total: 0, ok: true });
    expect(report.parity).toBeUndefined(); // no parity corpus authored ⇒ no parity layer.
  });
});

/** Write a parity manifest under `.ever/evals/migration/parity/` (the §24.2 content-parity corpus). */
async function writeParityManifest(dir: string, file: string, manifest: unknown): Promise<void> {
  const pdir = path.join(dir, MIGRATION_PARITY_DIR);
  await fs.mkdir(pdir, { recursive: true });
  await fs.writeFile(path.join(pdir, file), JSON.stringify(manifest), "utf8");
}

describe("0 eval --migration — the REAL §24.2 content-parity benchmark (R15, FR-017/020)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("runMigrationParity is null when no parity corpus is authored (file-presence only)", async () => {
    expect(await runMigrationParity(dir)).toBeNull();
  });

  it("scores a FAITHFUL migrated route at parity 1.0 and PASSES the bar (inline origin/ever)", async () => {
    await writeParityManifest(dir, "home.json", {
      route: "/",
      origin: "<h1>Acme</h1><p>3 open roles in engineering</p>",
      ever: "<header><h1>Acme</h1></header><section>3 open roles in engineering</section>",
    });
    const report = await runMigrationParity(dir);
    expect(report).not.toBeNull();
    expect(report!.pass).toBe(true);
    expect(report!.result.routes).toHaveLength(1);
    expect(report!.result.routes[0]!.route).toBe("/");
    expect(report!.result.routes[0]!.parity.score).toBe(1);
    expect(report!.result.routes[0]!.parity.method).toBe("content-diff+coverage");
  });

  it("FAILS the gate when a migrated route DROPS facts the original showed (a sub-bar route)", async () => {
    await writeParityManifest(dir, "careers.json", {
      route: "/careers",
      origin: "Senior Engineer, Staff Designer, Product Manager, and Data Scientist roles are open now",
      ever: "Senior Engineer role", // drops most of the original's facts → parity below the bar
    });
    const report = await runMigrationParity(dir);
    expect(report!.pass).toBe(false);
    expect(report!.result.routes[0]!.parity.score).toBeLessThan(report!.bar);
  });

  it("reads origin/ever from repo FILES when the manifest references them (originFile/everFile)", async () => {
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "golden-original.html"), "<p>pricing is $29 per seat</p>", "utf8");
    await fs.writeFile(path.join(dir, "content", "pricing.md"), "pricing is $29 per seat", "utf8");
    await writeParityManifest(dir, "pricing.json", {
      route: "/pricing",
      originFile: "golden-original.html",
      everFile: "content/pricing.md",
    });
    const report = await runMigrationParity(dir);
    expect(report!.result.routes[0]!.parity.score).toBe(1); // same facts across the two files
    expect(report!.pass).toBe(true);
  });

  it("0 eval --migration folds the parity gate into `ok` and surfaces the scores in the report", async () => {
    // A passing file-presence scenario + a FAILING parity route → the overall report is NOT ok (the
    // parity bar is ANDed into `ok`), and the per-route parity scores are carried on `report.parity`.
    await writeMigrationEval(dir, "presence.json", {
      name: "yaml-ok",
      assert: [{ kind: "yaml-has-key", key: "plugins" }],
    });
    await writeParityManifest(dir, "bad.json", {
      route: "/blog",
      origin: "ten distinct facts alpha beta gamma delta epsilon zeta eta theta iota kappa",
      ever: "alpha", // far below the bar
    });
    const report = await runEvals(dir, "migration");
    expect(report.passed).toBe(1); // the file-presence scenario passed…
    expect(report.total).toBe(1);
    expect(report.parity).toBeDefined();
    expect(report.parity!.pass).toBe(false); // …but the parity route failed…
    expect(report.ok).toBe(false); // …so the rolled-up gate is RED (FR-017 gates CI).
    expect(report.parity!.result.routes[0]!.route).toBe("/blog");
  });

  it("a per-manifest parityBar override gates that route on its own bar", async () => {
    await writeParityManifest(dir, "lenient.json", {
      route: "/search",
      origin: "many search facts a b c d e f g h",
      ever: "search facts a b", // partial coverage
      parityBar: 0.1, // a deliberately lenient owner-set bar for this hard-to-match route
    });
    const report = await runMigrationParity(dir);
    expect(report!.pass).toBe(true); // clears its own lenient bar even though parity is modest
    expect(report!.result.routes[0]!.parity.score).toBeGreaterThan(0.1);
    expect(report!.result.routes[0]!.parity.score).toBeLessThan(0.95);
  });
});
