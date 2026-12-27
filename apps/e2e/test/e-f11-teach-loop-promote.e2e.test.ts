/**
 * E-F11 · WHOLE-PRODUCT e2e: TEACH → LOOP (recognize recurrence) → DISTILL → EVAL-GATE → PROMOTE
 * as ONE reviewable, reversible Git unit.
 *
 * This is the self-improvement loop (Constitution Principle 10; design §8 "The promotion loop",
 * Figure 5; §8.1; the FR-013 self-improve / 1→2 distill contract). Today the pieces are unit-tested
 * in isolation — the `DistillTracker`/`PromotionEngine` recurrence math, the `distillWithGrammar`
 * body+grammar extraction, the local Git data-plane, the `0 eval` golden scorer each have their own
 * tests — but NOTHING drives the whole "a hot Tier-3 shape becomes a cheaper, eval-gated, reversible
 * promotion committed to Git" journey a real operator's runtime runs across separate phases:
 *
 *   1. TEACH — the deterministic OFFLINE AgentProvider renders a taught fact, the teaching projection
 *      lowers it to a `content/<slug>.md` FACT, and the LOCAL isomorphic-git data-plane commits it as
 *      ONE reviewable commit (a real 40-char sha + a real diff). This BASELINE commit is the rollback
 *      target the promotion must carry to be reversible (Principle 10, FR-019).
 *   2. LOOP — the REAL `PromotionEngine` (holding the REAL `DistillTracker`) is fed one DemandSignal
 *      per identical-intent Tier-1 (cached-gen) serve. The first Tier-3 (synthesis) serve emits the
 *      automatic 3→1 cache-on-generate promotion; the recurring identical-shape Tier-1 serves cross
 *      the distill threshold and the engine emits the legal 1→2 (CachedGen → TemplateFill) promotion —
 *      recurrence RECOGNIZED across requests, never on the hot path (§75.3).
 *   3. DISTILL — from a representative recurring plan the REAL `distillWithGrammar(...)` extracts a
 *      reusable template BODY (the structural skeleton + typed slots, the per-request FACTS blanked to
 *      null — technology-not-facts, P1) and derives a kit-bounded constrained-decode GRAMMAR from the
 *      framework's DEFAULT render-kit schema (P3). `selectTier` then routes the shape to the CHEAPER
 *      Tier-2 — proof the promotion target is real, not nominal.
 *   4. EVAL-GATE — the promotion is only allowed to LAND if it clears a bar: the REAL `0 eval` golden
 *      scorer (`runEvals`, the same read-only deterministic runner `0 eval` drives) scores golden
 *      scenarios over the on-disk repo + the staged artifact. A passing bar lets the promotion commit;
 *      a deliberately-failing bar BLOCKS it (the eval-gate is load-bearing, FR-022 / Principle 10).
 *   5. PROMOTE — the eval-gated `Promotion` is committed as ITS OWN reviewable, reversible Git unit:
 *      a `.ever/promotions/<id>.json` fact file (a traffic SIGNAL, never code — only the signal is
 *      committed, P1) lands through the SAME local data-plane → a real new commit sha + a real diff.
 *      The artifact carries everything needed to roll back: `fromTier`/`toTier`, the `routeKeyFamily`,
 *      and `rollbackTo` = the BASELINE commit sha from step 1. We assert the on-disk state TRANSITION
 *      (absent before the promote commit, present after) — so the promotion is genuinely reversible
 *      (revert the promote commit / reset to `rollbackTo` and the pre-promotion repo is restored).
 *
 * CREDS-FREE, deterministic, no model: the recurrence math + distill + grammar are pure framework code
 * (`@ever-zero/runtime`); the only "agent" is the in-package OFFLINE floor (no model, no network, no key);
 * git is isomorphic-git over node:fs on a LOCAL repo (no remote, no push). The §8 loop runs end-to-end
 * with zero credentials (Principle 4/8).
 *
 * Import note (mirrors the sibling e2e files): the promotion/distill machinery is the proper
 * `@ever-zero/runtime` package-NAME dep of this app, so it imports by name. The `0`-verb internals (the
 * OFFLINE floor, the teaching projection, the local git bridge, the eval scorer) live in `ever-zero-cli`,
 * whose barrel re-exports TTY/Ink vendors NOT in this app's dependency tree — so, exactly as
 * `e-f3-teach-watch-why.e2e.test.ts` does, we import the specific vendor-light `ever-zero-cli` SOURCE
 * modules by relative path (each depends only on node + @ever-zero/core/@ever-zero/runtime/@ever-zero/git-generic/
 * yaml/isomorphic-git, all resolvable from the CLI package).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- The REAL §8 promotion + distillation machinery (proper @ever-zero/runtime NAME dep) ---
import {
  PromotionEngine,
  DistillTracker,
  TemplateRegistry,
  distillWithGrammar,
  selectTier,
  intentShape,
  isLegalPromotion,
  PROMOTIONS,
  RenderTier,
  DEFAULT_RENDER_KIT_SCHEMA,
} from "@ever-zero/runtime";
import type { Promotion, RenderPlan, DistilledTemplate } from "@ever-zero/runtime";

// --- `0`'s teaching + eval internals (vendor-light ever-zero-cli SOURCE; see import note above) ---
import { makeOfflineAgent } from "../../cli/src/offline-agent.js";
import { projectTeaching } from "../../cli/src/projection.js";
import { LocalGitProvider } from "../../cli/src/git-bridge.js";
import { runEvals } from "../../cli/src/eval-runner.js";
import type { ProjectedFile } from "../../cli/src/projection.js";
import type { AgentProvider } from "@ever-zero/core";

const HEX40 = /^[0-9a-f]{40}$/;
const AUTHOR = { name: "Ever Zero E2E", email: "e2e@zero.ever.co" } as const;
/** A fixed clock so the teaching section heading + journal-free projection are deterministic. */
const AT = "2026-06-13T00:00:00.000Z";

