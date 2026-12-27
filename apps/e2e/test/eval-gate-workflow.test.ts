/**
 * R6 · FR-007 / FR-016 (017) — the `eval.yml` CI gate that wires the trajectory + render + migration
 * evals into a promotion-blocking job. Before R6 `.github/workflows/` had ci/release/docs workflows but
 * NO eval gate: the exit-code contract the harnesses carry (`apps/e2e/src/cli.ts` `e2eRun`/`evalRun`
 * return non-zero on a budget breach / render-eval-handoff failure / sub-bar parity / below-threshold
 * corpus) was implemented + tested but never MOUNTED in CI, so "runs in CI and blocks promotion" was
 * unmet at the CI layer.
 *
 * This test verifies the WIRING is real + correct (so it cannot silently rot): the workflow exists, is
 * valid, runs on the promotion branches + PRs scoped to the eval change surface, and invokes the exact
 * package `eval:gate` scripts that carry the gate semantics (which `eval-gate.run.test`'s sibling unit
 * legs + the harness tests already prove exit non-zero on a real regression). The live-judge legs are
 * gated so they never block (FR-006). Pure + creds-free: it only reads files already on disk.
 */

import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

/** Walk up from this test file until the repo root (the dir holding `.github/workflows/eval.yml`). */
function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 9; i++) {
    if (existsSync(join(dir, ".github", "workflows", "eval.yml"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error("could not locate repo root (.github/workflows/eval.yml) from the test file");
}

const ROOT = repoRoot();

/** Read + parse a package.json under the repo root. */
function readPkg(rel: string): { scripts?: Record<string, string> } {
  return JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as { scripts?: Record<string, string> };
}

interface WorkflowStep {
  readonly name?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
  readonly if?: string;
}
interface WorkflowJob {
  readonly steps: readonly WorkflowStep[];
  readonly if?: string;
}
interface Workflow {
  readonly name: string;
  // `on` is parsed as the key `on` (YAML 1.1's `true` alias does not apply with the `yaml` package).
  readonly on: Record<string, { branches?: string[]; paths?: string[] }>;
  readonly jobs: Record<string, WorkflowJob>;
  readonly concurrency?: { group?: string; "cancel-in-progress"?: boolean };
}

function loadWorkflow(): Workflow {
  return parseYaml(readFileSync(join(ROOT, ".github", "workflows", "eval.yml"), "utf8")) as Workflow;
}

describe("R6 · eval.yml CI gate wiring (FR-007/FR-016)", () => {
  it("the workflow exists and is valid YAML named 'Eval gate'", () => {
    const wf = loadWorkflow();
    expect(wf.name).toBe("Eval gate");
    expect(wf.jobs).toBeTruthy();
  });

  it("runs on PRs AND on pushes to the promotion branches develop/stage/main", () => {
    const wf = loadWorkflow();
    expect(Object.keys(wf.on)).toEqual(expect.arrayContaining(["pull_request", "push"]));
    // The promotion cascade is develop → stage → main; the gate must block each (RULES.md).
    expect(wf.on.push?.branches).toEqual(expect.arrayContaining(["develop", "stage", "main"]));
  });

  it("scopes to the eval change surface so unrelated docs/site edits do not pay for the corpus run", () => {
    const wf = loadWorkflow();
    const prPaths = wf.on.pull_request?.paths ?? [];
    // The surface that can move an eval verdict: the CLI, the harness, the framework packages, and the
    // eval corpus under .ever/. (A docs-only change must NOT trigger the gate.)
    expect(prPaths).toEqual(expect.arrayContaining(["apps/cli/**", "apps/e2e/**", "packages/**"]));
  });

  it("the DETERMINISTIC job invokes BOTH package eval:gate scripts (the gate exit-code contract)", () => {
    const wf = loadWorkflow();
    const det = wf.jobs.deterministic;
    expect(det).toBeTruthy();
    const runs = det!.steps.map((s) => s.run ?? "").join("\n");
    // The trajectory + render + migration-parity gate (apps/e2e) AND the migration-parity + budget gate
    // (apps/cli) — a non-zero exit from either FAILS the job → blocks promotion.
    expect(runs).toContain("pnpm --filter e2e run eval:gate");
    expect(runs).toContain("pnpm --filter ever-zero-cli run eval:gate");
    // It builds first (the harnesses consume the built runtime/self-building packages).
    expect(runs).toContain("pnpm build");
  });

  it("the deterministic job has NO secret env — it is creds-free and ALWAYS runs (gates every PR)", () => {
    const wf = loadWorkflow();
    const det = wf.jobs.deterministic!;
    // No step in the deterministic job references a secret env var (it must run on forks / no-secret repos).
    for (const step of det.steps) {
      const envVals = Object.values(step.env ?? {});
      expect(envVals.some((v) => v.includes("secrets."))).toBe(false);
    }
    expect(det.if).toBeUndefined(); // unconditional — the deterministic gate always runs.
  });

  it("the LIVE-judge job is gated and never blocks: it runs only on push, surfaces the key, and drives the real judge", () => {
    const wf = loadWorkflow();
    const live = wf.jobs["live-judge"];
    expect(live).toBeTruthy();
    // Gated to push (not untrusted PRs); the live legs skip cleanly when the key is absent (hasCred=false)
    // and the judge is advisory — it never changes the gate verdict (FR-006).
    expect(live!.if).toContain("push");
    const liveStep = live!.steps.find((s) => (s.run ?? "").includes("eval:gate:live"));
    expect(liveStep).toBeTruthy();
    expect(liveStep?.env?.AI_GATEWAY_API_KEY).toContain("secrets.AI_GATEWAY_API_KEY");
    // The live leg drives the REAL advisory eval scorer (self-building B5/B6) — the meaningful judge gate.
    expect(liveStep?.run).toContain("@ever-zero/plugin-self-building");
  });

  it("every eval:gate script the workflow calls actually EXISTS (it cannot invoke a missing script)", () => {
    expect(readPkg("apps/e2e/package.json").scripts?.["eval:gate"]).toBeTruthy();
    expect(readPkg("apps/cli/package.json").scripts?.["eval:gate"]).toBeTruthy();
    expect(readPkg("packages/plugins/self-building/package.json").scripts?.["eval:gate:live"]).toBeTruthy();
  });

  it("supersedes in-flight runs on the same ref (concurrency cancel-in-progress)", () => {
    const wf = loadWorkflow();
    expect(wf.concurrency?.["cancel-in-progress"]).toBe(true);
  });
});
