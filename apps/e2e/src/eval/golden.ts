/**
 * @ever-zero/eval (co-located in apps/e2e) — the GOLDEN-snapshot store + diff (R8; FR-004, NFR-001).
 *
 * FR-004 wants PINNED golden projections, diffed against the current render, REPORTED but NEVER
 * auto-blocking — the reviewer decides whether a diff is an improvement or a regression (the golden's
 * `verdict` is reviewer-set, render-eval.contract.ts GoldenDiff). This is the §017 `EvalFlags.
 * updateGolden` flag's missing body: a normal run diffs, `--update-golden` re-pins.
 *
 * The store lives under `.ever/evals/golden/` in the data repo (DATA, never code — Principle 1), keyed
 * by `(case, dataVersion, seed)` so a pin is tied to the exact content + seed it was captured for. A
 * data-version change naturally yields a NEW key (no false "regression" when the facts legitimately
 * moved); a same-key projection change is a real diff the reviewer should look at.
 *
 * Determinism (NFR-001): the projection is the deterministic kit-html output the harness already
 * produced, so a re-pin of an unchanged repo is byte-identical and the diff is empty.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";

/** The golden store root, relative to the data repo (a sibling of the render corpus). */
export const GOLDEN_DIR = path.join(".ever", "evals", "golden");

/** The pinnable identity of a golden snapshot (render-eval.contract.ts: intent + dataVersion + seed). */
export interface GoldenKey {
  /** the case id (the resolved-intent stand-in for the corpus). */
  readonly case: string;
  /** the content hash the grounding snapshot resolved to (so a fact change re-keys, not regresses). */
  readonly dataVersion: string;
  /** the pinnable seed (variance control). */
  readonly seed: string;
}

/** The advisory diff between the current projection and its pinned golden (FR-004 — never blocks). */
export interface GoldenDiff {
  /** the case id. */
  readonly case: string;
  /** false when there is no pin yet (the first run records one) OR the projection is byte-identical. */
  readonly changed: boolean;
  /** true when no golden existed before this run (so the reviewer knows it is a fresh pin, not a drift). */
  readonly firstSeen: boolean;
  /** a unified-ish line diff (empty when unchanged); informative only — a REVIEWER sets the verdict. */
  readonly diff: string;
  /** the reviewer's call — always "unreviewed" from the harness; a human flips it (GoldenDiff.verdict). */
  readonly verdict: "improvement" | "regression" | "unreviewed";
}

/** Sanitize a key component into a safe filename fragment. */
function safe(part: string): string {
  return part.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "_";
}

/** The on-disk path a golden snapshot is pinned at, under `<cwd>/.ever/evals/golden/`. */
export function goldenPath(cwd: string, key: GoldenKey, dir: string = GOLDEN_DIR): string {
  const file = `${safe(key.case)}__${safe(key.dataVersion)}__${safe(key.seed)}.html`;
  return path.join(cwd, dir, file);
}

/** Read the pinned golden projection for a key, or `undefined` when none is pinned yet. */
export async function readGolden(
  cwd: string,
  key: GoldenKey,
  dir: string = GOLDEN_DIR,
): Promise<string | undefined> {
  try {
    return await fs.readFile(goldenPath(cwd, key, dir), "utf8");
  } catch {
    return undefined;
  }
}

/** Pin (or re-pin) the golden projection for a key. Used by `--update-golden`. */
export async function writeGolden(
  cwd: string,
  key: GoldenKey,
  projection: string,
  dir: string = GOLDEN_DIR,
): Promise<string> {
  const target = goldenPath(cwd, key, dir);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, projection, "utf8");
  return path.relative(cwd, target).replace(/\\/g, "/");
}

/**
 * A minimal line-level diff (added `+` / removed `-` lines) between two strings. NOT a full Myers diff
 * — it is informative output for a reviewer, so a readable line-set delta suffices (no dependency). For
 * a byte-identical pair it returns "".
 */
export function lineDiff(before: string, after: string): string {
  if (before === after) return "";
  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");
  const beforeSet = new Set(beforeLines);
  const afterSet = new Set(afterLines);
  const out: string[] = [];
  for (const line of beforeLines) {
    if (!afterSet.has(line)) out.push(`- ${line}`);
  }
  for (const line of afterLines) {
    if (!beforeSet.has(line)) out.push(`+ ${line}`);
  }
  return out.join("\n");
}

/**
 * Diff a freshly rendered projection against its pinned golden (ADVISORY — FR-004). When `update` is
 * set, the pin is (re)written and the result reports the new pin as unchanged. When no pin exists, the
 * pin is recorded (so the next run can diff) and the result is `firstSeen` (never a regression). An
 * existing pin that differs yields a non-empty `diff` the reviewer inspects — but the gate is NEVER
 * flipped by it (this function returns a report, not a pass/fail).
 *
 * @param cwd        the data repo the golden store lives in
 * @param key        the `(case, dataVersion, seed)` identity
 * @param projection the current deterministic projection to diff/pin
 * @param update     re-pin instead of diff (the `--update-golden` lever)
 * @param dir        override the golden subdir (default {@link GOLDEN_DIR})
 */
export async function diffGolden(
  cwd: string,
  key: GoldenKey,
  projection: string,
  update = false,
  dir: string = GOLDEN_DIR,
): Promise<GoldenDiff> {
  const existing = await readGolden(cwd, key, dir);

  if (update) {
    await writeGolden(cwd, key, projection, dir);
    return { case: key.case, changed: false, firstSeen: existing === undefined, diff: "", verdict: "unreviewed" };
  }

  if (existing === undefined) {
    // No pin yet — record one so future runs can diff, and report it as a fresh capture (not a drift).
    await writeGolden(cwd, key, projection, dir);
    return { case: key.case, changed: false, firstSeen: true, diff: "", verdict: "unreviewed" };
  }

  const diff = lineDiff(existing, projection);
  return {
    case: key.case,
    changed: diff.length > 0,
    firstSeen: false,
    diff,
    // The harness NEVER decides improvement-vs-regression — a reviewer does (FR-004). Always advisory.
    verdict: "unreviewed",
  };
}