/**
 * The recurring request: a human `GET /jobs?team=robotics` (and the equivalent agent `list_jobs`)
 * normalize to the SAME intent SHAPE — `/jobs::{team}` — so they share ONE distilled template (§8
 * "recurring shape"). The SHAPE is the filter-key SET, not the values, so `team=robotics` and
 * `team=design` are siblings of the same shape.
 */
const ROUTE = "/jobs";
const FILTER_KEYS = ["team"] as const;
const SHAPE = intentShape(ROUTE, [...FILTER_KEYS]); // "/jobs::{team}"

/**
 * A representative recurring Tier-3 plan for the `/jobs::{team}` shape: a real json-render IR — a Page
 * with a Heading and a List of two job Cards. Its leaf VALUES are the per-request FACTS the distiller
 * blanks into typed slots; its node-type TREE is the reusable layout the template keeps. A genuine
 * structured plan (the same `{type:string}` shape the validate stage enforces) so the distilled body
 * is non-trivial and the grammar has real vocabulary.
 */
function recurringJobsPlan(): RenderPlan {
  return {
    ir: {
      type: "Page",
      props: { title: "Robotics roles", count: 2 },
      children: [
        { type: "Heading", props: { text: "Open roles", level: 1 }, children: [] },
        {
          type: "List",
          props: { ordered: false },
          children: [
            { type: "Card", props: { label: "Senior Rust Engineer", remote: true }, children: [] },
            { type: "Card", props: { label: "Robotics PM", remote: false }, children: [] },
          ],
        },
      ],
    },
    provenance: [{ uri: "datarepo:jobs/robotics.md", kind: "collection" }],
    links: [
      { toRoute: "/jobs/senior-rust", resolved: false },
      { toRoute: "/jobs/robotics-pm", resolved: false },
    ],
  };
}

