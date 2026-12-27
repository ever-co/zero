# Tasks: Scaffolder & in-place init / autodiscovery

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the shared on-ramp engine in `packages/core/src/onramp/` (`@ever-zero/core` — `classifyDirectory`, `detectApp`, `autodiscover`, `scaffold`, `initInPlace`, config-name rules, the `ever.yml` emitter), the separate `apps/create-ever-zero` scaffolder package (`npx create-ever-zero [name]`), and the `0` binary's `0 init` verb + bare-`0` dispatcher in `apps/cli`. The console/teaching loop (spec 006), the render pipeline & tiers (specs 003/004), source migration (spec 015), shadow mode (spec 014), deploy (spec 010), and the full `ever.yml` field schema (Appendix I) are out of scope — this feature ends at a committed, ground-ready repo. The `GitProvider` seam (spec 008) and the secrets-provider boundary are consumed as injected interfaces, not implemented here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. `apps/*` and `packages/*` are one level under the repo root, so every `tsconfig.json` extends `../../tsconfig.base.json`.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green. The two load-bearing invariants — **zero application code** in any output (FR-004, NFR-001) and **byte-for-byte non-destructiveness** of in-place init (FR-014, NFR-004) — each get a dedicated red test before any writer is implemented.

---

## As-built status (spec↔code alignment — nothing removed)

