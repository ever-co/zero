# Tasks: Self-improvement loop, teaching journal & replay

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: a new self-improvement subsystem inside the **existing** `@ever-zero/runtime` package (`packages/runtime/src/improve/` — the teaching journal, replay engine, the opt-in observe→review→propose→preview→gate→promote→rollback loop, **and the v2 self-building `shape/` arm that governs gated shape-growth proposals**), plus three new oclif verbs in the **existing** `ever-zero-cli` (`apps/cli/src/commands/{replay,loop,review}.ts`). Consumed (NOT built here): the teaching verbs / agentic console that *issue* commands (feature 006), the traffic rollup + demand ledger (feature 012), the eval harness internals (feature 017), the deploy/preview/promote/rollback + redirect infra (feature 010), and — **new in v2** — the demand-driven route-synthesis & continuous-re-research **engine** (feature **028-self-building**), consumed here via a `ShapeProposer` seam. This feature depends only on their seams; fixtures stub them (incl. a `.ever/demand/` ledger and a fake `ShapeProposer`) so 013 is testable on its own (plan "Coupling to unbuilt subsystems"). The `AgentProvider` / `RenderEngine` contracts replay swaps across (features 002/004/007) are also consumed, not defined.
>
> **v2 self-building (FR-031–039, NFR-011):** the loop is broadened from tuning delivery to also *growing the site's shape* under the gate — demand-synthesised grounded routes, IA/internal-linking restructure, page composition, island selection, render-tier reassignment, and content-gap flagging. Tasks tagged **(v2)** below add the `shape/` subtree, its schema, tests, the `.ever/routes/` manifest + `.ever/demand/` fixture, and wiring. The §52 invariant holds: it tunes delivery, grows structure, fills gaps — never fabricates truth.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. `@ever-zero/runtime` lives at `packages/*` and `ever-zero-cli` at `apps/*`, so both tsconfigs extend `../../tsconfig.base.json`.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. Schemas/types from `contracts/` are the source of truth for module shapes; entities trace to `data-model.md` §1–§10.
>
> **As-built location note (added during the docs↔code alignment pass — additive; no task removed).** The shipped layout does **not** use a single `packages/runtime/src/improve/` tree. The same responsibilities ship distributed by concern (full per-FR map in **research.md D15**, plan.md "Project Structure — as-built note"): the **teaching journal + teaching verbs + `0 replay`/`0 loop`/`0 review`/`0 goal`** are in `apps/cli/src/` (`journal.ts`, `base-command.ts`, `author.ts`, `loop-budget.ts`, `contracts.ts`, `commands/*`); the **serve-time demand harvest / traffic rollup / trace provenance** the loop observes are in `packages/runtime/src/{demand,traffic,trace}/`; the **v2 self-building (shape-growth) engine** is the plugin `packages/plugins/self-building/` (`@ever-zero/plugin-self-building`, feature 028), surfaced as `0 synthesize`. Where a task below names `packages/runtime/src/improve/...`, read it against the shipped location in that map. The original task text and IDs are kept verbatim; **completion checkboxes** below reflect what is shipped today, and new tasks **T059–T063** (appended at the end) capture the documented seams/gaps. Behavioural status of the CLI verbs is **surface-complete, drive-pending (`TODO(M2)`)** — see research.md G2.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Add the self-improvement dependencies to `packages/runtime/package.json` — `zod` (journal/replay/proposal validation via Standard Schema, Appendix L.3), `ai` (AI SDK 6 — `Output.object` for structured journal entries/proposals, plan "Structured output"), `isomorphic-git` + `@octokit/rest` (commit the journal & open the loop's PR via `GitProvider`, plan "Storage of journal & learned state"), and `vitest` as a devDependency. NO dependency on the hosted platform (NFR-010, CON open-core). Keep `@ever-zero/core` / `@ever-zero/kernel` as the existing `peerDependencies`.

- **T002** [P] Add `packages/runtime/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and project references to `../core` and `../kernel` (types only) — strict mode is load-bearing for the `DeliveryWriteTarget` literal-union write-set guard (FR-017, data-model §5).

- **T003** [P] Add `packages/runtime/vitest.config.ts` wiring Vitest over `packages/runtime/test/` (Vite-native, plan "Testing"), plus a `test` + `typecheck` script in `packages/runtime/package.json`. The suite must support golden-fixture data repos for replay determinism (plan "golden-fixture data repos for replay determinism").

- **T004** [P] Add the `improve/` source-tree scaffolding under `@ever-zero/runtime` — create typed stub files (each `throw new Error('not implemented')` / `export {}`) so Phase B tests compile and fail: `packages/runtime/src/improve/index.ts`, `journal/{journal,append,entry,resolve}.ts`, `replay/{replay,since,target,side-effect-filter,report}.ts`, `loop/{pipeline,observe,review,propose,gate,promote,rollback,autonomy}.ts`, **`shape/{shape-proposer,grounded-route,ia-restructure,url-stability,route-manifest}.ts` (v2)**, `budget/guard.ts`, `state/writeback.ts`, and `types.ts` (mirrors plan "Project Structure").

- **T005** [P] Add the schema-module scaffolding under `@ever-zero/runtime` — typed stubs at `packages/runtime/src/improve/schema/{journal-entry,replay-run,proposal,config,shape-proposal}.schema.ts` **(`shape-proposal.schema.ts` is v2)**, each later re-exporting the Zod shapes from `docs/specs/013-self-improvement/contracts/` (`journal-entry.schema.ts`, `replay.contract.ts`, `improvement-loop.contract.ts`, **`shape-proposal.schema.ts`**). Stub now so imports resolve red.

- [x] **T006** [P] Add the CLI verb scaffolding in `ever-zero-cli` — create stub oclif command files `apps/cli/src/commands/replay.ts`, `apps/cli/src/commands/loop.ts`, `apps/cli/src/commands/review.ts` (each exporting a command class whose `run()` throws `not implemented`), and add `oclif` + `@oclif/core` + `ink` to `apps/cli/package.json` if absent (Appendix L.4). Keeps `@ever-zero/runtime` as the existing peer dep. **(DONE — shipped: `apps/cli/src/commands/{replay,loop,review}.ts` exist as real oclif command classes extending `EverCommand`, plus `apps/cli/src/commands/goal.ts`; `@oclif/core` is wired. Surfaces are complete; the runtime drive is `TODO(M2)`, research.md G2.)**

- **T007** Add the shared test fixtures under `packages/runtime/test/fixtures/` — a golden `acme-careers/` data repo (mirroring quickstart Prereqs / Appendix C) containing `ever.yml` (with an `improve:` block **and a v2 `selfBuild:` toggle**), content folders, and a committed `.ever/journal/` of ordered entries: `0001-fact-office-locations.json`, `0002-correct-senior-rust-location.json`, `0003-always-lead-team-location.json`, `0004-tone-warm-concise.json`, plus a `0005-connect-slack.json` flagged `sideEffecting: true` (FR-011 fixture) and a `kind: literal` entry (D3 fixture); stub `.ever/traffic/`, `.ever/evals/`, and a fake `EvalGate`/`Promoter`/`Observer` so the loop is testable without features 010/012/017. **(v2)** Also add a `.ever/demand/` ledger fixture with two unmet-demand clusters — one **groundable** (backed by the careers data, e.g. "remote-first roles", to drive a route-synthesis proposal) and one **ungroundable** (e.g. "salary bands", with no backing data, to drive a `ContentGap`) — a seed `.ever/routes/` manifest, and a fake `ShapeProposer` so the self-building arm is testable without feature 028. Depends on T005 schema stubs being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Schema / contract tests

- **T008** [P] Write `packages/runtime/test/schema.test.ts` validating fixtures against the `contracts/` Zod schemas — a well-formed `JournalEntry` parses; an entry whose `intent` carries a code/patch body or whose `kind !== 'literal'` yet sets `literalContent` is **rejected** (FR-003, NFR-004, `journal-entry.schema.ts` `.refine`); a `TeachingJournal` whose `entries` are not strictly increasing by `ordinal` is rejected (FR-002); the `ever.yml` `improve:` block defaults `enabled:false` / `mode:'reviewed-pr'` / `autonomy.default:'human-approved'` (FR-012/027, `ImproveConfig`), and the v2 `selfBuild` toggle defaults **off** (FR-039). **(v2)** Also validate `shape-proposal.schema.ts`: a `synthesise-route` `ShapeGrowthProposal` without a `groundingQuery`/`grounded` verdict is **rejected** (FR-032), a `restructure-ia` that changes an indexed `url` without a `redirectFrom` is **rejected** (FR-036), and a `RouteManifestEntry` whose write path falls outside `.ever/routes/` or carries a code body is **rejected** (FR-038, NFR-004). Must fail (stub schemas).

### Journal tests

- [x] **T009** [P] Write `packages/runtime/test/journal.test.ts` — appending a teaching writes exactly one `NNNN-<slug>.json` file in `.ever/journal/` with a monotonic, zero-padded `ordinal` = issue order (FR-001/002, D1, acceptance #1, quickstart §1); the entry records `verb`+`intent`+`author`+`commitRef` and **no code/patch** (FR-003, data-model §1); the journal is **append-only** — an earlier entry's bytes never change after a later teaching (FR-005). Must fail. **(DONE — shipped as `apps/cli/test/journal.test.ts` against `TeachingJournalStore` (`apps/cli/src/journal.ts`): asserts 0-based monotonic `index`, one zero-padded `NNNN-<slug>.json` per teaching, strict ordinal-order list, and round-tripped provenance (`verb`/`intent`/`at`/`commit`/`author`/`sideEffecting`). Field names per research.md D16 — `index`/`at`/`commit`, not `ordinal`/`issuedAt`/`commitRef`.)**

- **T010** [P] Write `packages/runtime/test/append-commits.test.ts` — each appended teaching is its **own Git commit** in the data repo via the `GitProvider` seam (FR-004, acceptance #1, quickstart §1 `git log --oneline .ever/journal/`); `git log` over `.ever/journal/` shows one commit per teaching. Use the isomorphic-git fixture repo; mock Octokit. Must fail.

- **T011** [P] Write `packages/runtime/test/supersede.test.ts` — a later `correct` intent that addresses the same fact **supersedes** the earlier `fact` (last-writer-wins per addressed fact, D4); replaying the ordered sequence yields the **same resolved end state** as the original live teaching order (FR-002, spec Edge case "intents conflict or are superseded"). Encode the open `[NEEDS CLARIFICATION]` (replay-in-order vs last-writer-wins) as a documented assertion pending the spec Clarification. Must fail.

### Replay tests

- **T012** [P] Write `packages/runtime/test/replay-determinism.test.ts` against `contracts/replay.contract.ts` `Replayer` — `replay(journal, target)` re-applies entries **in original order** (`fact → correct → always → tone`) reconstructing learned behaviour (FR-006, acceptance #2, quickstart §2); the **same journal over the same target twice** yields the **same resolved end state** (NFR-007, D4); `run.promoted === false` always (D6); the run reports `evalScores: EvalScore[]` (FR-009). Must fail.

- **T013** [P] Write `packages/runtime/test/replay-target.test.ts` — `replay(journal, { model })` reconstructs the **same applied set** over a **new model** without re-teaching, reporting (possibly different) eval scores so the owner can decline a worse target (FR-007/009, acceptance #3, quickstart §3); `{ kit }` swaps the RenderEngine and `{ forkRepo }` reconstructs on a forked repo (FR-010, quickstart §3). Must fail.

- **T014** [P] Write `packages/runtime/test/since.test.ts` — `replay(journal, target, { since })` re-applies **only** entries after the marker, accepting **both** a Git tag and a journal ordinal (e.g. `--since 0003`) (FR-008, D5, acceptance #4, quickstart §4). Must fail.

- **T015** [P] Write `packages/runtime/test/side-effect-exclusion.test.ts` against `SideEffectFilter` — a `sideEffecting: true` entry (the `0005-connect-slack` fixture) appears in `run.skippedSideEffecting`, **never** in `appliedOrdinals`, and is **never re-run** by replay or the loop (FR-011, D7, acceptance/edge "side-effecting action", quickstart §11). Must fail.

### Loop pipeline tests

- **T016** [P] Write `packages/runtime/test/loop-disabled.test.ts` — with `improve.enabled === false`, teaching + journal + replay all still work and the loop performs no work; the site functions fully (FR-012, acceptance edge "loop left off entirely", quickstart §5). Must fail.

- **T017** [P] Write `packages/runtime/test/observe.test.ts` against `Observer` — `observe()` draws **only** on `.ever/traffic/`, `.ever/evals/`, generation traces, **and (v2) the `.ever/demand/` ledger + link-graph/IA analysis** from the fixture; it never reaches a live DB and returns a read-only `LoopSignals` whose `demand` and `iaAnalysis` fields are populated (FR-014/031, acceptance #5/#13, data-model §4, quickstart §5/§8). Must fail.

- **T018** [P] Write `packages/runtime/test/propose-never-push.test.ts` against `Reviewer`/`Proposer` — the proposer's only output is a **PR against the data repo** (`prRef`), there is **no code path that mutates production directly** (FR-016, plan Gate G); `writes ⊆ DeliveryWriteTarget`, and a proposal whose diff would touch a **content fact** is **rejected before the PR opens** (FR-017/018, D10, acceptance #12, quickstart §6 "the data did not change; the generation did"); `action` is only `promote|distill|block|flag` (cheaper/faster OR safer, FR-018). Must fail.

- **T019** [P] Write `packages/runtime/test/preview.test.ts` against `PreviewEnvironment` — a proposal renders into its **own immutable preview** at a unique `url`, opened **as a link, never an iframe** (FR-019/020, NFR-006, acceptance #6, quickstart §6); the same artifact is reviewable as `review.humanHtml` (humans) **and** `review.agentDiff` Markdown/JSON (agents) (FR-021, D13). Must fail.

- **T020** [P] Write `packages/runtime/test/gate-blocks-regression.test.ts` against the `EvalGate` seam — a proposal that regresses a golden snapshot, OR sets `faithfulnessRegressed`, OR `policyRegressed`, returns `result: 'block'` and the improvement **does not land** (the gate blocks the **PR, not users**) (FR-022/023, acceptance #9, plan Gate G, quickstart §7); a clean proposal returns `'pass'`; the `llmJudgeAdvisory` is **never the sole gate** (FR-022). Must fail.

- **T021** [P] Write `packages/runtime/test/promote-rollback.test.ts` against `Promoter` — `promote(proposal)` lands a **versioned commit recording the eval justification** (FR-024) and updates production by **re-pointing the alias** at an already-rendered artifact with `rebuilt: false` — **no rebuild, no code redeploy** (FR-025, acceptance #7, quickstart §8); `rollback(toTriple)` pins the **prior data/model/kit triple** instantly with no redeploy (FR-026, acceptance #8, D12). Must fail.

- **T022** [P] Write `packages/runtime/test/autonomy.test.ts` against `AutonomyPolicy` — `default` is `'human-approved'` everywhere; `mayAutoMerge(route, gate)` returns true only for a `perRoute` `'auto-merge'` route with a passing gate, while a freshly-migrated / low-confidence route stays human-approved (FR-027, acceptance #10, D9, quickstart §9); the numeric `autoBar` is **operator-set, not hard-coded** (encode the §28 `[NEEDS CLARIFICATION]` as a documented/ skipped assertion). **(v2)** Also assert autonomy governs **shape growth**: a freshly-synthesised route stays human-approved regardless of the toggle (FR-037, acceptance #10). Must fail.

- **T023** [P] Write `packages/runtime/test/budget-degrade.test.ts` against `BudgetGuard` — a run is bounded by per-client/per-route caps and the same tool-call / file-touch ceilings as any agent run (FR-028, acceptance #11, quickstart §10); on a cap breach the run **degrades to the cheap-tier default** and emits a **traced anomaly event** — never a silent failure (NFR-008, D11, acceptance edge "budget breach"). Must fail.

- **T024** [P] Write `packages/runtime/test/writeback.test.ts` against `state/writeback.ts` — the loop writes evolving instructions/state back **only** into `.ever/instructions.md` and `.ever/state.json` (FR-029, D14, data-model §10), the content is guidance/config and **never code** (NFR-004), and the journal itself is **never** written by the loop (data-model §2 "never by the loop"). Must fail.

### Self-building / shape-growth tests (v2)

- **T024a** [P] Write `packages/runtime/test/grounded-route.test.ts` against `shape/grounded-route.ts` + the fake `ShapeProposer` — the **groundable** demand cluster from the fixture (`.ever/demand/`) yields a `synthesise-route` `ShapeGrowthProposal` carrying a URL, resolved intent, **backing grounding query**, and kit/island layout (FR-031/032, acceptance #13, quickstart §8); the **ungroundable** cluster yields a `ContentGap` logged for the operator and **no route is emitted** — never a thin/ungrounded page (FR-033, acceptance #14, Principle 5). Must fail.

- **T024b** [P] Write `packages/runtime/test/shape-gate-rollback.test.ts` against the `EvalGate`/`Promoter` seams for a shape proposal — a `synthesise-route` / `restructure-ia` proposal passes through the **same** render-faithfulness gate + unique-URL preview as a delivery tune and lands a route entry in `.ever/routes/` only on a clean gate; a shape change that regresses golden/faithfulness/policy is **blocked** (FR-035, acceptance #16); a landed route is **instantly reversible** by the same one-command rollback (FR-035 ↔ FR-026, acceptance #16, quickstart §9). Must fail.

- **T024c** [P] Write `packages/runtime/test/url-stability.test.ts` against `shape/url-stability.ts` — a `restructure-ia` proposal that would change an existing **indexed** URL must carry a `redirectFrom`/canonical or it is **blocked at the gate**; a proposal that would orphan a crawlable URL is **blocked** (FR-036, NFR-011, acceptance #15/#16 edge, Principle 11, quickstart §9). Must fail.

- **T024d** [P] Write `packages/runtime/test/shape-not-truth.test.ts` against `shape/` + the proposer write-set guard — a shape-growth proposal's write-set is confined to `.ever/routes/` (+ delivery paths) and a restructure that would edit a **content fact** is **rejected before the PR opens**, exactly like a delivery proposal (FR-034/038, D-v2, Principle 1/5); route **retirement** is itself a gated, reversible proposal so growth is not one-way (spec Edge case). Must fail.

- **T024e** [P] Write `packages/runtime/test/selfbuild-disabled.test.ts` — with `selfBuild.enabled === false` the self-building arm performs no work while delivery tuning, teaching, journal, and replay all still function (and vice-versa: delivery off / shape on); the site functions fully with shape-growth off (FR-039, acceptance edge "self-building arm disabled", quickstart §8). Must fail.

### Pipeline integration test

- **T025** Write `packages/runtime/test/pipeline.test.ts` end-to-end against `contracts/improvement-loop.contract.ts` `SelfImprovementLoop` — `observe → review → propose → preview → gate → promote → (rollback)` runs as a staged pipeline against the fixture repo with stubbed signals/gate/promoter (FR-013); a gated-pass proposal on an `auto-merge` route auto-lands while a human-approved route halts at review (FR-027); **(v2)** the same pipeline carries a **shape-growth** candidate from the `ShapeProposer` seam (a groundable demand cluster → route proposal) through gate → preview → promote and lands it in `.ever/routes/`, while an ungroundable cluster ends as a `ContentGap` and never a route (FR-031/032/033/035); the loop **never touches the determinism/safety layer** (NFR-002) and never edits an asserted fact (FR-034). Depends on the fixtures (T007) and all unit specs (T008–T024e) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Schemas (no runtime dependency — implement first)

- **T026** Implement the journal & config schemas in `packages/runtime/src/improve/schema/journal-entry.schema.ts` and `schema/config.schema.ts` — re-export / mirror `contracts/journal-entry.schema.ts` (`TeachingVerb`, `EntryKind`, `CommitRef`, `JournalEntry` with the `literalContent` `.refine`, `TeachingJournal` strict-increasing `.refine`, `ImproveConfig`/`RouteAutonomy`) as the shipped Zod validators (FR-002/003/012/027, Appendix L.3). Makes the schema half of T008 green.

- **T027** [P] Implement the replay-run & proposal schemas in `packages/runtime/src/improve/schema/replay-run.schema.ts` and `schema/proposal.schema.ts` — Zod shapes for `ReplayRun` (`appliedOrdinals`/`skippedSideEffecting` disjoint; `promoted` literal `false`) and `ImprovementProposal` (`writes ⊆ DeliveryWriteTarget`; required `justification`), per `contracts/replay.contract.ts` + `contracts/improvement-loop.contract.ts` (FR-009/011/016/017/024). Depends on T026 (shared `EvalScore`). Plus `packages/runtime/src/improve/types.ts` re-exporting the entity interfaces (data-model §1–§10, **incl. the v2 `ShapeGrowthProposal`, `RouteManifestEntry`, `ContentGap`, `DemandLedger` entities**).

- [x] **T027a** [P] **(v2)** Implement the shape-growth schema in `packages/runtime/src/improve/schema/shape-proposal.schema.ts` — Zod shapes for `ShapeGrowthProposal` (`kind: synthesise-route | retire-route | restructure-ia | recompose | reselect-island | reassign-tier`) and `RouteManifestEntry`, with `.refine`s: a `synthesise-route` requires `groundingQuery` + `grounded === true` (FR-032); a `restructure-ia` that changes an indexed `url` requires `redirectFrom` (FR-036); the `writes` set is confined to `.ever/routes/` (+ delivery paths) and carries no code body (FR-034/038, NFR-004), per `contracts/shape-proposal.schema.ts`. Makes the shape half of T008 green. Depends on T026/T027 (shared `EvalScore`/`DeliveryWriteTarget`). **(DONE as typed contracts — shipped as the TS shapes in `packages/runtime/src/demand/contracts.ts` (`RouteProposal`/`RouteManifestEntry`/`ContentGap`, structural-guard helpers `isRouteProposal`/`isContentGap`/`isDemandEvent`) + `packages/plugins/self-building/src/contracts.ts` (`ShapeChange`/`ShapeDimension`/`GateResult`/`ProposalEvals`). The `synthesise-route`-requires-grounding refinement is enforced functionally by `proposeOrGap` (viable→route, else gap) rather than a Zod `.refine`; the design `.refine` shape stays in `contracts/shape-proposal.schema.ts` for the validator-backed variant. FR-036's `redirectFrom` refine maps to the open deploy-layer item (T043d/D-v2-14).)**

### Journal

- **T028** Implement the journal entry model in `packages/runtime/src/improve/journal/entry.ts` — build a `JournalEntry` from a `TeachingCommand`, assigning the next monotonic `ordinal`, the `kind` (`interpreted` vs `literal`, D3), and the `sideEffecting` flag; reject any code/patch in `intent` (FR-003, data-model §1). Depends on T026.

- [x] **T029** Implement the ordered, append-only journal in `packages/runtime/src/improve/journal/journal.ts` — read/list `.ever/journal/NNNN-*.json` in ordinal order, expose append-only access, and refuse to mutate or reorder an existing entry (FR-001/002/005, D1). Makes T009 green. Depends on T028. **(DONE — shipped as `apps/cli/src/journal.ts` `TeachingJournalStore`: `list()` reads `.ever/journal/*.json` sorted by `index`, `nextIndex()` returns tail+1, `append()` writes one entry at the tail. Append-only by construction; no reorder/mutate API.)**

- [x] **T030** Implement append-and-commit in `packages/runtime/src/improve/journal/append.ts` — write the next `NNNN-<slug>.json` and commit it as its **own Git commit** through the `GitProvider` (isomorphic-git) seam (FR-001/004, D2). Makes T010 green. Depends on T029. **(PARTIAL — shipped: `TeachingJournalStore.append` + `TeachingEverCommand.appendJournal`/`teach` (`apps/cli/src/base-command.ts`) write the artifact and stamp the `commit` ref. The per-append `GitProvider` add+commit is `TODO(M2)` in `journal.ts`/`base-command.ts` (the placeholder commit `"0000000"`), so the one-commit-per-teaching half (T010) is not yet wired — recorded as research.md G2.)**

- **T031** Implement supersession resolution in `packages/runtime/src/improve/journal/resolve.ts` — fold the ordered entries to a resolved end state where a later intent addressing the same fact wins (last-writer-wins per addressed fact, D4). Makes T011 green. Depends on T029.

### Replay

- [x] **T032** Implement the side-effect filter in `packages/runtime/src/improve/replay/side-effect-filter.ts` — `isExcluded(entry)` returns true for any `sideEffecting` entry so it is never re-applied (FR-011, D7), per `SideEffectFilter`. Makes T015 green. Depends on T027. **(DONE — shipped as `isExcluded(entry)` in `apps/cli/src/commands/replay.ts` (`return entry.sideEffecting === true`); replay partitions selected entries into `appliedOrdinals`/`skippedSideEffecting`. NOTE: depends on the entry actually being flagged — see research.md G1, where `connect` is currently stamped `sideEffecting: false`.)**

- [x] **T033** [P] Implement `--since` selection in `packages/runtime/src/improve/replay/since.ts` — resolve a Git tag **or** a journal ordinal to "entries strictly after this point" and slice the ordered journal (FR-008, D5). Makes T014 green. Depends on T029. **(DONE — shipped as `applySince(entries, since)` in `apps/cli/src/commands/replay.ts`: a numeric `since` ⇒ `e.index > Number(since)`; otherwise matches an entry's `tag` field and slices after it. Realised against the journal `index`/`tag` rather than a Git-tag lookup, research.md D16.)**

- **T034** [P] Implement target re-pointing in `packages/runtime/src/improve/replay/target.ts` — resolve a `ReplayTarget` (`model`/`kit`/`forkRepo`) against current config, swapping the `AgentProvider` model field and `RenderEngine` kit as swappable fields (FR-007/010, constitution §2). Makes the target half of T013 green. Depends on T027.

- **T035** Implement the replay engine in `packages/runtime/src/improve/replay/replay.ts` — re-run the (since-filtered, side-effect-filtered) journal **in order** through the Agent to reconstruct learned behaviour, populate `appliedOrdinals` / `skippedSideEffecting`, and return a `ReplayRun` with `promoted: false` (FR-006/007/010/011, NFR-007, D4/D6), per `Replayer`. Makes T012 + the order half of T013 green. Depends on T031, T032, T033, T034.

- **T036** [P] Implement eval-score reporting in `packages/runtime/src/improve/replay/report.ts` — run the golden evals over the reconstructed behaviour and attach `EvalScore[]` to the `ReplayRun`; report-only, never adopt (FR-009, D6). Makes the score half of T012/T013 green. Depends on T035.

### Loop

- **T037** [P] Implement the read-only observer in `packages/runtime/src/improve/loop/observe.ts` — read `.ever/traffic/`, `.ever/evals/`, and generation traces into an immutable `LoopSignals`; never reach a live DB (FR-014, data-model §4), per `Observer`. Makes T017 green. Depends on T027.

- **T038** Implement the reviewer + proposer in `packages/runtime/src/improve/loop/review.ts` and `loop/propose.ts` — an offline agent compares outputs to goals/best-practice (FR-015) and emits an `ImprovementProposal` whose `writes ⊆ DeliveryWriteTarget`; a content-touching diff is **rejected before a PR opens** and the only output is a PR (FR-016/017/018), per `Reviewer`. **(v2)** The proposer also accepts shape-growth candidates from the `ShapeProposer` seam (T043a) and applies the same write-set guard (now `DeliveryWriteTarget` ∪ `.ever/routes/`), still rejecting any content-fact diff (FR-017/034). Makes T018 green. Depends on T027, T037.

- **T039** [P] Implement the eval-gate adapter in `packages/runtime/src/improve/loop/gate.ts` — invoke the feature-017 render-quality harness seam and return an `EvalGateResult` that `block`s on any golden / faithfulness / policy / safety regression, with the LLM judge advisory-only (FR-022/023), per `EvalGate`. **(v2)** The same gate adjudicates **shape-growth** proposals — a route synthesis or IA restructure that regresses golden/faithfulness/policy or that orphans a crawlable URL (via the T043d check) is blocked, identically to a delivery tune (FR-035/036). Makes T020 green. Depends on T027.

- **T040** [P] Implement promote & rollback in `packages/runtime/src/improve/loop/promote.ts` and `loop/rollback.ts` — `promote` lands a versioned, eval-justified commit and re-points the production alias at an already-rendered artifact (`rebuilt: false`, no rebuild); `rollback` pins the prior `DataModelKitTriple` (content via Git, model/kit via config) — both via the feature-010 deploy/alias seam (FR-024/025/026, D12), per `Promoter`. Makes T021 green. Depends on T027.

- [x] **T041** [P] Implement graduated per-route autonomy in `packages/runtime/src/improve/loop/autonomy.ts` — `default: 'human-approved'`; `mayAutoMerge(route, gate)` permits auto-merge only for a `perRoute: 'auto-merge'` route with a passing gate; the numeric `autoBar` is operator-set, not hard-coded (FR-027), per `AutonomyPolicy`. Makes T022 green. Depends on T027. **(DONE for shape growth — shipped as `reviewModeFor`/`faithfulnessBarFor` in `packages/plugins/self-building/src/gate/autonomy.ts`: route CREATION defaults to `reviewed-pr` and goes `autonomous` only when the dimension has earned autonomy AND the stricter faithfulness bar is cleared; other dimensions auto when trusted; anything untrusted stays reviewed-pr. The numeric bar is operator-set (`SelfBuildingConfig.routeCreationFaithfulnessBar`, `config.ts`), never hard-coded — §28 stays open. The delivery-tune `mayAutoMerge` per-route dial is `TODO(M2)` with the loop drive, G2.)**

- [x] **T042** [P] Implement the budget guard in `packages/runtime/src/improve/budget/guard.ts` — enforce per-client/per-route caps + per-run tool-call/file-touch ceilings; on breach `degrade-to-cheap-tier-and-trace` (emit a traced anomaly, never silent) (FR-028, NFR-008), per `BudgetGuard`. Makes T023 green. Depends on T027. **(PARTIAL — shipped: `0 loop` REFUSES to start uncapped via `parseLoopBudget` (`apps/cli/src/loop-budget.ts`) — an `--eval-bar` AND at least one ceiling (`--spend`/`--max-tool-calls`/`--max-file-touches`) are required, with `LoopBudget`/`LoopStop` in `apps/cli/src/contracts.ts`. The runtime per-run enforcement + cheap-tier-degrade-and-trace on breach is `TODO(M2)`, research.md G2. See also `packages/runtime/src/budget/budget.ts` for the request-path caps the loop will reuse.)**

- **T043** [P] Implement learned-state writeback in `packages/runtime/src/improve/state/writeback.ts` — write standing instructions / learned state **only** to `.ever/instructions.md` and `.ever/state.json` (guidance/config, never code), and never to the journal (FR-029, NFR-004, D14, data-model §10). Makes T024 green. Depends on T026.

### Shape — self-building (v2)

- [x] **T043a** [P] **(v2)** Implement the `ShapeProposer` seam in `packages/runtime/src/improve/shape/shape-proposer.ts` — define the typed boundary onto feature **028-self-building**'s route-synthesis/re-research engine (in: `LoopSignals` incl. the demand ledger + IA analysis; out: candidate `ShapeGrowthProposal[]`), and bind the fake fixture proposer so 013 is testable without 028 (FR-031, D-v2-12, plan "Coupling to unbuilt subsystems"). Depends on T027a. **(DONE — shipped as the `ShapeProposer` interface + `asShapeChange`/`SHAPE_DIMENSIONS` in `packages/plugins/self-building/src/shape/propose-shape.ts`; the whole engine is `@ever-zero/plugin-self-building`, exactly the 013↔028 seam D-v2-12 anticipated. Surfaced as `0 synthesize`.)**

- [x] **T043b** [P] **(v2)** Implement grounded-route gating in `packages/runtime/src/improve/shape/grounded-route.ts` — accept a `synthesise-route` candidate **only** when the ground-check verdict is `grounded` (consume 028's verdict + score); otherwise produce a `ContentGap` for the operator and emit **no route** (FR-032/033, Principle 5). Makes T024a green. Depends on T043a. **(DONE — shipped as `groundCheckCluster` (`synthesis/ground-check.ts`) + `proposeOrGap`/`gapFromCheck` (`synthesis/propose.ts`): a viable cluster → `RouteProposal` (url + intent + groundingQuery + layout); an unviable/below-floor cluster → `ContentGap`, never a page (`isRouteProposal`/`isContentGap` guards). Faithfulness floor in `config.ts` (`DEFAULT_FAITHFULNESS_FLOOR`).)**

- [x] **T043c** [P] **(v2)** Implement IA-restructure proposals in `packages/runtime/src/improve/shape/ia-restructure.ts` — turn a re-research signal into a `restructure-ia | recompose | reselect-island | reassign-tier` `ShapeGrowthProposal` that **never edits an asserted fact** (write-set excludes content folders, FR-034). Depends on T043a. **(DONE — shipped as the `ShapeDimension` set (`route-set`/`ia-linking`/`composition`/`island`/`rendering`) + `ShapeChange` (`contracts.ts`) and `asShapeChange`/`SHAPE_DIMENSIONS` (`shape/propose-shape.ts`); shape changes assert no facts — a `RouteProposal`/`RouteManifestEntry` carries only url + intent + groundingQuery + layout, never content.)**

- **T043d** [P] **(v2)** Implement URL-stability enforcement in `packages/runtime/src/improve/shape/url-stability.ts` — detect any restructure that changes/removes an **indexed** URL and require a `redirectFrom`/canonical in the proposal; flag a proposal that would orphan a crawlable URL so the gate blocks it (FR-036, NFR-011, Principle 11). Makes T024c green. Depends on T027a. **(PARTIAL — shipped pieces: the gate's four-eval `ProposalEvals.linkIntegrity` (`contracts.ts`/`gate/gate.ts`) blocks a proposal whose in/out links don't resolve against the manifest (no orphan/dangling), and `RouteManifestEntry.indexing: 'index'|'noindex'` + the `noindexUntilThresholdPolicy` seam guard indexing. The explicit `redirectFrom`/canonical emission on a changed indexed URL is the open `[NEEDS CLARIFICATION]` whose ownership sits with the deploy/alias layer (010-deploy-targets) — plan.md Phase 0 item D-v2-14, spec Clarification. Recorded, not removed.)**

- [x] **T043e** [P] **(v2)** Implement the route manifest in `packages/runtime/src/improve/shape/route-manifest.ts` — read/write `.ever/routes/` entries (url + intent + grounding query + kit/island layout, optional redirect) as **data, never code**, supporting both grow (synthesise) and **retire** as reversible diffs (FR-031/038, spec Edge case "one-way growth"). Makes the manifest half of T024b/T024d green. Depends on T027a, T030 (append/commit via `GitProvider`). **(DONE — shipped as `packages/plugins/self-building/src/manifest/route-manifest.ts`: `findRoute`/`upsertRoute`/`retireRoute`/`activeRoutes`/`routesByOrigin`/`synthesizedRoutes` over the committed `RouteManifest` (`status: 'active'|'retired'`, `origin: genesis|synthesis|authored`). Grow AND retire are reversible data diffs (the one-way-growth guard). Manifest committed via the `EverStore`/`ManifestWriter` seam (`store.ts`/`seams.ts`); `directManifestWriter` is the default, a reviewed-pr writer slots in behind the same `ManifestWriter` interface.)**

### Pipeline

- **T044** Implement the loop pipeline in `packages/runtime/src/improve/loop/pipeline.ts` and the public entry `packages/runtime/src/improve/index.ts` — wire `observe → review → propose → preview → gate → promote → (rollback)` as a staged, opt-in pipeline gated at every production-affecting stage; honour `enabled === false` (no-op), route auto-merge through `AutonomyPolicy`, bound the run via `BudgetGuard`, and never touch the determinism/safety layer (FR-012/013/030, NFR-002), per `SelfImprovementLoop`. **(v2)** When `selfBuild.enabled`, the `propose` stage also pulls candidate `ShapeGrowthProposal`s via the `ShapeProposer` seam (T043a) — grounded-route-gated (T043b), IA-restructure (T043c), URL-stability-checked (T043d) — and routes each through the **same** gate → preview → autonomy → promote/rollback path, landing accepted routes via the route manifest (T043e); a `ContentGap` is recorded, not a route; `selfBuild.enabled === false` makes the shape arm a no-op (FR-031/033/035/039). Makes T016 + T024e + T025 green. Depends on T037–T043e.

---

## Phase D — Integration (wire into runtime/CLI/host as relevant)

- **T045** Wire the `0 replay` verb in `apps/cli/src/commands/replay.ts` to the `Replayer` — parse `ReplayCommandFlags` (`--since`, `--model`, `--kit`, `--fork`), run the replay over the resolved journal, and print the per-scenario golden-eval scores + applied/skipped counts (`replay: N intents applied (M side-effecting skipped)`) exactly as quickstart §2/§3/§4 (FR-006/007/008/009/011, §38.2 Table 31). Depends on T035, T036. **(PARTIAL — shipped: `replay.ts` parses all four flags, lists the journal, applies `--since`, partitions applied/skipped, and returns a well-formed `ReplayRun` (`promoted: false`). The re-run-through-Agent + golden-eval collection is `TODO(M2)` (`evalScores: []`), research.md G2.)**

- **T046** [P] Wire the `0 review` verb in `apps/cli/src/commands/review.ts` to `ReviewCommand` — run the observe→review→propose pass, open the PR ("propose, never push"), and print the unique **preview link** + bi-modal diff pointers (humans: HTML, agents: Markdown/JSON) as quickstart §6 (FR-016/019/020/021/030). **(v2)** When `selfBuild` is on, also print shape-growth outcomes — a proposed route (`+ route /<url> (grounded)`), a flagged content gap (`gap: <cluster> — no backing data`), and any redirect a restructure emits — as quickstart §8/§9 (FR-031/032/033/036). Depends on T038, T044. **(PARTIAL — shipped: `review.ts` returns the propose-only `{ phase: 'review', proposals: [] }` shape and is wired into the command surface; the runtime Reviewer drive + PR/preview printing are `TODO(M2)`, G2. The shape-growth pass is shipped separately as `0 synthesize` in `@ever-zero/plugin-self-building`.)**

- **T047** [P] Wire the `0 loop "<goal>"` verb in `apps/cli/src/commands/loop.ts` to `LoopCommand` — run a bounded autonomous pass toward a stop bar, returning `stoppedBy: 'eval-bar' | 'budget'`, routing every production-affecting change through propose→preview→gate→promote (FR-028/030, quickstart §10). Depends on T042, T044. **(PARTIAL — shipped: `loop.ts` requires a goal arg, refuses to start without a `LoopBudget` (`parseLoopBudget`), and returns `{ phase, goal, budget, proposals, stoppedBy }`. Driving the runtime loop toward the stop bar is `TODO(M2)`, G2.)**

- **T048** Wire the generation-trace emission seam in `packages/runtime/src/pipeline/persist.ts` (existing — minimal touch) so each generation records the full provenance the loop's `Observer` reads — resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss (§15.2, NFR-007, data-model §4 `GenerationTraceRef`). Defines the read seam; no loop logic in the request path. Depends on T037.

- **T049** Wire the `improve:` config block into runtime config loading — parse and validate the `ever.yml` `improve:` section with the `ImproveConfig` schema at boot, defaulting the loop **off** (FR-012) and `autonomy.default: 'human-approved'` (FR-027); **(v2)** also parse the `selfBuild:` toggle, defaulting shape-growth **off** and independent of the delivery-tuning enablement (FR-039); expose both to the pipeline. Updates `packages/runtime/src/improve/index.ts` / the runtime config loader. Depends on T026, T027a, T044.

- **T050** Register `@ever-zero/runtime`'s self-improvement build/test/typecheck tasks and the three new `ever-zero-cli` verbs in the root pipeline — confirm `pnpm -F @ever-zero/runtime test` and `pnpm -F ever-zero-cli build` resolve the new `improve/` tree and commands (quickstart Prereqs `0` on PATH). Touches root `package.json` / `turbo.json` (workspace already lists `apps/*` + `packages/*` in `pnpm-workspace.yaml`).

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T051** [P] Author `packages/runtime/src/improve/README.md` from `quickstart.md` — the walkthrough: teach → journal diffs → `0 replay` → `--model` → `--since` → enable `improve: reviewed-pr` → `0 review` preview **link** → eval gate → `0 promote`/`0 rollback` → graduated autonomy → side-effects-excluded → **(v2) enable `selfBuild:` → groundable demand → synthesised route in `.ever/routes/` (vs. content gap) → IA restructure with redirect → rollback a grown route** (FR-001–039). Document the §52 v2 line: "tunes delivery, grows structure, fills gaps — never fabricates truth", and cross-reference feature **028-self-building** as the route-synthesis/re-research engine. Docs-only.

- **T052** [P] Add the replay-portability assertion in `packages/runtime/test/replay-portability.test.ts` — the **same journal** reconstructs the **same resolved end state** across two models and on a forked repo, with eval scores reported and side-effects excluded (FR-007/009/010/011, NFR-007, plan Gate F). Cross-model / fork edge case. Depends on T035.

- **T053** [P] Add the literal-escape-hatch test in `packages/runtime/test/literal-entry.test.ts` — a `kind: 'literal'` entry is journalled in-order (history stays complete) and applied **verbatim** by replay (not re-interpreted on a new model), while `interpreted` entries are re-interpreted (D3, spec Edge case). Encodes the §24.4 `[NEEDS CLARIFICATION]` default. Edge case. Depends on T035.

- **T054** [P] Add the no-determinism/safety-bleed guard in `packages/runtime/test/safety-boundary.test.ts` — assert the loop's write-set (`DeliveryWriteTarget`) **excludes** the projection/determinism/policy-gate layer by construction, and nothing a proposal generates bypasses the policy gate before it executes (NFR-002/006, Principle 10). Cross-feature stub to the policy gate. Edge case.

- **T055** [P] Record the six open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `research.md` "Summary of open items": literal-edit kind (`journal/entry.ts`, D3/T053), supersession semantics (`journal/resolve.ts`, D4/T011), `--since` grammar (`replay/since.ts`, D5/T014), replay auto-promote (`replay/replay.ts`, D6/T012), loop cadence/scheduling boundary (`loop/pipeline.ts`, D8), and the auto-promote eval bar that is **open in the design §28** (`loop/autonomy.ts`, D9/T022). Docs/comments.

- **T056** [P] Final no-vendor / open-core audit — a `packages/runtime/test/no-hosted-dep.test.ts` (or lint rule) asserting the `improve/` subsystem does not import the hosted platform and functions on the Apache-2.0 framework alone (NFR-010, plan "Target / runtime"), and that everything written into the data repo (`.ever/journal/`, `.ever/instructions.md`, `.ever/state.json`, **`.ever/routes/`**) is **data, never code** (NFR-004, constitution §1, plan Gate A). Guardrail.

- **T057** [P] **(v2)** Add the shape-growth portability/grounding guard in `packages/runtime/test/self-build-grounding.test.ts` — across the two fixture demand clusters, assert the invariant "tunes delivery, grows structure, fills gaps — **never fabricates truth**": only the groundable cluster ever produces a route, the ungroundable one is always a `ContentGap`, and no shape-growth path can write a content fact (FR-032/033/034, NFR-005, plan Gate I). Cross-feature boundary test stubbing the `ShapeProposer` to feature 028-self-building. Edge case.

- **T058** [P] **(v2)** Record the new self-building `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to `research.md` / `spec.md` Clarifications: the 013↔028 boundary (`shape/shape-proposer.ts`, D-v2-12), the groundability threshold owned by 028 (`shape/grounded-route.ts`, D-v2-13), and redirect ownership across 010-deploy-targets (`shape/url-stability.ts`, D-v2-14). Docs/comments.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede all of Phase B and C. T007 (fixtures, now incl. the v2 `.ever/demand/` ledger + `.ever/routes/` + fake `ShapeProposer`) depends on T005 (schema stubs) and gates the integration test T025 and several unit specs (T010/T015/T017/T021/T024a–T024e).
- **TDD ordering:** every Phase B test (T008–T025, incl. v2 T024a–T024e) is authored *red* before its Phase C counterpart. Specifically: T008→{T026,T027,**T027a**}; T009→T029; T010→T030; T011→T031; T012→{T035,T036}; T013→{T034,T035,T036}; T014→T033; T015→T032; T016→T044; T017→T037; T018→T038; T019→preview (in T044); T020→T039; T021→T040; T022→T041; T023→T042; T024→T043; **T024a→T043b; T024b→{T043e,T039,T040}; T024c→T043d; T024d→{T043c,T043e}; T024e→T044**; T025→T044.
- **Schemas before consumers:** T026 (journal/config schema) blocks T028, T029, T043, T049; T027 (replay-run/proposal schema + types) blocks T032, T034, T035, T037–T042; **T027a (v2 shape-proposal schema) blocks T043a–T043e and the shape half of T038/T039.**
- **Journal chain:** T028 (entry) → T029 (journal) → {T030 (append/commit), T031 (resolve)}.
- **Replay chain:** T031 + T032 + T033 + T034 → T035 (engine) → T036 (report).
- **Loop chain:** T037 (observe) → T038 (review/propose); T037–T043 all block T044 (the pipeline wires them together).
- **Shape chain (v2):** T043a (ShapeProposer seam) → {T043b (grounded-route), T043c (ia-restructure), T043d (url-stability)}; T043e (route-manifest) needs T030; T043a–T043e all block T044 (the pipeline routes shape candidates through the same gate/promote path).
- **Integration after core:** T045 needs T035/T036; T046 needs T038/T044; T047 needs T042/T044; T048 needs T037; T049 needs T026/T027a/T044; T050 can land once both packages compile (after T044 + the CLI verbs) but before the full suite runs green.
- **Polish last:** T051–T058 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 deps land):**
```
T002 [P]  packages/runtime/tsconfig.json
T003 [P]  packages/runtime/vitest.config.ts + scripts
T004 [P]  packages/runtime/src/improve/* stubs
T005 [P]  packages/runtime/src/improve/schema/* stubs
T006 [P]  apps/cli/src/commands/{replay,loop,review}.ts stubs
```
Different files, no shared state — run together. (T007 fixtures follow once T005 resolves.)

**Batch 2 — Tests-first, written red in parallel (after T006 + T007):**
```
T008 [P]  test/schema.test.ts
T009 [P]  test/journal.test.ts
T010 [P]  test/append-commits.test.ts
T011 [P]  test/supersede.test.ts
T012 [P]  test/replay-determinism.test.ts
T013 [P]  test/replay-target.test.ts
T014 [P]  test/since.test.ts
T015 [P]  test/side-effect-exclusion.test.ts
T016 [P]  test/loop-disabled.test.ts
T017 [P]  test/observe.test.ts
T018 [P]  test/propose-never-push.test.ts
T019 [P]  test/preview.test.ts
T020 [P]  test/gate-blocks-regression.test.ts
T021 [P]  test/promote-rollback.test.ts
T022 [P]  test/autonomy.test.ts
T023 [P]  test/budget-degrade.test.ts
T024 [P]  test/writeback.test.ts
T024a [P] test/grounded-route.test.ts          (v2)
T024b [P] test/shape-gate-rollback.test.ts     (v2)
T024c [P] test/url-stability.test.ts           (v2)
T024d [P] test/shape-not-truth.test.ts         (v2)
T024e [P] test/selfbuild-disabled.test.ts      (v2)
```
Each writes a distinct test file; all must fail before Phase C begins. (T025 follows once these exist.)

**Batch 3 — Independent loop core modules (after T027/T027a schemas, while the journal/replay chains proceed):**
```
T039 [P]  loop/gate.ts
T040 [P]  loop/{promote,rollback}.ts
T041 [P]  loop/autonomy.ts
T042 [P]  budget/guard.ts
T043 [P]  state/writeback.ts
```
No shared file; they converge only at T044 (the pipeline).

**Batch 3b — Shape / self-building core modules (v2, after T027a + T043a seam):**
```
T043b [P]  shape/grounded-route.ts
T043c [P]  shape/ia-restructure.ts
T043d [P]  shape/url-stability.ts
T043e [P]  shape/route-manifest.ts      (also needs T030)
```
Distinct files under `shape/`; they converge at T044 (the pipeline routes shape candidates through the same gate/promote path).

**Batch 4 — CLI integration (after the engine + pipeline land):**
```
T046 [P]  apps/cli/src/commands/review.ts
T047 [P]  apps/cli/src/commands/loop.ts
```
Distinct command files; T045 (`replay.ts`) runs alongside once T035/T036 are green.

**Batch 5 — Polish (after Phase C/D green):**
```
T051 [P]  improve/README.md
T052 [P]  test/replay-portability.test.ts
T053 [P]  test/literal-entry.test.ts
T054 [P]  test/safety-boundary.test.ts
T055 [P]  NEEDS-CLARIFICATION TODOs
T056 [P]  test/no-hosted-dep.test.ts
T057 [P]  test/self-build-grounding.test.ts    (v2)
T058 [P]  self-building NEEDS-CLARIFICATION TODOs (v2)
```

---

## Phase F — As-built follow-ups (added during the docs↔code alignment pass; additive, no task removed)

> These capture the documented seams/gaps surfaced while aligning the docs to the shipped tree (research.md D15/D16/G1–G4). They are **new** tasks (never replacements). They are docs-recorded; the code follow-ups themselves are M2 work, not part of this docs-only pass.

- **T059** [P] **(known gap G1)** Flag side-effecting teachings at journal time so `0 replay` correctly skips them. `TeachingEverCommand.teach` (`apps/cli/src/base-command.ts`) currently hard-codes `sideEffecting: false` for every verb, including `0 connect` (a capability/data-source binding). Thread a per-verb `sideEffecting` capability so `connect` (and any capability-binding verb) is journalled `sideEffecting: true`, satisfying FR-011/D7 and the `0005-connect-slack` fixture (T007). Add/extend a test asserting `isExcluded` excludes a `connect` entry from `appliedOrdinals`. (Drive only; the surface — `JournalEntry.sideEffecting?` + `isExcluded` — already exists.)

- **T060** **(known gap G2)** Land the M2 runtime drive behind the shipped CLI surfaces: `0 replay` re-runs each applied entry's intent through the resolved `AgentProvider` on the target and collects golden-eval scores (FR-006/007/009); `0 review` drives the runtime Reviewer to emit delivery-only `ImprovementProposal`s as PRs (FR-015/016); `0 loop` drives the bounded loop to the stop bar with the per-run ceilings + cheap-tier-degrade-and-trace on breach (FR-028/NFR-008). Removes the `TODO(M2)` markers in `apps/cli/src/commands/{replay,loop,review}.ts`. (Surfaces already complete; this makes them behave.)

- **T061** [P] **(known gap G2)** Wire the one-commit-per-teaching `GitProvider` step: replace the placeholder commit (`"0000000"`, `apps/cli/src/base-command.ts`) and the disk-only write in `TeachingJournalStore.append` (`apps/cli/src/journal.ts`) with an add+commit through the resolved `GitProvider` seam, recording the real SHA on `JournalEntry.commit` (FR-004, D2). Makes the `git log --oneline .ever/journal/` half of T010/quickstart §1 real.

- **T062** [P] **(known gap G3)** Wire the unified `improve:` / `selfBuild:` `ever.yml` block into runtime config loading — parse + validate with `ImproveConfig` (`contracts/journal-entry.schema.ts`) at boot, defaulting the loop **off** (FR-012) and `selfBuild` **off** (FR-039), and reconcile it with the already-shipped plugin `SelfBuildingConfig` (`packages/plugins/self-building/src/config.ts`) and CLI `parseLoopBudget` so there is one operator-facing config surface. (Realises plan task T049 against the as-built split.)

- **T063** [P] **(known gap G4 / D3)** Add the literal-escape-hatch entry kind to the shipped `JournalEntry` when the §24.4 clarification closes — `kind: 'interpreted' | 'literal'` + optional `literalContent` (`apps/cli/src/contracts.ts`), applied verbatim by replay (not re-interpreted on a new model), per D3/T053. Until then it remains an open `[NEEDS CLARIFICATION]`; this task tracks the field's addition, not its premature landing.
