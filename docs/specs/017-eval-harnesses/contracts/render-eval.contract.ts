/**
 * Contract: render-faithfulness harness (@ever-zero/eval)
 * Feature 017-eval-harnesses · traces FR-001..008, NFR-001/002/009
 *
 * Authority order (§76.1): deterministic schema+policy+a11y (hard, binary)
 *   > faithfulness (per-route, load-bearing)
 *   > golden diff (informative, reviewer decides)
 *   > LLM-judge (advisory only, never the sole gate).
 *
 * Schemas are Zod-via-Standard-Schema (Appendix L.3) so the validator stays swappable
 * (Valibot/ArkType). No model vendor is hard-wired (NFR-007): the judge & faithfulness
 * checker call models through the AgentProvider seam.
 *
 * AS-BUILT (NFR-011, Known gap G-2/M2): this is the TARGET surface for the not-yet-extracted
 * `@ever-zero/eval`. The behaviours it describes already SHIP and are CONSUMED, not duplicated:
 *   - the per-claim faithfulness + omit-or-defer + deterministic schema gate ship in
 *     `packages/runtime/src/pipeline/validate.ts` (`checkFaithfulness`, `schemaCheck`, action ∈
 *     {serve, repaired, fallback-template}) + `ground.ts` (`computeDataVersion`, content-hash);
 *   - the proposal-level faithfulness/policy/a11y/link-integrity gate ships in
 *     `packages/plugins/self-building/src/gate/` (`ProposalEvals = {faithfulness, policy, a11y,
 *     linkIntegrity}`, `clearsEvalBar` = the binary AND that beats any advisory score; the loop
 *     consumes THIS as its eval gate, FR-008);
 *   - `apps/e2e` reaches the render verdict through the injected `RenderEvalEntry` seam
 *     (`handoff.ts`), and `evalRun` (`cli.ts`) enforces the `--gate` exit-code contract (the judge
 *     never flips the exit code). The golden-diff + advisory LLM-judge as one combined
 *     `RenderEvalResult` here are NOT yet implemented end-to-end (M2). When `@ever-zero/eval` is
 *     extracted it MUST reuse the runtime/self-building gates above rather than fork them.
 */
import { z } from "zod";

// ── Identity / pinnable triple ───────────────────────────────────────────────
export const ResolvedIntent = z.object({ name: z.string(), params: z.record(z.string()).optional() });
export const KitRef = z.object({ name: z.string(), version: z.string() });

export const RenderEvalCase = z.object({
  id: z.string(),
  intent: ResolvedIntent,
  dataVersion: z.string(),          // content hash (§10)
  kit: KitRef,
  seed: z.string(),                 // pinnable → golden (P3 / NFR-001)
  audience: z.enum(["html", "markdown", "json"]).default("html"),
  source: z.enum(["evals", "migration"]),
});
export type RenderEvalCase = z.infer<typeof RenderEvalCase>;

// ── Faithfulness (FR-002/003, NFR-002) ───────────────────────────────────────
export const Claim = z.object({
  text: z.string(),
  citesSnapshot: z.string(),
  supported: z.boolean(),
  action: z.enum(["kept", "flagged", "stripped"]),
}).refine((c) => c.supported || c.action !== "kept", {
  message: "an unsupported claim MUST be flagged or stripped, never kept (NFR-002)",
});

export const FaithfulnessReport = z.object({
  case: z.string(),
  route: z.string(),
  score: z.number().min(0).max(1),
  claims: z.array(Claim),
});

export const PerRouteFaithfulness = z.object({   // FR-003 — per route, not just aggregate
  route: z.string(),
  p50: z.number().min(0).max(1),
  min: z.number().min(0).max(1),
  caseCount: z.number().int().nonnegative(),
});

// ── Golden (FR-004) — informative, not auto-blocking ─────────────────────────
export const GoldenDiff = z.object({
  case: z.string(),
  changed: z.boolean(),
  diff: z.string(),
  verdict: z.enum(["improvement", "regression", "unreviewed"]), // a REVIEWER sets this
});

// ── Deterministic hard gate (FR-005, NFR-009) — binary, never a score ─────────
const Check = z.object({ pass: z.boolean(), violations: z.array(z.string()) });
export const DeterministicGateResult = z.object({
  case: z.string(),
  schema: Check,   // kit-schema (Zod/Standard Schema)
  policy: Check,   // brand/voice policy
  a11y: Check,     // axe-core (P11)
}).transform((g) => ({ ...g, pass: g.schema.pass && g.policy.pass && g.a11y.pass }));

// ── LLM-judge (FR-006) — advisory only ───────────────────────────────────────
export const JudgeRubricScore = z.object({
  case: z.string(),
  tone: z.number().min(0).max(1),
  completeness: z.number().min(0).max(1),
  faithfulness: z.number().min(0).max(1),
  rationale: z.string(),
  authority: z.literal("advisory"),   // CONST — never the sole gate
});

// ── Combined verdict (FR-005/006/007) ────────────────────────────────────────
export const RenderEvalResult = z.object({
  case: z.string(),
  route: z.string(),
  gate: z.object({ pass: z.boolean() }).passthrough(),
  faithfulness: FaithfulnessReport,
  golden: GoldenDiff,
  judge: JudgeRubricScore,
  pass: z.boolean(),
  blocks: z.enum(["promotion"]).nullable(),  // a regression blocks PROMOTION, never end users (FR-007)
});
export type RenderEvalResult = z.infer<typeof RenderEvalResult>;

/**
 * The harness surface. Pure function of a case + the produced projection; the
 * AgentProvider (for judge/faithfulness) and the a11y/schema/policy checkers are
 * injected so no vendor is hard-wired (NFR-007). MUST be deterministic for a fixed
 * (intent, dataVersion, seed) projection (NFR-001).
 */
export interface RenderEvalHarness {
  runRenderEval(input: {
    case: RenderEvalCase;
    projectionBody: string;          // inert HTML/MD/JSON the Agent produced (P6)
    groundingSnapshotRef: string;
  }): Promise<RenderEvalResult>;

  /** FR-003: roll faithfulness up per route (p50 + per-route min). */
  perRoute(reports: FaithfulnessReport[]): PerRouteFaithfulness[];
}

/**
 * INVARIANT (gate-authority test): for any inputs, if the deterministic gate fails,
 * RenderEvalResult.pass MUST be false regardless of judge or faithfulness; and the
 * judge MUST NOT be able to flip a passing gate to fail or a failing gate to pass.
 */
export const GATE_BEATS_JUDGE = true as const;
