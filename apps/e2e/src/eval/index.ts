/**
 * @ever-zero/eval (co-located in apps/e2e) — the render-faithfulness harness barrel (FR-001..007).
 *
 * Kept inside `apps/e2e` per this feature's scope (mirrors how `otel/` is co-located), and
 * EXTRACTION-READY: the public surface here is exactly what the standalone `@ever-zero/eval` package would
 * export, so lifting this folder into its own package later is a move, not a rewrite (NFR-011). It
 * REUSES the runtime + self-building gates rather than forking them (the harness boots the real runtime
 * to exercise `checkFaithfulness`; the deterministic a11y/policy gate is the binary hard gate the
 * self-building gate also consumes).
 */

export {
  defaultA11yChecker,
  checkPolicy,
  deterministicHardGate,
  type A11yChecker,
  type DeterministicCheck,
} from "./a11y-policy.js";

export {
  RENDER_EVALS_DIR,
  loadRenderEvalCorpus,
  RenderEvalCase,
  RenderEvalClaim,
} from "./corpus.js";

export {
  runRenderEval,
  evaluateCase,
  perRoute,
  type RenderEvalVerdict,
  type RenderEvalCaseResult,
  type CaseFaithfulness,
  type RunRenderEvalOptions,
} from "./harness.js";

export {
  makeRenderEvalEntry,
} from "./entry.js";

export {
  GOLDEN_DIR,
  goldenPath,
  readGolden,
  writeGolden,
  diffGolden,
  lineDiff,
  type GoldenKey,
  type GoldenDiff,
} from "./golden.js";