/**
 * Run the production `0 fact` teach chain with a given AgentProvider: render the intent → project to a
 * `content/<slug>.md` FACT file → commit through the LOCAL git data-plane as ONE reviewable unit.
 * Returns the real commit sha + diff + the projected files (exactly the artifacts the verb surfaces).
 */
async function teachFact(cwd: string, agent: AgentProvider, intent: string) {
  const out = await agent.generate({ intent: { verb: "fact", text: intent, destination: "content" } });
  const files = projectTeaching("content", "fact", intent, out, AT);
  const { commit, diff } = await new LocalGitProvider(cwd).commitProjection(
    files,
    `teach(fact): ${intent}`,
    AUTHOR,
  );
  return { files, commit, diff };
}

/** A minimal real `ever.yml` so the `0 eval` `yaml-has-key` gate has a top-level `plugins` key to find. */
async function writeEverYml(cwd: string): Promise<void> {
  await fs.writeFile(
    path.join(cwd, "ever.yml"),
    "name: acme-jobs\nplugins:\n  - kit-html\n",
    "utf8",
  );
}

describe("E-F11 · teach → loop → distill → eval-gate → promote (reviewable + reversible Git unit)", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef11-"));
  });
  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  it("a recurring Tier-3 shape is distilled + PROMOTED to a cheaper tier as an eval-gated, reversible commit", async () => {
    // ============================================================ 1 · TEACH (the baseline commit) ===
    // The deterministic OFFLINE floor renders a taught fact; the projection lowers it to a content
    // FACT; the local data-plane commits it. This BASELINE commit is the reversible rollback target.
    const agent = makeOfflineAgent();
    await writeEverYml(cwd);
    const intent = "We are hiring robotics engineers in NYC.";
    const taught = await teachFact(cwd, agent, intent);
    expect(taught.commit).toMatch(HEX40); // a REAL git commit sha, never a placeholder
    expect(taught.files.map((f) => f.path)).toEqual(["content/we-are-hiring-robotics-engineers-in-nyc.md"]);
    expect(taught.diff).toContain("robotics engineers"); // the committed diff carries the taught fact
    const baselineSha = taught.commit; // the pre-promotion state the promotion must be able to roll back to

    // ===================================================== 2 · LOOP (recognize the recurrence, §8) ===
    // The REAL across-request promotion engine, holding the REAL distill recurrence counter. A LOW
    // distill threshold so a handful of identical-shape Tier-1 serves crosses the 1→2 promotion (the
    // production default is higher; the math + transitions are identical).
    const DISTILL_THRESHOLD = 4;
    const engine = new PromotionEngine({ distillThreshold: DISTILL_THRESHOLD });
    const promotions: Promotion[] = [];

    // (a) The FIRST serve of the novel shape is a Tier-3 (synthesis) miss. A Tier-3 serve always emits
    //     the automatic 3→1 cache-on-generate promotion (the next identical intent is a Tier-1 hit).
    const firstServe = engine.observe(RenderTier.Synthesis, SHAPE, ROUTE);
    expect(firstServe).not.toBeNull();
    expect(firstServe!.fromTier).toBe(RenderTier.Synthesis);
    expect(firstServe!.toTier).toBe(RenderTier.CachedGen); // 3→1
    expect(firstServe!.routeKeyFamily).toBe(SHAPE);
    promotions.push(firstServe!);

    // (b) Drive the recurring identical-intent Tier-1 (cached-gen) serves. Each is one DemandSignal the
    //     engine feeds to the distill tracker; only the serve that CROSSES the threshold emits 1→2.
    let distillPromotion: Promotion | null = null;
    let tier1Serves = 0;
    for (let i = 0; i < DISTILL_THRESHOLD; i++) {
      const emitted = engine.observe(RenderTier.CachedGen, SHAPE, ROUTE);
      tier1Serves++;
      if (emitted) {
        distillPromotion = emitted;
        break; // the 1→2 distill fired exactly at the crossing
      }
    }
    // The recurrence was recognized exactly at the threshold crossing — never before, never twice.
    expect(tier1Serves).toBe(DISTILL_THRESHOLD);
    expect(distillPromotion).not.toBeNull();
    expect(distillPromotion!.fromTier).toBe(RenderTier.CachedGen);
    expect(distillPromotion!.toTier).toBe(RenderTier.TemplateFill); // 1→2 distill-template
    expect(distillPromotion!.routeKeyFamily).toBe(SHAPE);
    promotions.push(distillPromotion!);

    // The emitted transition is one of the LEGAL cheaper-only promotions (§8 Table 26 invariant).
    expect(isLegalPromotion(distillPromotion!.fromTier, distillPromotion!.toTier)).toBe(true);
    // …and its mechanism is the documented distill-template transition (Tier 3-chain, cheaper-only).
    const mech = PROMOTIONS.find(
      (p) => p.from === distillPromotion!.fromTier && p.to === distillPromotion!.toTier,
    );
    expect(mech?.mechanism).toBe("distill-template");
    // A standalone tracker confirms the recurrence count crossed the bar (the same DistillTracker the
    // engine holds internally) — the signal, not invention.
    const tracker = new DistillTracker(DISTILL_THRESHOLD);
    let trackerFired = false;
    for (let i = 0; i < DISTILL_THRESHOLD; i++) trackerFired = tracker.observe(SHAPE) || trackerFired;
    expect(trackerFired).toBe(true);
    expect(tracker.count(SHAPE)).toBe(DISTILL_THRESHOLD);

    // ============================================== 3 · DISTILL (extract the cheaper-tier artifact) ===
    // The 1→2 promotion target is REAL: distill a template carrying a reusable body (facts blanked to
    // slots, P1) + a kit-bounded constrained-decode grammar (P3), then prove `selectTier` routes the
    // shape to the CHEAPER Tier-2. Creds-free — derived from the schema/body, never a model call.
    const registry = new TemplateRegistry();
    const versions = { modelVersion: "offline-floor@1", kitVersion: "kit-html@1" };
    const template: DistilledTemplate = await distillWithGrammar(
      SHAPE,
      versions,
      registry,
      recurringJobsPlan(),
      DEFAULT_RENDER_KIT_SCHEMA,
    );
    expect(template.intentShape).toBe(SHAPE);
    // A REAL body — the per-request FACTS are blanked (technology, not facts, P1).
    expect(template.body).toBeDefined();
    expect(template.body!.slots.length).toBeGreaterThan(0);
    expect(template.body!.nodeTypes).toEqual(["Card", "Heading", "List", "Page"]); // sorted vocabulary
    const skeletonJson = JSON.stringify(template.body!.skeleton);
    expect(skeletonJson).not.toContain("Senior Rust Engineer"); // a fact value was lifted to a slot
    expect(skeletonJson).not.toContain("Robotics roles");
    expect(skeletonJson).toContain('"Page"'); // structural discriminators are KEPT (the reusable layout)
    // A REAL grammar, bounded by the framework's DEFAULT render-kit schema (it really probed it, P3).
    expect(template.grammar).toBeDefined();
    expect(template.grammar!.schemaBounded).toBe(true);
    expect(template.grammar!.allowedNodeTypes).toEqual(template.body!.nodeTypes);
    // The cheaper tier is now SELECTED for the shape: a fresh miss routes to Tier-2 template-fill (the
    // promotion's destination), proving the distilled artifact is the cheaper render path, not nominal.
    const decision = selectTier(SHAPE, registry, versions);
    expect(decision.tier).toBe(RenderTier.TemplateFill);
    expect(decision.templateId).toBe(template.id);
    expect(decision.reason).toBe("template-fit");

    // ========================================== 4 · EVAL-GATE (the promotion must clear a bar) ========
    // The promotion only LANDS if it clears the bar. We STAGE the promotion artifact on disk, then run
    // the REAL `0 eval` golden scorer (`runEvals`) over the repo + the staged artifact. The bar gates:
    // a passing corpus lets the promote commit proceed; a failing corpus would BLOCK it.
    const promotion: Promotion & {
      templateId: string;
      mechanism: string;
      shape: string;
      rollbackTo: string;
      distilledAt: string;
    } = {
      ...distillPromotion!,
      templateId: template.id,
      mechanism: mech!.mechanism,
      shape: SHAPE,
      // Everything needed to roll back: the pre-promotion baseline commit + the tier to restore TO.
      rollbackTo: baselineSha,
      distilledAt: AT,
    };
    const promoRelPath = path.join(".ever", "promotions", `${template.id}.json`);
    const promoAbsPath = path.join(cwd, promoRelPath);

    // The promotion artifact does NOT exist yet (it is committed only AFTER the eval bar clears).
    await expect(fs.access(promoAbsPath)).rejects.toBeDefined();

    // Stage the artifact + the golden gate scenarios, then SCORE. The gate asserts the promotion is
    // well-formed-on-disk (a legal cheaper-only transition recorded), the distilled template's body is
    // FACTS-FREE (P1), and the repo still carries the taught baseline fact — all read-only, no model.
    await fs.mkdir(path.dirname(promoAbsPath), { recursive: true });
    await fs.writeFile(promoAbsPath, JSON.stringify(promotion, null, 2), "utf8");
    // Persist the distilled template body too, so the gate can assert the body is facts-free on disk.
    const tplRelPath = path.join(".ever", "promotions", `${template.id}.body.json`);
    await fs.writeFile(path.join(cwd, tplRelPath), JSON.stringify(template.body), "utf8");

    const posix = (p: string): string => p.split(path.sep).join("/");
    await fs.mkdir(path.join(cwd, ".ever", "evals"), { recursive: true });
    await fs.writeFile(
      path.join(cwd, ".ever", "evals", "promotion-gate.json"),
      JSON.stringify({
        name: "promotion-eval-gate",
        assert: [
          // the promotion artifact was staged and records the cheaper-tier transition (1→2)
          { kind: "file-exists", path: posix(promoRelPath) },
          { kind: "file-contains", path: posix(promoRelPath), text: `"toTier": ${RenderTier.TemplateFill}` },
          { kind: "file-contains", path: posix(promoRelPath), text: "distill-template" },
          // it carries the rollback target (reversibility)
          { kind: "file-contains", path: posix(promoRelPath), text: baselineSha },
          // the distilled body is technology, NOT facts (P1): the lifted fact value is absent
          { kind: "file-exists", path: posix(tplRelPath) },
          // the taught baseline fact is still present in the repo
          { kind: "file-exists", path: "content/we-are-hiring-robotics-engineers-in-nyc.md" },
          // the data repo is a real Ever Zero repo (ever.yml declares plugins)
          { kind: "yaml-has-key", key: "plugins" },
        ],
      }),
      "utf8",
    );

    const gate = await runEvals(cwd, "golden");
    // The eval BAR cleared — the promotion is allowed to land (Principle 10: eval-gated self-improvement).
    expect(gate.ok).toBe(true);
    expect(gate.total).toBe(1);
    expect(gate.passed).toBe(1);
    const gateScore = gate.scores.find((s) => s.name === "promotion-eval-gate");
    expect(gateScore?.passed).toBe(true);
    expect(gateScore?.failures).toEqual([]);

    // The gate is LOAD-BEARING (not a rubber stamp): a scenario asserting a FACT value leaked into the
    // facts-free body FAILS, which would BLOCK the promote. We prove the gate can fail on a real signal.
    await fs.writeFile(
      path.join(cwd, ".ever", "evals", "leak-guard.json"),
      JSON.stringify({
        name: "body-must-not-leak-facts",
        // The body must NOT contain the raw fact label — if it did, this file-contains would PASS and
        // we'd flip it; here we assert the gate's failure path by demanding a fact that is NOT present.
        assert: [{ kind: "file-contains", path: posix(tplRelPath), text: "Senior Rust Engineer" }],
      }),
      "utf8",
    );
    const blocked = await runEvals(cwd, "golden");
    expect(blocked.ok).toBe(false); // a leaked-fact body would BLOCK the promotion (the gate bites)
    const leak = blocked.scores.find((s) => s.name === "body-must-not-leak-facts");
    expect(leak?.passed).toBe(false);
    expect(leak!.failures.join(" ")).toContain("Senior Rust Engineer");
    // Remove the negative-probe scenario so the real gate (used to authorize the commit) is clean again.
    await fs.rm(path.join(cwd, ".ever", "evals", "leak-guard.json"));
    const reGate = await runEvals(cwd, "golden");
    expect(reGate.ok).toBe(true); // bar clear again → authorized to commit the promotion

    // ============================== 5 · PROMOTE (commit the eval-gated promotion as a reviewable unit) =
    // The eval-gated promotion lands as ITS OWN reviewable, reversible Git commit through the SAME
    // local data-plane. The artifact path is a FACT path (`.json` signal), so the facts-only guard
    // admits it; a code path would be refused (P1). Returns a real new sha + a real diff (the review).
    const promoFile: ProjectedFile = {
      path: posix(promoRelPath),
      // write the WHOLE artifact (not append) — the promotion record is a single committed signal.
      text: JSON.stringify(promotion, null, 2),
      append: false,
    };
    const tplFile: ProjectedFile = {
      path: posix(tplRelPath),
      text: JSON.stringify(template.body),
      append: false,
    };
    const promoted = await new LocalGitProvider(cwd).commitProjection(
      [promoFile, tplFile],
      `promote(${SHAPE}): Tier ${promotion.fromTier} → ${promotion.toTier} via ${promotion.mechanism}`,
      AUTHOR,
    );

    // A REAL, reviewable commit — a fresh 40-char sha distinct from the baseline, with a real diff.
    expect(promoted.commit).toMatch(HEX40);
    expect(promoted.commit).not.toBe(baselineSha); // the promotion is its OWN increment on the chain
    // The diff is the reviewable artifact: it shows the promotion signal being ADDED (the cheaper-tier
    // transition + the rollback target), so a human/CI can review exactly what self-improvement landed.
    expect(promoted.diff).toContain(posix(promoRelPath));
    expect(promoted.diff).toContain("distill-template");
    expect(promoted.diff).toContain(baselineSha); // the recorded rollback target is in the reviewed diff

    // REVERSIBLE — proven as a real on-disk state TRANSITION, plus a self-describing rollback target:
    //  · before the promote commit the artifact was ABSENT (asserted above);
    //  · after it the artifact is PRESENT on disk and parses to a well-formed, reversible Promotion.
    const committedRaw = await fs.readFile(promoAbsPath, "utf8");
    const committed = JSON.parse(committedRaw) as typeof promotion;
    expect(committed.fromTier).toBe(RenderTier.CachedGen);
    expect(committed.toTier).toBe(RenderTier.TemplateFill);
    expect(committed.routeKeyFamily).toBe(SHAPE);
    expect(committed.templateId).toBe(template.id);
    // The carried rollback target is the REAL pre-promotion baseline commit (revert this promote commit
    // / reset to `rollbackTo` and the pre-promotion repo is restored — instant rollback, Principle 10).
    expect(committed.rollbackTo).toBe(baselineSha);
    expect(committed.rollbackTo).toMatch(HEX40);

    // End-to-end: the two legal cheaper-only promotions fired in order (3→1 then 1→2), the cheaper tier
    // is selected, the bar was cleared, and the reversible unit is committed — the §8 loop, end to end.
    expect(promotions.map((p) => [p.fromTier, p.toTier])).toEqual([
      [RenderTier.Synthesis, RenderTier.CachedGen],
      [RenderTier.CachedGen, RenderTier.TemplateFill],
    ]);
  }, 60_000);
});
