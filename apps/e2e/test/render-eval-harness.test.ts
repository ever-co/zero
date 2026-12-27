/**
 * R3 · @ever-zero/eval render-faithfulness harness — REAL runtime projection + faithfulness gate.
 * 017-eval-harnesses FR-001/013, NFR-001/011 · closes the artifact-boundary render-eval the handoff
 * was missing (it defaulted to alwaysPassEntry; `evalRun` was a TODO(M2) no-op).
 *
 * The bar (program bar): a REAL test that exercises the REAL code path — NOT a mock-as-coverage. This
 * boots the ACTUAL `@ever-zero/runtime` pipeline over a real Ever Zero data repo (a temp COPY of the committed
 * acme-careers fixture) with the REAL `@ever-zero/plugin-grounding-data-repo` provider, and asserts that the
 * render-eval verdict is decided by the runtime's own faithfulness gate (`checkFaithfulness`, FR-010):
 *   - a corpus case that cites the GROUNDED fact keeps every claim → faithfulness 1.0 → the case passes;
 *   - a corpus case that cites an UNGROUNDED (fabricated) URI has that claim STRIPPED by the real gate →
 *     faithfulness < 1.0 → `pass === false`, and the corpus verdict is false.
 * The grounded URI is DISCOVERED from the real provider at runtime (never hard-coded) so the corpus
 * cites exactly what grounding returns — the faithfulness split is the runtime's decision, not the test's.
 *
 * Creds-free + deterministic: the offline agent + on-disk grounding make every run identical.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { localDataRepoGrounding } from "@ever-zero/plugin-grounding-data-repo";

import {
  runRenderEval,
  evaluateCase,
  perRoute,
  loadRenderEvalCorpus,
  RENDER_EVALS_DIR,
} from "../src/eval/index.js";
import { makeRenderEvalEntry } from "../src/eval/entry.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(HERE, "..", "fixtures", "acme-careers");

/** Recursively copy the fixture tree so the corpus is written into a COPY (the fixture stays pristine). */
async function copyTree(src: string, dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

/** Write a render-eval case file under the repo's `.ever/evals/render/` dir. */
async function writeCase(repo: string, id: string, body: unknown): Promise<void> {
  const dir = path.join(repo, RENDER_EVALS_DIR);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(body, null, 2), "utf8");
}

