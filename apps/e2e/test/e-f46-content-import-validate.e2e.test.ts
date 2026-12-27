/**
 * E-F46 · WHOLE-PRODUCT e2e: the SPAWNED `0 content` BULK-IMPORT → committed `content/` → read-only
 * SCHEMA-VALIDATE gate, driven through the shipped `0` binary as a child process (FR-009, Principle 1).
 *
 * `0 content` is a genuinely UNCOVERED end-user flow: every existing suite touches the teaching verbs
 * (`fact`/`correct`/…) or the build/serve/deploy legs, but NOTHING drives the non-interactive bulk DATA
 * import + the schema validation gate the way an operator runs them — as separate `0` invocations whose
 * argv routes through oclif, prints a machine-readable JSON envelope, and exits with a status code.
 * This suite is that missing leg. It SPAWNS the EXACT shipped `0` entry (`apps/cli/dist/bin/run.js`, the
 * `bin["0"]` from `ever-zero-cli`) — the way an operator runs it — across separate invocations in a fresh
 * temp data repo:
 *
 *   1. `0 init`                  — a REAL data repo in place (ever.yml + .ever/).
 *   2. hand-authored sources     — a `data/` dir carrying ONE record file per supported format: a CSV
 *                                  with two rows, a JSON object, a YAML doc with a `body`, and a raw
 *                                  markdown file (the four `formatFor` branches in `content-ops.ts`).
 *   3. `0 content import ./data` — the BULK import: every importable file under `data/` is lowered to a
 *                                  FACT path under `content/` (csv → one markdown record per row, json/
 *                                  yaml object → a markdown record with frontmatter, markdown → verbatim)
 *                                  and committed as ONE reviewable DATA diff through the Git data-plane.
 *                                  We assert the REAL commit sha, the deterministic imported set + its
 *                                  per-record provenance (`source`/`format`), and the on-disk content
 *                                  bytes (frontmatter keys + the body), proving DATA → committed-repo.
 *   4. `0 content validate`      — the READ-ONLY schema gate over `content/`: a well-formed repo is a
 *                                  clean pass (exit 0, `mutated:false`), and the validate pass MUST NOT
 *                                  have mutated the repo (the git HEAD is unchanged after it).
 *   5. malformed record + revalidate — a broken JSON record under `content/` makes `0 content validate`
 *                                  exit NON-ZERO (1) with a STRUCTURED per-file error and STILL
 *                                  `mutated:false` — the gate fails CI without ever touching the repo.
 *   6. `0 content import <missing>` — a missing/empty source imports nothing (empty set, NO commit) and
 *                                  a missing-target invocation is a typed usage failure (exit 2), never a
 *                                  fabricated artifact (Principle 5).
 *
 * CREDS-FREE BY DESIGN: the child env forces the offline floor (`EVER_AGENT_OFFLINE=1`) and strips any
 * ambient gateway key. `0 content` is purely local fs + Node + the local isomorphic-git data-plane — no
 * model, no network, no credential (Principle 4). Every assertion is on REAL spawned stdout, REAL files
 * on disk, and the REAL commit the import landed.
 *
 * INVARIANT pinned (Principle 1): every imported path is a `content/*` FACT path — `0 content` writes
 * DATA, never code. The import envelope reports the produced FACT paths; we assert they are all under
 * `content/` (no `.ts`, never under `.ever/`).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// A require rooted in THIS test file so package resolution walks up from apps/e2e (where the workspace
// symlinks + the hoisted root node_modules both live). `_resolver.cjs` need not exist — createRequire
// only uses the path to seed resolution (the same trick e-f5 / e-f44 use).
const require = createRequire(pathToFileURL(path.join(HERE, "_resolver.cjs")).href);

/** Resolve the repo's own `tsx` CLI entry from node_modules (so workspace `.ts` exports load). */
function resolveTsxCli(): string {
  const pkgPath = require.resolve("tsx/package.json");
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : bin?.["tsx"];
  if (!rel) throw new Error("could not read tsx bin from its package.json");
  const cli = path.join(path.dirname(pkgPath), rel);
  if (!existsSync(cli)) throw new Error(`resolved tsx CLI does not exist: ${cli}`);
  return cli;
}

