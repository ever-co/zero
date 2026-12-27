/**
 * R8 · golden-snapshot store + diff — pinned projections, advisory diff, NEVER auto-blocking.
 * 017-eval-harnesses FR-004, NFR-001 · the `EvalFlags.updateGolden` flag's missing body.
 *
 * Proves the FR-004 contract with the REAL harness (not a mock): pin a render-eval projection, mutate
 * the underlying fact, re-run → a non-empty diff is REPORTED, but the gate still passes (informative
 * only — a reviewer sets improvement-vs-regression, never the harness). Creds-free + deterministic: a
 * re-pin of an unchanged repo is byte-identical (empty diff).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

import { runRenderEval } from "../src/eval/harness.js";
import {
  diffGolden,
  lineDiff,
  goldenPath,
  readGolden,
  GOLDEN_DIR,
  RENDER_EVALS_DIR,
} from "../src/eval/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(HERE, "..", "fixtures", "acme-careers");

async function copyTree(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

async function writeCase(repo: string, id: string, body: unknown): Promise<void> {
  const dir = path.join(repo, RENDER_EVALS_DIR);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(body, null, 2), "utf8");
}

describe("R8 · golden-snapshot store (unit — pure, no runtime)", () => {
  let repo: string;
  beforeEach(async () => {
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-golden-"));
  });
  afterEach(async () => {
    await fs.rm(repo, { recursive: true, force: true });
  });

  it("lineDiff is empty for identical input and reports +/- lines for a change", () => {
    expect(lineDiff("a\nb\nc", "a\nb\nc")).toBe("");
    const d = lineDiff("a\nb\nc", "a\nX\nc");
    expect(d).toContain("- b");
    expect(d).toContain("+ X");
  });

  it("first run PINS (firstSeen, no diff); an unchanged re-run diffs empty; a changed projection reports a diff", async () => {
    const key = { case: "k", dataVersion: "v1", seed: "0" };

    // 1) First run: no pin yet → records one, firstSeen, never a regression.
    const first = await diffGolden(repo, key, "<p>hello</p>");
    expect(first.firstSeen).toBe(true);
    expect(first.changed).toBe(false);
    expect(await readGolden(repo, key)).toBe("<p>hello</p>");

    // 2) Re-run, SAME projection → byte-identical, empty diff, not firstSeen.
    const same = await diffGolden(repo, key, "<p>hello</p>");
    expect(same.firstSeen).toBe(false);
    expect(same.changed).toBe(false);
    expect(same.diff).toBe("");

    // 3) Re-run, CHANGED projection → a non-empty diff, ADVISORY (verdict stays reviewer-set).
    const changed = await diffGolden(repo, key, "<p>HELLO WORLD</p>");
    expect(changed.changed).toBe(true);
    expect(changed.diff).toContain("- <p>hello</p>");
    expect(changed.diff).toContain("+ <p>HELLO WORLD</p>");
    expect(changed.verdict).toBe("unreviewed"); // the harness NEVER decides; a reviewer does
  });

  it("--update-golden RE-PINS: a changed projection becomes the new golden (changed:false after)", async () => {
    const key = { case: "k", dataVersion: "v1", seed: "0" };
    await diffGolden(repo, key, "<p>old</p>");
    const repin = await diffGolden(repo, key, "<p>new</p>", true /* update */);
    expect(repin.changed).toBe(false);
    expect(await readGolden(repo, key)).toBe("<p>new</p>");
  });

  it("a dataVersion change RE-KEYS (a new pin, not a regression on the old key)", async () => {
    await diffGolden(repo, { case: "k", dataVersion: "v1", seed: "0" }, "<p>v1</p>");
    const v2 = await diffGolden(repo, { case: "k", dataVersion: "v2", seed: "0" }, "<p>v2</p>");
    expect(v2.firstSeen).toBe(true); // a different content hash is a fresh capture, never a drift
    expect(goldenPath(repo, { case: "k", dataVersion: "v1", seed: "0" })).not.toBe(
      goldenPath(repo, { case: "k", dataVersion: "v2", seed: "0" }),
    );
  });
});

describe("R8 · golden diff through the REAL harness (creds-free)", () => {
  let repo: string;
  let groundedUri: string;

  beforeEach(async () => {
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-golden-e2e-"));
    await copyTree(FIXTURE, repo);
    const refs = await localDataRepoGrounding({ root: repo }).retrieve("/careers/staff-eng");
    groundedUri = refs.map((r) => r.uri).find((u): u is string => typeof u === "string")!;
  });
  afterEach(async () => {
    await fs.rm(repo, { recursive: true, force: true });
  });

  it("pins on first run, then a HEADING change reports an advisory diff — the gate still PASSES (FR-004)", async () => {
    await writeCase(repo, "careers", {
      route: "/careers/staff-eng",
      query: "/careers/staff-eng",
      heading: "Staff Engineer",
      claims: [{ text: "Lead the platform team.", cites: groundedUri }],
    });

    // First golden run: pins the projection (firstSeen), passes.
    const firstRun = await runRenderEval({ cwd: repo, fixture: "fixture://acme" }, { golden: "diff" });
    expect(firstRun.pass).toBe(true);
    const first = firstRun.cases[0]!;
    expect(first.golden?.firstSeen).toBe(true);
    expect(first.golden?.changed).toBe(false);
    // A pin landed on disk under the golden dir.
    const pin = goldenPath(repo, { case: "careers", dataVersion: first.dataVersion, seed: "0" });
    expect(pin).toContain(path.join(GOLDEN_DIR));
    await expect(fs.access(pin)).resolves.toBeUndefined();

    // Mutate the projection (change the rendered heading) WITHOUT changing the grounded fact, so the
    // golden key (dataVersion) is stable and the diff is a real same-key change.
    await writeCase(repo, "careers", {
      route: "/careers/staff-eng",
      query: "/careers/staff-eng",
      heading: "Principal Engineer", // ← changed heading → different projection
      claims: [{ text: "Lead the platform team.", cites: groundedUri }],
    });

    const secondRun = await runRenderEval({ cwd: repo, fixture: "fixture://acme" }, { golden: "diff" });
    const second = secondRun.cases[0]!;
    // The diff is REPORTED (the heading changed)…
    expect(second.golden?.changed).toBe(true);
    expect(second.golden?.diff).toContain("Principal Engineer");
    expect(second.golden?.verdict).toBe("unreviewed");
    // …but it is INFORMATIVE ONLY: the gate + faithfulness still pass, so the case still passes (FR-004,
    // golden never auto-blocks).
    expect(second.gate.pass).toBe(true);
    expect(second.faithfulness.score).toBe(1);
    expect(second.pass).toBe(true);
    expect(secondRun.pass).toBe(true);
  });
});