The implementation shipped (MVP). The biggest path drift: the shared engine the tasks below assign to
`packages/core/src/onramp/` actually landed in **`apps/create-ever-zero/src/onramp/`** (a local home with a
`TODO(M2)` to relocate to `@ever-zero/core/onramp` once that submodule ships — see plan.md "Implementation
drift", research D12). The CLI bare-`0` path landed as `apps/cli/src/dispatch.ts` +
`apps/cli/src/repo-context.ts` (not `apps/cli/src/bare/dispatch.ts`). All tasks below are **kept**; the
`[x]` marks reflect what is genuinely implemented and tested **at the as-built paths**. New tasks for
the relocation and the newly-documented additive seams are added as **T046–T053** at the end (no task
deleted, no IDs reused).

**Completion map (as built):**
- **Done (implemented + tested at as-built paths):** T002, T003, T007, T008, T009, T010, T011, T012,
  T013, T014, T015, T016, T017, T018, T019, T020, T021, T022, T023, T024, T025, T026, T027, T028, T029,
  T030, T031, T032, T033, T034, T035, T036, T037, T040, T041, T043, T044, T045.
- **Partially done / deferred to M2 (engine home):** T001 (`@ever-zero/core` does not yet `exports`
  `./onramp`; the engine lives in `create-ever-zero` instead — tracked by T046), T004/T005/T006 (tsconfig/
  vitest exist for the as-built packages, not the planned `packages/core/src/onramp` host), T038/T039
  (oclif/workspace wiring exists; the bare-`0` dispatcher path differs — T020/T035 cover it), T042
  (perf assertion folded into the unit suites; standalone `classify-perf.test.ts` not separately added).

---

## Phase A — Setup (package.json, tsconfig, deps, src scaffolding stubs)

- **T001** [M2-PARTIAL] Flesh out the shared-engine package manifest at `packages/core/src/onramp/` host — update `packages/core/package.json` so `@ever-zero/core` declares `type: module`, an `exports` entry surfacing `./src/onramp` (and built `./dist/onramp`), runtime deps `yaml` (YAML emit/parse, Appendix L.1), `zod` + a Standard-Schema shim (the `ever-yml` validator, Appendix L.3), and a **type-only / peer** dependency on the `GitProvider` seam from spec 008 (no vendored Git host); `vitest` devDep. Assert NO bundled Git host SDK / model SDK / render engine (CON Principle 8, NFR-006). (D7, D10)

- **T002** [P] [DONE] Create the `create-ever-zero` scaffolder manifest at `apps/create-ever-zero/package.json` — name `create-ever-zero`, `type: module`, a `bin` mapping `create-ever-zero` → `./dist/bin.js`, a workspace dependency on `@ever-zero/core` (the shared on-ramp engine) and on `ink` + `react` (the onboarding prompts, Appendix L.4), `vitest` devDep. NO duplicate detection/classification logic — it delegates to `@ever-zero/core` (NFR-006, D1, D10).

- **T003** [P] [DONE] Update the CLI app manifest at `apps/cli/package.json` — ensure `ever-zero-cli` (the `0` binary) depends on `@ever-zero/core` (shared on-ramp engine), `oclif` (verb routing) and `ink` (the bare-`0` branch prompt), so `0 init` and the bare-`0` dispatcher are registers of the one binary (NFR-006, §70, Appendix L.4).

- **T004** [P] [M2-PARTIAL] Add `packages/core/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` so the discriminated-union classification (`DirectoryClassification`) and the strict `ever.yml` schema type-check (data-model §2/§7, contract `onramp.contract.ts`).

- **T005** [P] [DONE] Add `apps/create-ever-zero/tsconfig.json` and `apps/cli/tsconfig.json`, each extending `../../tsconfig.base.json` with `strict: true` and a project reference to `../../packages/core` (types only), so both apps consume the shared on-ramp types without re-declaring them (D10).

- **T006** [P] [DONE] Add Vitest configs — `packages/core/vitest.config.ts` (unit tests over `packages/core/test/`), `apps/create-ever-zero/vitest.config.ts` (e2e over `apps/create-ever-zero/test/`, per §65.3 `create-ever-zero → e2e`), and `apps/cli/vitest.config.ts` (dispatcher + in-place-init invariant tests over `apps/cli/test/`).

- **T007** [P] [DONE] Add the source-tree scaffolding for the shared engine — create stub files (each exporting the contract type/signature but `throw new Error('not implemented')` at the call site) at `packages/core/src/onramp/index.ts`, `detect.ts`, `classify-dir.ts`, `autodiscover.ts`, `init-in-place.ts`, `config-names.ts`, `scaffold.ts`, and `ever-yml.ts`, re-exporting the surface of `contracts/onramp.contract.ts` so Phase B tests compile and fail. (data-model §1–§9)

- **T008** [P] [DONE] Add the source-tree scaffolding for `create-ever-zero` — stub files at `apps/create-ever-zero/src/bin.ts`, `scaffold.ts`, `prompts.ts`, `seed/{from-prompt,from-docs,blank}.ts`, `templates/ever.yml.ts`, and the `templates/dotever/` skeleton emitter (`instructions.md`, `state.json`, `kit/`, `journal/`, `evals/`), each delegating to `@ever-zero/core` and throwing until implemented (plan Project Structure).

- **T009** [P] [DONE] Add the source-tree scaffolding for the CLI on-ramps — stub files at `apps/cli/src/commands/init.ts` (the `0 init` oclif verb) and `apps/cli/src/bare/dispatch.ts` (the bare-`0` three-branch dispatcher), each importing from `@ever-zero/core` and throwing until implemented (plan Project Structure; contract `cli-surface.md`).

- **T010** [DONE] Add the shared test fixtures under `packages/core/test/fixtures/` — `empty-dir/` (truly empty), `git-empty-dir/` (a bare `.git/` only, for the CL-5 "empty" definition), `has-content/` (a `docs/` tree with front-matter Markdown + a `media/` images folder + a prose/PDF folder, mirroring quickstart Scenario B), `nextjs-app/` (a `next.config.mjs` + `package.json` with `next` dep + an `app/page.tsx` host file, for detection + non-destructiveness), `astro-app/` (an `astro.config.mjs`), `unrecognized-app/` (a bare `package.json` with no Next/Astro signal, CL-3), `dup-config-folder/` (two accepted config names in one folder, FR-021), and `seed-docs/` (a docs folder for the `create-ever-zero` docs-seed path). Depends on T007 type exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Directory classification & framework detection

- **T011** [P] [DONE] Write `packages/core/test/classify-dir.test.ts` — `classifyDirectory(cwd)` returns the discriminated `DirectoryClassification` (data-model §2): the `empty-dir` fixture → `{ kind: 'empty' }` (FR-008/FR-009), `has-content` → `{ kind: 'has-content', content }` (FR-008/FR-010), `nextjs-app` → `{ kind: 'detected-app', detection }` (FR-008/FR-011). Assert the scan does **no model call** and reads no file *contents* beyond classification (NFR-005, D2). Encode CL-1 (content+app overlap precedence) and CL-5 ("empty" by file vs. Git status, using `git-empty-dir`) as `it.todo`/skipped assertions pending Governance. Must fail (stub throws).

- **T012** [P] [DONE] Write `packages/core/test/detect.test.ts` — `detectApp(cwd)` returns `DetectionResult` (data-model §3): `nextjs-app` → `{ framework: 'nextjs', signals: [{ source: 'next.config', detail: 'next.config.mjs' }, …] }`; `astro-app` → `{ framework: 'astro', … }`; `signals` non-empty whenever `framework !== null` (FR-011); `unrecognized-app` → `{ framework: null }` and MUST NOT enter the detected-app branch (CL-3 as a flagged TODO). Surfaces `notes` (e.g. "Contentful SDK", "DATABASE_URL in env", §71.2). Must fail.

### Autodiscovery & config-name rules

- **T013** [P] [DONE] Write `packages/core/test/autodiscover.test.ts` — `autodiscover(cwd)` infers each folder's role from contents (data-model §9 table, FR-010/FR-022): front-matter Markdown → `collection` (`inferredFrom: 'front-matter-md'`), prose/PDF → `rag`, images → `assets`; a per-folder marker (`docs/.ever.yml` with `use: rag`) **overrides** inference (`inferredFrom: 'marker'`). Assert this only *classifies* — no indexing/grounding happens here (that is specs 003/004); CL-6 (eager-vs-lazy + consent) recorded as a TODO. Must fail.

- **T014** [P] [DONE] Write `packages/core/test/config-names.test.ts` — `resolveFolderConfig(folder)` accepts the six names of `ACCEPTED_CONFIG_NAMES` (extensionless parsed as YAML) and returns the single resolved path; the `dup-config-folder` fixture (two accepted names in one folder) **throws / fails fast** rather than guessing (FR-021, D6); at the repo root only `ever.yml` is valid and a bare `.ever` *file* at root is rejected as colliding with the `.ever/` directory (FR-020, D5). Must fail.

### `ever.yml` emitter & secrets-by-reference

- **T015** [P] [DONE] Write `packages/core/test/ever-yml.test.ts` against `contracts/ever-yml.schema.ts` — a minimal config (`site`/`git`/`model`/optional `output`) validates under `EverYmlSchema` and round-trips to **YAML** (not `.ts`); `.strict()` rejects unknown/function fields (FR-018, NFR-002); `assertNoInlineSecrets(rawYaml)` throws on an inlined `api_key:`/`token:`/`password:` and passes on a by-name reference (NFR-003, Principle 9). Assert the emitted root file name is `ever.yml` and never `ever.config.ts` (FR-018/FR-020). Must fail.

### The two load-bearing invariants

- **T016** [P] [DONE] Check `apps/create-ever-zero/test/scaffold.e2e.test.ts` — the `DataRepo` produced by `scaffold()` (and by `initInPlace()`) contains **zero application-code files**: no `src/`, components, styles, or `*.config.ts`; only `ever.yml`, `.ever/`, and (optional) seed content (FR-004, NFR-001, data-model §6 hard invariant). The check must fail if an application source file appears.

- **T017** [P] [DONE] Write `apps/cli/test/init-in-place.test.ts` — the **non-destructiveness invariant** (FR-014, NFR-004, D8): snapshot the `nextjs-app` fixture tree (sha256 per pre-existing file) **before** `initInPlace(cwd)`, run it, then assert (a) exactly `.ever/` + root `ever.yml` were added (`OnRampResult.createdPaths`), (b) every pre-existing file is **byte-for-byte unchanged**, and (c) NO new repository was created (`git remote` unchanged) (FR-013/FR-015/FR-016). Must fail.

### On-ramp surface (contract) tests

- **T018** [P] [DONE] Write `packages/core/test/scaffold.test.ts` against `scaffold(inputs)` from `contracts/onramp.contract.ts` — given `ScaffoldOnboardingInputs` it produces an `OnRampResult { root, createdPaths, committed: true, configPath: '<root>/ever.yml' }` with `ever.yml` + `.ever/` and **one** commit (FR-001/FR-003); `seed.kind: 'docs'` grounds the repo in the `seed-docs` fixture (FR-005); `seed.kind: 'prompt'` prepares to ground in intent (FR-006); `seed.kind: 'blank'` still yields a valid committed repo (FR-007). `gitHost`/`modelServing` are written as **tokens** to `ever.yml`, never as secrets (NFR-003). CL-4 (offline / no Git host) and CL-2 (re-run over existing target) recorded as TODOs. Must fail.

- **T019** [P] [DONE] Write `packages/core/test/init-in-place.unit.test.ts` — `initInPlace(cwd)` is idempotent in intent and adds only the two paths; identical effect whether reached by `0 init` or by the detected-app "init in place" choice (research D8/D10). The byte-level host-app assertion lives in T017; this unit test pins the `OnRampResult` shape and the CL-2 re-run `[NEEDS CLARIFICATION]` as a skipped assertion. Must fail.

### CLI dispatcher & verb integration tests

- **T020** [P] [DONE] Write `apps/cli/test/bare-dispatch.test.ts` — the bare-`0` three-branch decision table (contract `cli-surface.md` §2): `empty` → runs the scaffold flow (FR-009, does NOT open the console against nothing); `has-content` → autodiscover/ground (FR-010); `detected-app` → reports detection and presents the three `DetectedAppChoice`s (FR-011/FR-012). Assert choice **(a)** routes to `initInPlace()`, **(b)**/**(c)** are stubbed out to specs 015/014. CL-1/CL-3 overlap+fallthrough recorded as TODOs. Must fail.

- **T021** [P] [DONE] Write `apps/create-ever-zero/test/scaffold.e2e.test.ts` (§65.3 `create-ever-zero → e2e`) — drive `npx create-ever-zero <name>` end-to-end over the contract in `cli-surface.md` §1: answering the prompts (name; seed a/b/c; Git host; who-serves-the-model) yields `<name>/` containing a committed `ever.yml` + `.ever/` with the `.ever/` skeleton (`instructions.md`, `state.json`, `kit/`, `journal/`, `evals/`), and the file list contains no application code (FR-001/FR-002/FR-003, AS-1, AS-7). Depends on fixtures (T010). Must fail.

- **T022** [P] [DONE] Write `apps/cli/test/init-verb.test.ts` — the `0 init` oclif verb (contract `cli-surface.md` §3, FR-017): initializes in place in the current repo with **no** new repo, emits the verbatim success output ("+ added .ever/ + ever.yml to THIS repo · your app untouched" / "✓ Ever Zero now renders alongside what you have"), and exits `0` after a single reviewable commit (FR-016, Principle 10). Must fail.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` shared on-ramp engine (no app dependency — implement first)

- **T023** [DONE] Implement config-name rules in `packages/core/src/onramp/config-names.ts` — export `ACCEPTED_CONFIG_NAMES` and `ROOT_CONFIG_NAME`, and implement `resolveFolderConfig(folder)`: return the single accepted config path (extensionless parsed as YAML), **fail fast** on two accepted names in one folder, and reject a bare `.ever` *file* at the repo root (FR-020/FR-021, D5/D6). Makes T014 green. No cross-module dependency.

- **T024** [P] [DONE] Implement the `ever.yml` emitter in `packages/core/src/onramp/ever-yml.ts` — build the minimal `EverYml` (`site`/`git`/`model`/`output`) from `ScaffoldOnboardingInputs`, validate with `EverYmlSchema` (`.strict()`), serialize to **YAML** via the `yaml` lib, and run `assertNoInlineSecrets` before any write so a credential can never be committed (FR-018, NFR-002/NFR-003). Makes T015 green. Depends on `contracts/ever-yml.schema.ts`.

- **T025** [P] [DONE] Implement framework detection in `packages/core/src/onramp/detect.ts` — `detectApp(cwd)` scans for `next.config.*` / `astro.config.*` / recognized `package.json` deps, returns `DetectionResult` with non-empty evidence-based `signals` for Next/Astro and `framework: null` for anything else (no detected-app branch on null), populating `notes` from env/SDK hints (FR-011, NFR-007, D3). Makes T012 green. No cross-module dependency.

- **T026** [P] [DONE] Implement autodiscovery inference in `packages/core/src/onramp/autodiscover.ts` — `autodiscover(cwd)` returns a `ContentSummary` mapping each root folder to a `FolderUse` via the §13.1 content-shape table (front-matter md → `collection`, prose/PDF → `rag`, images → `assets`), letting a per-folder marker override inference; classify only, do not index (FR-010/FR-022, D4). Makes T013 green. Depends on T023 (marker resolution via `resolveFolderConfig`).

- **T027** [DONE] Implement directory classification in `packages/core/src/onramp/classify-dir.ts` — `classifyDirectory(cwd)` runs the cheap deterministic scan (no model call) and returns the discriminated `DirectoryClassification`: `empty` (per the CL-5 default: file-content, ignoring a bare `.git/`), else `detected-app` when `detectApp` finds Next/Astro, else `has-content` via `autodiscover` (FR-008, NFR-005, D2). Encode the CL-1 overlap precedence as the flagged default (app signal wins, user always prompted). Makes T011 green. Depends on T025, T026.

- **T028** [DONE] Implement the scaffold writer in `packages/core/src/onramp/scaffold.ts` — `scaffold(inputs)`: resolve the seed (prompt / docs-folder / blank), emit the root `ever.yml` (via T024) and the `.ever/` skeleton, write **zero application code**, and create one commit through the injected `GitProvider` seam, returning `OnRampResult` (FR-001..FR-007, D7). Allow a purely-local commit when no host is configured (CL-4 default). Makes T016 (no-app-code) + T018 green. Depends on T024, T023.

- **T029** [DONE] Implement the in-place writer in `packages/core/src/onramp/init-in-place.ts` — `initInPlace(cwd)` adds **only** `.ever/` + root `ever.yml` to the current repo, never edits/deletes a pre-existing file, never creates a new repository, and commits once (FR-013/FR-014/FR-015/FR-016, NFR-004, D8). The writer's create-only discipline is what makes the byte-for-byte snapshot test pass. Makes T017 + T019 green. Depends on T024, T023, T028 (shared `.ever/` skeleton emitter).

- **T030** [DONE] Implement the public engine entry `packages/core/src/onramp/index.ts` — re-export `classifyDirectory`, `detectApp`, `autodiscover`, `scaffold`, `initInPlace`, `resolveFolderConfig`, `ACCEPTED_CONFIG_NAMES`, `ROOT_CONFIG_NAME`, and the contract types, so `create-ever-zero` and `cli` consume one surface (FR-023, D10). Depends on T023–T029.

### `apps/create-ever-zero` (thin adapter over the engine)

- **T031** [DONE] Implement the Ink onboarding prompts in `apps/create-ever-zero/src/prompts.ts` and the seed handlers `apps/create-ever-zero/src/seed/{from-prompt,from-docs,blank}.ts` — collect `ScaffoldOnboardingInputs` verbatim per §71.1 (`seed from… (a)/(b)/(c)`, `Git host?`, `who serves the model?`) and resolve each `SeedSource` (FR-002, FR-005/FR-006/FR-007, D9). Depends on T030.

- **T032** [DONE] Implement the `.ever/` template skeleton emitter in `apps/create-ever-zero/src/templates/dotever/` and the `ever.yml` template glue in `apps/create-ever-zero/src/templates/ever.yml.ts` — produce `instructions.md`, `state.json`, an empty curated `kit/`, `journal/`, and `evals/` (framework-managed, committed, reviewable; FR-019, §13.1). Reuses the engine's `ever.yml` emitter, no duplicate logic. Depends on T024, T030.

- **T033** [DONE] Implement the scaffolder orchestrator + bin in `apps/create-ever-zero/src/scaffold.ts` and `apps/create-ever-zero/src/bin.ts` — `npx create-ever-zero [name]` runs prompts (T031) → seed → `@ever-zero/core` `scaffold()` (T028) → emit the verbatim success line ("✓ created <name>/ · ever.yml + .ever/ committed"), exit `0` after one commit (FR-001/FR-003, contract `cli-surface.md` §1). Makes T021 green. Depends on T031, T032, T030.

### `apps/cli` (registers of the one `0` binary)

- **T034** [P] [DONE] Implement the `0 init` verb in `apps/cli/src/commands/init.ts` — the oclif verb calls `@ever-zero/core` `initInPlace(process.cwd())`, prints the verbatim "+ added .ever/ + ever.yml to THIS repo · your app untouched" / "✓ Ever Zero now renders alongside what you have", and exits `0` (FR-017, contract `cli-surface.md` §3). Makes T022 green. Depends on T030.

- **T035** [DONE] Implement the bare-`0` dispatcher in `apps/cli/src/bare/dispatch.ts` — call `classifyDirectory(cwd)` and route: `empty` → the scaffold flow (FR-009), `has-content` → autodiscover/ground (FR-010), `detected-app` → report detection then present the three `DetectedAppChoice`s with choice (a) → `initInPlace()` and (b)/(c) handed to specs 015/014 (FR-008/FR-011/FR-012, contract `cli-surface.md` §2). Makes T020 green. Depends on T030, T034 (shares the in-place path).

---

## Phase D — Integration (wire into kernel/runtime/CLI/host as relevant)

- **T036** [DONE] Wire the `GitProvider` seam into the commit path — thread the injected `GitProvider` (isomorphic-git for local init/commit, Octokit for hosted ops, per spec 008 / Appendix L.4) through `scaffold()` and `initInPlace()` so both on-ramps commit through the same swappable provider and never shell out to system `git`; record the chosen host as a **token** in `ever.yml` (D7, Principle 8). Updates `packages/core/src/onramp/scaffold.ts` + `init-in-place.ts`.

- **T037** [DONE] Wire the secrets-by-reference boundary into the emitter and onboarding — ensure `gitHost`/`modelServing` selections written by `scaffold()` are tokens resolved via the secrets provider at use-time, with `assertNoInlineSecrets` gating every `ever.yml` write so no credential is ever committed (NFR-003, Principle 9). Updates `packages/core/src/onramp/ever-yml.ts` and `apps/create-ever-zero/src/prompts.ts`.

- **T038** [DONE] Register the `0 init` verb and bare-`0` dispatcher into the oclif command surface — wire `apps/cli/src/commands/init.ts` and `apps/cli/src/bare/dispatch.ts` into the `0` binary's oclif config so `0 init` is a topic-routed verb and bare `0` invokes the dispatcher, confirming bare `0` and `0 init` share the same `ever.yml`, data repo, and engine (NFR-006, §70). Touches `apps/cli/package.json` (oclif config) + the `0` entry.

- **T039** [DONE] Add the workspace wiring so all three targets build and test from the repo root — confirm `apps/create-ever-zero`, `apps/cli`, and `packages/core` are registered in `pnpm-workspace.yaml` and the build pipeline (`build`, `test`, `typecheck`), and that `@ever-zero/core` resolves from both apps (quickstart prereqs). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T040** [P] [DONE] Author `apps/create-ever-zero/README.md` and a `packages/core/src/onramp/README.md` from `quickstart.md` — the three on-ramps (empty → scaffold, content → autodiscover, detected app → in-place init), the prompt sequence, and the verification walkthrough including a check for application code in the generated files (FR-001/FR-004/FR-023). Docs-only.

- **T041** [P] [DONE] Add the zero-app-code guardrail as a CI assertion — `apps/create-ever-zero/test/no-app-code.test.ts` (e2e) asserting a fresh scaffold output contains no `src/`/component/style/`*.config.ts` file and that the root config is `ever.yml` not `ever.config.ts`, wired into the `test` script so the build fails if a starter file ever leaks in (FR-004, FR-018, NFR-001/NFR-002; plan Complexity & Risks "Principle 1 is the constitutional risk to watch"). Edge case / guardrail.

- **T042** [P] [PARTIAL] Add the branch-decision performance assertion in `packages/core/test/classify-perf.test.ts` — instrument `classifyDirectory` so the branch decision is a pure filesystem scan with **no model call and no network**, asserting it returns within a tight budget on a large fixture so the empty-folder → grounded-site path "feels effortless" (NFR-005, D2). Edge case / perf.

- **T043** [P] [DONE] Record the six open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to research.md — CL-1 overlap precedence (`packages/core/src/onramp/classify-dir.ts`, T027), CL-2 re-run over existing `.ever/` (`packages/core/src/onramp/init-in-place.ts` + `scaffold.ts`, T028/T029), CL-3 non-Next/Astro fallthrough (`packages/core/src/onramp/detect.ts`, T025), CL-4 offline / no Git host (`packages/core/src/onramp/scaffold.ts`, T028/T036), CL-5 "empty" definition (`packages/core/src/onramp/classify-dir.ts`, T027), and CL-6 eager-vs-lazy indexing + consent (`packages/core/src/onramp/autodiscover.ts`, T026). Docs/comments.

- **T044** [P] [DONE] Add the no-vendor / single-source-of-truth audit — `packages/core/test/onramp-single-source.test.ts` (or lint rule) asserting (a) neither `apps/create-ever-zero` nor `apps/cli` re-implements classification/detection/autodiscovery — both import them from `@ever-zero/core` (FR-023, D10), and (b) `@ever-zero/core/onramp` imports no baked-in Git host / model SDK (Principle 8, NFR-006). Edge case / guardrail.

- **T045** [P] [DONE] Add the autodiscovery marker-override + fail-fast edge tests in `packages/core/test/autodiscover-edge.test.ts` — a folder whose marker contradicts its content-shape inference (`use:` override wins, FR-022), and a folder with mixed content plus a `schema:`/`route:`/`describe:` marker; reconfirm duplicate-config fail-fast at folder scope (FR-021). Edge case. *As built:* covered by `apps/create-ever-zero/test/onramp.unit.test.ts` ("a per-folder marker OVERRIDES inference" + "propagates DuplicateConfigError from a marked folder").

---

## Phase F — As-built alignment & new additive seams (added during spec↔code alignment)

> These tasks were added to bring the spec into line with the shipped code (no task above removed, no ID reused). They cover the engine-relocation follow-up and the additive seams the implementation introduced.

- **T046** **[M2]** Relocate the shared on-ramp engine from `apps/create-ever-zero/src/onramp/` to `@ever-zero/core/src/onramp/` and re-export from both apps (the original T001/T023–T030 home, D10/D12). Resolve every `TODO(M2)` marker across `classify-dir.ts`, `detect.ts`, `autodiscover.ts`, `config-names.ts`, `ever-yml.ts`, `scaffold.ts`, `contract.ts`, `git/provider.ts`. After the move, `apps/create-ever-zero/src/onramp/index.ts` and `apps/cli` consume `@ever-zero/core/onramp` (FR-023, FR-038). Outstanding. (research "Known gaps" #1)

- **T047** **[M2]** Collapse the CLI's second classification gate — once T046 lands, have `apps/cli/src/repo-context.ts` / `apps/cli/src/dispatch.ts` consume `classifyDirectory`/`detectApp` from `@ever-zero/core/onramp` instead of re-implementing the scan, so bare `0` and the engine cannot drift (FR-023, D10). Keep the 4th `ever-repo → console` branch (FR-024). Outstanding.

- **T048** [P] [DONE] Document + test the **fourth bare-`0` branch** `ever-repo → console` (FR-024) — `apps/cli/test/repo-context.test.ts` already asserts `dirState: "ever-repo"` → `{ kind: "console" }`, that a lone `ever.yml` is not an Ever Zero repo, and that `ever-repo` wins over a co-present framework. Done.

- **T049** [P] [DONE] Cover the **additive bin surface** (FR-037) — `--name`/`--target-dir`/`--yes`/`--help`/`--version`/`--`, unknown-flag tolerance, and non-interactive defaults — in `apps/create-ever-zero/test/onramp.unit.test.ts` ("bin arg parsing + non-interactive onboarding") and the `bin.ts` `parseArgs`/`USAGE`. Done.

- **T050** [P] [DONE] Cover the **hardened secrets gate** (NFR-009) — `DEFAULT_SECRET_PATTERNS` (provider-key prefixes), tighten-only `assertNoInlineSecrets`, and the render-time gate — in `apps/create-ever-zero/test/onramp.unit.test.ts` ("the secrets gate…" cases). Done.

- **T051** [P] [DONE] Cover the **configurable, extend-only options** (NFR-010) — `DetectOptions.extraDepSignals`/`extraNoteHints`, `AutodiscoverOptions.extraIgnoredDirs`/`frontMatterSniffBytes`, `ClassifyOptions`, `CollectDocsOptions` — and the exported recognition sets. Engine modules expose them; `onramp.unit.test.ts` exercises detection/autodiscovery defaults. Done (additive surface verified by typecheck + unit tests).

- **T052** [P] [DONE] Cover the **writer hardening** (FR-033/FR-034) — `resolveInsideRoot` path-escape refusal, duplicate-planned-path fail-fast, create-only refuse-to-overwrite, and the blank-name guard — in `apps/create-ever-zero/test/onramp.unit.test.ts` ("scaffold writer non-destructiveness") + `scaffold.e2e.test.ts`. Done.

- **T053** [P] [DONE] Cover **detection precision** (FR-027/FR-028) — disabled/backup `*.config.*` exclusion via `CONFIG_EXTS`, dep scan across dependencies/devDependencies/peerDependencies, malformed-`package.json` guard, and notes/null fall-through — in `apps/create-ever-zero/test/onramp.unit.test.ts` ("framework detection" cases). Done.

- **T054** **[M2]** [FOLLOW-UP] [DONE] Converge the CLI `0 init` verb onto the engine `initInPlace` and surface the §71.2 verbatim success lines ("+ added .ever/ + ever.yml to THIS repo · your app untouched" / "✓ Ever Zero now renders alongside what you have"), so the CLI verb and the detected-app choice (a) produce the same `.ever/` skeleton and output (contract `cli-surface.md §3`; research "Known gaps" #2/#3). **Done:** `apps/cli/src/commands/init.ts` now imports `initInPlace` from `create-ever-zero` (added as a `ever-zero-cli` dependency, FR-038) and routes `0 init` through it — the full `.ever/` skeleton (`instructions.md` + `state.json` + `kit/` + `journal/` + `evals/`) + a root `ever.yml` committed as ONE reviewable commit through the GitProvider seam, byte-for-byte non-destructive (NFR-004), with the verbatim FR-016 lines surfaced as `output.report`. Idempotent envelope preserved (already-init ⇒ `already:true`). Proven by the LIVE acceptance test `apps/cli/test/commands/init-verb.test.ts` (drives `makeContext` → real `Init.oneShot`: full-skeleton set == engine `initInPlace`, a real 40-char HEAD commit, host app untouched, verbatim lines, idempotency).

- **T055** **[M2]** [FOLLOW-UP] Pin the isomorphic-git version and add a real-provider integration test for `apps/create-ever-zero/src/git/provider.ts` (the `TODO(M2)` in that file: documented signatures followed but unverified). Tests currently inject a fake provider; the real adapter is not exercised in CI (research "Known gaps" #4). Outstanding.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T009 precede all of Phase B and C. T010 (fixtures) depends on T007 (engine stub exports) and gates the integration/e2e tests T011–T022.
- **TDD ordering:** every Phase B test (T011–T022) is authored *red* before its Phase C counterpart. Specifically: T011→T027, T012→T025, T013→T026, T014→T023, T015→T024, T016→T028, T017→T029, T018→T028, T019→T029, T020→T035, T021→T033, T022→T034.
- **Shared engine before app adapters:** the `@ever-zero/core` engine (T023–T030) blocks every app task (T031–T035) — `create-ever-zero` and the CLI are thin adapters over the single source of truth (D10).
- **Engine internal chain:**
  - T023 (config-names) blocks T026 (marker override) and is consumed by T028/T029 (write paths).
  - T024 (ever.yml emitter) blocks T028, T029, T032.
  - T025 (detect) + T026 (autodiscover) block T027 (classification composes them).
  - T028 (scaffold writer) blocks T029 (shared `.ever/` skeleton) and T035 (bare-`0` scaffold branch).
  - T030 (index re-export) depends on T023–T029 and blocks all of T031–T035.
- **App chains:** T031 + T032 block T033 (`create-ever-zero` orchestrator). T034 (`0 init`) and T035 (dispatcher) both wrap `initInPlace`; T035 depends on T034.
- **Integration after core:** T036 (Git seam) + T037 (secrets) update T028/T029/T024; T038 (oclif registration) depends on T034/T035; T039 (workspace) can land once all three packages compile (after T030 + T033 + T035) but before the full suite runs green.
- **Polish last:** T040–T045 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup manifests & configs (after T001 core manifest exists):**
```
T002 [P]  apps/create-ever-zero/package.json
T003 [P]  apps/cli/package.json
T004 [P]  packages/core/tsconfig.json
T005 [P]  create-ever-zero + cli tsconfig.json
T006 [P]  vitest configs (core + create-ever-zero + cli)
T007 [P]  packages/core/src/onramp/* stubs
T008 [P]  apps/create-ever-zero/src/* stubs
T009 [P]  apps/cli/src/* stubs
```
Different files, no shared state — run together. (T010 fixtures follow once T007 stubs resolve.)

**Batch 2 — Tests-first, written red in parallel (after T010):**
```
T011 [P]  core/test/classify-dir.test.ts
T012 [P]  core/test/detect.test.ts
T013 [P]  core/test/autodiscover.test.ts
T014 [P]  core/test/config-names.test.ts
T015 [P]  core/test/ever-yml.test.ts
T016 [P]  apps/create-ever-zero/test/scaffold.e2e.test.ts
T017 [P]  cli/test/init-in-place.test.ts        (non-destructiveness invariant)
T018 [P]  core/test/scaffold.test.ts
T019 [P]  core/test/init-in-place.unit.test.ts
T020 [P]  cli/test/bare-dispatch.test.ts
T021 [P]  create-ever-zero/test/scaffold.e2e.test.ts
T022 [P]  cli/test/init-verb.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins.

**Batch 3 — Independent engine modules (after the tests exist red):**
```
T024 [P]  core/src/onramp/ever-yml.ts
T025 [P]  core/src/onramp/detect.ts
T026 [P]  core/src/onramp/autodiscover.ts   (after T023 config-names)
```
T023 (config-names) lands first as it has no deps; these three converge at T027 (classify) / T028 (scaffold).

**Batch 4 — Polish (after Phase C/D green):**
```
T040 [P]  READMEs (create-ever-zero + core/onramp)
T041 [P]  create-ever-zero/test/no-app-code.test.ts  (zero-app-code CI guardrail)
T042 [P]  core/test/classify-perf.test.ts
T043 [P]  CL-1..CL-6 NEEDS-CLARIFICATION TODOs
T044 [P]  core/test/onramp-single-source.test.ts
T045 [P]  core/test/autodiscover-edge.test.ts
```