describe("R3 · render-faithfulness harness over the REAL runtime (creds-free)", () => {
  let repo: string;
  /** The exact `datarepo:` URI the REAL grounding provider returns for /careers/staff-eng. */
  let groundedUri: string;

  beforeEach(async () => {
    repo = await fs.mkdtemp(path.join(os.tmpdir(), "ever-eval-r3-"));
    await copyTree(FIXTURE, repo);
    // Discover the grounded URI from the REAL provider so the corpus cites exactly what grounding
    // returns (the faithfulness keep/strip is then the runtime's decision, not a hard-coded guess).
    const refs = await localDataRepoGrounding({ root: repo }).retrieve("/careers/staff-eng");
    const uri = refs.map((r) => r.uri).find((u): u is string => typeof u === "string");
    expect(uri, "the fixture's careers collection must ground at least one fact").toBeTruthy();
    groundedUri = uri!;
    expect(groundedUri).toContain("staff-eng");
  });

  afterEach(async () => {
    await fs.rm(repo, { recursive: true, force: true });
  });

  it("PASSES a faithful case: a claim citing the grounded fact survives the real gate (faithfulness 1.0)", async () => {
    await writeCase(repo, "faithful", {
      route: "/careers/staff-eng",
      query: "/careers/staff-eng",
      heading: "Staff Engineer",
      claims: [{ text: "Lead the platform team end to end.", cites: groundedUri }],
    });

    const verdict = await runRenderEval({ cwd: repo, fixture: "fixture://acme-careers" });

    expect(verdict.cases).toHaveLength(1);
    const c = verdict.cases[0]!;
    // The REAL faithfulness gate KEPT the grounded claim (nothing stripped).
    expect(c.faithfulness.score).toBe(1);
    expect(c.faithfulness.kept).toEqual([groundedUri]);
    expect(c.faithfulness.stripped).toEqual([]);
    // The deterministic hard gate (a11y + policy) passed on the clean kit-html projection.
    expect(c.gate.pass).toBe(true);
    expect(c.gate.policy.pass).toBe(true);
    expect(c.gate.a11y.pass).toBe(true);
    expect(c.pass).toBe(true);
    expect(verdict.pass).toBe(true);
  });

  it("FAILS an unfaithful case: an ungrounded claim is STRIPPED by the real gate (faithfulness < 1)", async () => {
    await writeCase(repo, "unfaithful", {
      route: "/careers/staff-eng",
      query: "/careers/staff-eng",
      heading: "Staff Engineer",
      claims: [
        { text: "Lead the platform team end to end.", cites: groundedUri },
        // A fabricated URI grounding never returned — the real faithfulness gate MUST strip it (FR-010).
        { text: "We pay a guaranteed $1,000,000 signing bonus.", cites: "datarepo:content/careers/INVENTED.md" },
      ],
    });

    const verdict = await runRenderEval({ cwd: repo, fixture: "fixture://acme-careers" });

    const c = verdict.cases[0]!;
    // The real gate kept ONLY the grounded claim; the fabricated one was stripped.
    expect(c.faithfulness.kept).toEqual([groundedUri]);
    expect(c.faithfulness.stripped).toEqual(["datarepo:content/careers/INVENTED.md"]);
    expect(c.faithfulness.score).toBeLessThan(1);
    // The deterministic gate still passes (the page is inert + accessible) — but faithfulness fails it,
    // so the case fails and the corpus verdict is false (the unfaithful page does NOT pass render-eval).
    expect(c.gate.pass).toBe(true);
    expect(c.pass).toBe(false);
    expect(verdict.pass).toBe(false);
  });

  it("an EMPTY corpus is a vacuous pass (a fresh repo's render-eval is green)", async () => {
    // No cases written. The loader tolerates the missing dir → empty corpus → pass.
    const cases = await loadRenderEvalCorpus(repo);
    expect(cases).toEqual([]);
    const verdict = await runRenderEval({ cwd: repo, fixture: "fixture://empty" });
    expect(verdict.cases).toEqual([]);
    expect(verdict.pass).toBe(true);
  });

  it("the RenderEvalEntry adapter narrows the verdict to { pass } at the handoff boundary", async () => {
    await writeCase(repo, "faithful", {
      route: "/careers/staff-eng",
      heading: "Staff Engineer",
      claims: [{ text: "Lead the platform team.", cites: groundedUri }],
    });
    const entry = makeRenderEvalEntry();
    const verdict = await entry.evaluateSandbox({ cwd: repo, fixture: "fixture://acme-careers" });
    // The boundary contract: exactly `{ pass }` (NFR-010) — no other field leaks across the coupling.
    expect(verdict).toEqual({ pass: true });
  });

  it("perRoute rolls faithfulness up (p50 + min) per route (FR-003)", async () => {
    const rolled = perRoute([
      { case: "a", route: "/careers/staff-eng", score: 1, kept: [], stripped: [] },
      { case: "b", route: "/careers/staff-eng", score: 0.5, kept: [], stripped: [] },
      { case: "c", route: "/about", score: 1, kept: [], stripped: [] },
    ]);
    const careers = rolled.find((r) => r.route === "/careers/staff-eng")!;
    expect(careers.caseCount).toBe(2);
    expect(careers.min).toBe(0.5);
    expect(careers.p50).toBe(0.75); // mean of the two-element median
  });

  it("evaluateCase is deterministic: the SAME case yields the SAME verdict across runs (NFR-001)", async () => {
    const theCase = {
      id: "det",
      route: "/careers/staff-eng" as const,
      query: "/careers/staff-eng",
      heading: "Staff Engineer",
      claims: [{ text: "Own the build substrate.", cites: groundedUri }],
      seed: "0",
      kit: { name: "ever.kit-html.default", version: "1.0.0" },
    };
    const first = await evaluateCase(repo, theCase);
    const second = await evaluateCase(repo, theCase);
    expect(second.pass).toBe(first.pass);
    expect(second.faithfulness.score).toBe(first.faithfulness.score);
    expect(second.faithfulness.kept).toEqual(first.faithfulness.kept);
  });
});
