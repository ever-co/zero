/**
 * @ever-zero/runtime · improve — the self-improvement subsystem (013-self-improvement).
 *
 * Today this is the loop DRIVE (`./loop`): the Observer/Reviewer/EvalGate/Promoter/AutonomyPolicy/
 * BudgetGuard + the assembled bounded drive the `0 review` / `0 loop` surfaces consume. The
 * COMPLEMENTARY journal replay (`0 replay`) ships in `apps/cli` (the teaching-journal re-run) and the
 * byte-exact trace replay in `../trace/replay.ts`; this subtree owns the delivery-tuning loop.
 */

export * from './loop/index.js';
