# CLI surface contract — eval harnesses (`017-eval-harnesses`)

Both harnesses are exercised through oclif verbs (Appendix L.4: oclif + Ink). The trajectory verb is the design's worked example (§76.1); the render verb runs the corpus in CI / locally. Exit codes drive the CI gates.

> **As-built (oclif/Ink chrome pending).** The exit-code contract below is implemented as **pure functions** in `apps/e2e/src/cli.ts` — `e2eRun(flags, {agent, renderEval?}) → {exitCode, result}` and `evalRun(flags, entry?) → {exitCode, result}` — and the two verbs are surfaced as `CommandContribution`s by the `@ever-zero/e2e` plugin (`createE2ePlugin`, `plugin.ts`) on `CommandPoint`. The command shells `runTrajectoryCommand`/`runEvalCommand` that the plugin calls now do the **real** argv → typed-flags → runner → render → exit wiring (formerly `TODO(M4)` no-ops): argv parses via `parseE2eRunArgv`/`parseEvalArgv`, the report is the pure `renderE2eOutcome`/`renderEvalOutcome`, and the process exit reflects `outcome.exitCode` through an injectable `CommandIo` seam (so a test asserts the exit code without killing the process). It stays creds-free — a deterministic `offlineCliAgent` grades a no-key run. **Remaining:** only the oclif `Command` registration + the Ink TTY rendering chrome (the presentation shell on top of these functions). The exit codes, flags, and gate semantics are exactly as documented and are unit-tested (`cli-handoff.test.ts`, `cli-commands.test.ts`).

---

## `ever e2e run <task.yaml>` — CLI-trajectory harness (`@ever-zero/e2e`)

Runs one trajectory task in an ephemeral sandbox, records actuals against the per-task budget, then hands the produced repo to the render harness at the artifact boundary (FR-009..014).

```
$ ever e2e run tasks/add-contact-form.yaml
  task:      "add a contact form to /contact, wired to the email tool"
  sandbox:   ephemeral data repo @ fixture://acme-careers
  budget:    tool_calls<=12  files_touched<=4  turns<=6  wall<=90s
  tool_calls   9 / 12    ok
  files        3 / 4     ok   (content/contact.md, ever.yml, .ever/kit/ContactForm.schema)
  turns        4 / 6     ok
  errors       0         ok
  render-eval  PASS      (the resulting /contact passes faithfulness + a11y)
  VERDICT  PASS
```

| Flag | Meaning |
|---|---|
| `<task.yaml>` | path to a `TrajectoryTask` (framework-owned, `apps/e2e/tasks/`) |
| `--corpus` | run all tasks in `tasks/` and compute the corpus pass-rate gate (FR-015) |
| `--threshold <n>` | override the pass-rate gate (default `0.90`, RATIFIED as `DEFAULT_CORPUS_THRESHOLD`; out-of-range fails loud) |
| `--seed <s>` | pin the agent seed for variance control (FR-030 / edge case Q4); forwarded as `GenOpts.seed` when pinned |
| `--keep-sandbox` | do not dispose the fixture (debugging only; default disposes — FR-011) |

**Exit codes:** `0` = verdict PASS (single) or corpus `rate >= threshold`; `1` = budget ceiling exceeded **or** render-eval handoff failed **or** corpus below threshold (blocks **CLI/console release**, never users — FR-015/016).

---

## `ever eval [--corpus <dir>]` — render-faithfulness harness (`@ever-zero/eval`)

Runs the render-quality corpus from the site's `.ever/evals/` (and the §24.2 migration corpus) and reports the four layers in authority order (FR-001..007).

```
$ ever eval --corpus .ever/evals
  gate (schema+policy+a11y)   PASS   (hard, binary — fails here never render)
  faithfulness                p50=0.97  min=0.86   per-route:
    /careers/[slug]           0.97
    /contact                  0.86  ⚠ watch
  golden                      2 diffs  (review: improvement|regression)
  judge (advisory)            tone=0.9 completeness=0.92 faithfulness=0.95
  VERDICT  PASS   (no faithfulness/policy regression; blocks PROMOTION on regress)
```

| Flag | Meaning |
|---|---|
| `--corpus <dir>` | corpus root (default `.ever/evals`) |
| `--migration` | additionally run the §24.2 Next.js/Astro migration parity corpus |
| `--route <r>` | filter to one route (per-route faithfulness focus — FR-003) |
| `--update-golden` | re-pin golden snapshots (reviewed like code — FR-004) |
| `--gate` | CI mode: exit non-zero on a faithfulness/policy regression (FR-007) |

**Exit codes (`--gate`):** `0` = deterministic gate passes **and** no faithfulness/policy regression; `1` = hard-gate failure **or** a regression — **blocks promotion** (release / self-improvement merge), never end users (FR-007). The LLM-judge score **never** changes the exit code (FR-006).

---

## Self-improvement integration (consumed by feature 013)

The self-improvement loop calls `@ever-zero/eval` (not `@ever-zero/e2e`) as its gate in the `observe → review → propose → preview → GATE → promote` pipeline (FR-008, §76.4). Separately, a `0 loop` autonomous run is bounded by the same `TrajectoryBudget` tool-call / file-touch ceilings (FR-017).

> **As-built:** FR-008 holds — `packages/plugins/self-building/src/gate/gate.ts` (`gateProposal` over the render-quality `EvalHarness`, NOT the trajectory harness) is the loop's gate. **FR-017 is NOT yet realized** (Known gap G-1, tasks T057/T073): the loop is bounded by faithfulness bars + reviewed-PR default, not by a `TrajectoryBudget`.

## CI wiring

`.github/workflows/eval.yml`:
- on change to **data / model / kit / plugin** → `ever eval --gate` (blocks promotion);
- on **CLI/console release** → `ever e2e run --corpus --threshold <n>` (blocks the release).

> **As-built:** this workflow file is **not yet committed** (Known gap G-6, tasks T058); the exit-code contract it depends on is implemented and tested.