/** Resolve the SHIPPED `0` entry: `ever-zero-cli`'s `bin["0"]` (./dist/bin/run.js), derived from the manifest. */
function resolveZeroBin(): string {
  const main = require.resolve("ever-zero-cli"); // .../apps/cli/src/index.ts (dev exports condition)
  let dir = path.dirname(main);
  let root: string | null = null;
  for (;;) {
    const pj = path.join(dir, "package.json");
    if (existsSync(pj)) {
      try {
        if ((JSON.parse(readFileSync(pj, "utf8")) as { name?: string }).name === "ever-zero-cli") {
          root = dir;
          break;
        }
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (root === null) throw new Error("could not locate the ever-zero-cli package root from its main entry");
  const pj = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
    bin?: string | Record<string, string>;
  };
  const rel = typeof pj.bin === "string" ? pj.bin : pj.bin?.["0"];
  if (!rel) throw new Error("ever-zero-cli package.json has no bin['0']");
  return path.join(root, rel);
}

const TSX_CLI = resolveTsxCli();
const ZERO_BIN = resolveZeroBin();

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Spawn the real `0` binary through the tsx loader in `cwd`, creds-free + offline. Bounded by timeout. */
function runZero(args: readonly string[], cwd: string, timeoutMs = 80_000): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, ZERO_BIN, ...args], {
      cwd,
      env: {
        ...process.env,
        EVER_AGENT_OFFLINE: "1",
        AI_GATEWAY_API_KEY: "",
        CI: "1",
        FORCE_COLOR: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`\`0 ${args.join(" ")}\` timed out after ${timeoutMs}ms\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Parse the LAST JSON line a verb prints as its machine-readable result envelope. */
function lastJson(out: string): { ok: boolean; exitCode: number; output: any; commit?: string } {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{") && l.endsWith("}"));
  const line = lines.at(-1);
  if (line === undefined) throw new Error(`no JSON result line in stdout:\n${out}`);
  return JSON.parse(line) as { ok: boolean; exitCode: number; output: any; commit?: string };
}

/** Read the current git HEAD sha from the data repo's local isomorphic-git refs (no spawn needed). */
async function headSha(repo: string): Promise<string> {
  // The teaching data-plane is a real git repo; HEAD points at refs/heads/<branch>. Read it directly.
  const headRef = (await fs.readFile(path.join(repo, ".git", "HEAD"), "utf8")).trim();
  const m = /^ref:\s*(.+)$/.exec(headRef);
  if (m) return (await fs.readFile(path.join(repo, ".git", m[1]!.trim()), "utf8")).trim();
  return headRef; // detached HEAD (a bare sha)
}

/** The shape of one imported record the `0 content import` JSON envelope reports. */
interface ImportedRecord {
  path: string;
  source: string;
  format: "markdown" | "yaml" | "json" | "csv-row";
}

describe("E-F46 · spawned `0 content` bulk-import → committed content/ → read-only validate gate", () => {
  let repo: string;
  let importOut: {
    phase: string;
    action: string;
    target: string;
    imported: ImportedRecord[];
    files: string[];
    count: number;
  };
  let importCommit: string;

  beforeAll(async () => {
    if (!existsSync(ZERO_BIN)) {
      throw new Error(
        `the \`0\` dist entry is missing: ${ZERO_BIN}\nRun \`pnpm build\` before this e2e (turbo's \`test\` depends on \`^build\`).`,
      );
    }
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef46-"));

    // 1 · `0 init` — a real data repo in place.
    const init = await runZero(["init"], repo);
    expect(init.code, init.stderr).toBe(0);
    expect(lastJson(init.stdout).ok).toBe(true);

    // 2 · One source file per supported format under data/ (the four `formatFor` branches).
    const data = path.join(repo, "data");
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(
      path.join(data, "jobs.csv"),
      "title,team,location\nRobotics Engineer,robotics,remote\nML Researcher,ml,nyc\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(data, "role.json"),
      JSON.stringify({ title: "Solutions Architect", team: "sa", slug: "solutions-architect" }),
      "utf8",
    );
    await fs.writeFile(
      path.join(data, "guide.yaml"),
      "title: Field Guide\nslug: field-guide\nbody: How we work.\n",
      "utf8",
    );
    await fs.writeFile(path.join(data, "handbook.md"), "# Handbook\nWelcome to the company.\n", "utf8");

    // 3 · `0 content import ./data` — the bulk import committed as ONE reviewable DATA diff.
    const imp = await runZero(["content", "import", "./data"], repo);
    expect(imp.code, imp.stderr).toBe(0);
    const res = lastJson(imp.stdout);
    expect(res.ok).toBe(true);
    importOut = res.output;
    importCommit = res.commit ?? "";
  }, 600_000);

  afterAll(async () => {
    if (repo) await fs.rm(repo, { recursive: true, force: true });
  });

  it("bulk-imports every supported format into content/ and lands them as ONE real DATA commit", () => {
    expect(importOut.phase).toBe("content");
    expect(importOut.action).toBe("import");
    // A real 40-hex commit sha landed the import on the local git data-plane (DATA → committed repo).
    expect(importCommit).toMatch(/^[0-9a-f]{40}$/);

    // The deterministic imported set (sorted by content path) — csv → one record PER ROW, json/yaml/md
    // → one record each: 2 (csv) + 1 (json) + 1 (yaml) + 1 (md) = 5 records.
    expect(importOut.count).toBe(5);
    expect(importOut.files).toHaveLength(5);
    const byPath = new Map(importOut.imported.map((r) => [r.path, r] as const));
    expect([...byPath.keys()].sort()).toEqual([
      "content/field-guide.md",
      "content/handbook.md",
      "content/ml-researcher.md",
      "content/robotics-engineer.md",
      "content/solutions-architect.md",
    ]);

    // INVARIANT (Principle 1): every imported path is a `content/*` FACT path — DATA, never code.
    for (const f of importOut.files) {
      const norm = f.replace(/\\/g, "/");
      expect(norm.startsWith("content/")).toBe(true);
      expect(norm.endsWith(".ts")).toBe(false);
      expect(norm.startsWith(".ever/")).toBe(false);
    }

    // Per-record PROVENANCE: each imported record names the REAL source file + its detected format.
    expect(byPath.get("content/robotics-engineer.md")).toMatchObject({ source: "data/jobs.csv", format: "csv-row" });
    expect(byPath.get("content/ml-researcher.md")).toMatchObject({ source: "data/jobs.csv", format: "csv-row" });
    expect(byPath.get("content/solutions-architect.md")).toMatchObject({ source: "data/role.json", format: "json" });
    expect(byPath.get("content/field-guide.md")).toMatchObject({ source: "data/guide.yaml", format: "yaml" });
    expect(byPath.get("content/handbook.md")).toMatchObject({ source: "data/handbook.md", format: "markdown" });
  });

  it("the imported content bytes on disk carry the lowered frontmatter + body (real data → file)", async () => {
    // csv row → a markdown record whose frontmatter columns are the header keys (no body).
    const robotics = await fs.readFile(path.join(repo, "content", "robotics-engineer.md"), "utf8");
    expect(robotics).toContain("title: Robotics Engineer");
    expect(robotics).toContain("team: robotics");
    expect(robotics).toContain("location: remote");

    // json object → frontmatter from the object keys (the `body`/`content` keys are NOT emitted as keys).
    const sa = await fs.readFile(path.join(repo, "content", "solutions-architect.md"), "utf8");
    expect(sa).toContain("title: Solutions Architect");
    expect(sa).toContain("slug: solutions-architect");

    // yaml object with a `body` → frontmatter keys + the body text below the closing `---` (body is NOT
    // duplicated as a frontmatter key — the `recordToMarkdown` body extraction).
    const guide = await fs.readFile(path.join(repo, "content", "field-guide.md"), "utf8");
    expect(guide).toContain("title: Field Guide");
    expect(guide).toContain("slug: field-guide");
    expect(guide).toMatch(/---[\s\S]*How we work\./);
    expect(guide).not.toMatch(/^body:/m); // the body became the document body, not a frontmatter key

    // raw markdown → imported verbatim.
    const handbook = await fs.readFile(path.join(repo, "content", "handbook.md"), "utf8");
    expect(handbook).toBe("# Handbook\nWelcome to the company.\n");
  });

  it("`0 content validate` is a CLEAN pass over the well-formed repo and MUTATES nothing", async () => {
    const before = await headSha(repo);
    const v = await runZero(["content", "validate"], repo);
    expect(v.code, v.stderr).toBe(0);
    const res = lastJson(v.stdout);
    expect(res.ok).toBe(true);
    expect(res.output.phase).toBe("content");
    expect(res.output.action).toBe("validate");
    // It checked exactly the five imported records and found zero schema errors.
    expect(res.output.checked).toBe(5);
    expect(res.output.errors).toEqual([]);
    // INVARIANT (Principle 5): validate is READ-ONLY — `mutated:false` AND the git HEAD is unchanged.
    expect(res.output.mutated).toBe(false);
    expect(await headSha(repo)).toBe(before);
  }, 90_000);

  it("a malformed content record makes `0 content validate` exit NON-ZERO with a structured per-file error (still read-only)", async () => {
    // Drop a syntactically broken JSON record straight into content/ (an operator hand-edit / a bad
    // upstream import). The read-only validate gate must catch it and FAIL CI without touching the repo.
    const before = await headSha(repo);
    await fs.writeFile(path.join(repo, "content", "broken.json"), '{ "title": "broken", oops }', "utf8");

    const v = await runZero(["content", "validate"], repo);
    // The gate exits 1 (a schema error gates CI) — NOT 0, NOT a crash.
    expect(v.code).toBe(1);
    const res = lastJson(v.stdout);
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
    expect(res.output.checked).toBe(6); // the five good records + the one broken file
    // The structured error names the offending file + an actionable "not valid JSON" message.
    expect(res.output.errors).toHaveLength(1);
    expect(res.output.errors[0].path).toBe("content/broken.json");
    expect(String(res.output.errors[0].message)).toMatch(/not valid JSON/);
    // INVARIANT (Principle 5): even on a FAILED validate, the repo is untouched (no auto-fix, no commit).
    expect(res.output.mutated).toBe(false);
    expect(await headSha(repo)).toBe(before);

    // Clean up the broken file so it does not leak into the missing-source test below.
    await fs.rm(path.join(repo, "content", "broken.json"));
  }, 90_000);

  it("an empty/absent source imports nothing (NO commit) and a missing target is a typed usage failure", async () => {
    const before = await headSha(repo);

    // An absent source path → nothing importable → an empty result with NO new commit (creds-free,
    // the as-built behavior: a non-existent/empty source is a vacuous import, not an error).
    const empty = await runZero(["content", "import", "./does-not-exist"], repo);
    expect(empty.code, empty.stderr).toBe(0);
    const emptyRes = lastJson(empty.stdout);
    expect(emptyRes.ok).toBe(true);
    expect(emptyRes.output.count).toBe(0);
    expect(emptyRes.output.files).toEqual([]);
    // No commit field on an empty import (nothing was committed) — the repo HEAD is unchanged.
    expect(emptyRes.commit ?? "").toBe("");
    expect(await headSha(repo)).toBe(before);

    // A `0 content import` with NO target is a typed usage failure (exit 2) — never a fabricated import.
    const noTarget = await runZero(["content", "import"], repo);
    expect(noTarget.code).toBe(2);
    const ntRes = lastJson(noTarget.stdout);
    expect(ntRes.ok).toBe(false);
    expect(ntRes.exitCode).toBe(2);
    expect(ntRes.output.error).toBe("missing-source");
    // The failure left the repo untouched.
    expect(await headSha(repo)).toBe(before);
  }, 120_000);
});
