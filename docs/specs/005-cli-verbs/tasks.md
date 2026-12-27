# Tasks: The 0 CLI command surface (oclif + teaching)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `apps/cli` (the `0` binary — the oclif verb tree and dispatch, the two-register decision, the `EverCommand` base, append-on-teach journalling, repo-context gating, and the runtime plugin-contributed verb path). The Ink console *internals* (feature 006), the scaffold/init/autodiscovery branch (feature 011), the shadow proxy/parity loop (feature 014), render/build/deploy internals (features 003/004/010), plugin loading mechanics (`@ever-zero/kernel`, feature 001), and the model's diff-placement reasoning (Agent/data-repo features) all live in other features and are out of scope here — this feature owns only the **surface that fronts them**.
>
> **v2 delta in these tasks:** (1) **REMOVE `0 content update`** — there is no content field-write verb; editing content IS teaching (§24.4/§38.1). The former `content.ts` escape hatch is replaced by `import.ts` + `validate.ts` (non-teaching data verbs) and `memory.ts` (the guidance-only direct-edit escape hatch). (2) **ADD the teaching verbs `0 init` / `0 memory <edit>` / `0 validate`** (§38.1 Table 30). (3) **ADD the Vercel-parity ops verbs** `0 pull` + `0 domains` and the v2 env action set / deploy flags — but their **detailed semantics are owned by `034-cli-ops-verbs`**; here we only register them in the tree and cross-reference 034. The Skills/Memory/Tools primitives are `027-agentic-primitives`; the journal/replay loop is `013-self-improvement`. Tasks marked **[v2]** are new or substantially changed for this delta.
>
> **SHIPPED RECONCILIATION (v2 alignment pass — supersedes (1) above additively, removes nothing).** The shipped CLI did NOT delete `content.ts`. Instead it **RETAINED a SCOPED `0 content <import|validate>`** topic (no `update` action) AND added a top-level `0 validate`; there is no standalone `0 import` (ingest = `0 content import`). The firm invariant — **no `0 content update` field-write** — is still upheld. Additional shipped verbs/seams the original tasks did not enumerate are captured as NEW tasks **T051–T059** (Phase F): `0 agents`, `0 migrate`, the scoped `0 content` topic, the universal `--profile` overlay, the `requiresBoot` guard, the `JournalEntry.sideEffecting` flag + replay exclusion, the `0 replay` target triple, the standardized "not an Ever Zero repo" exit-code-2 outcome, and the (open) type-level read-only base. See the spec's RESOLVED clarifications and research.md "Known gaps / follow-ups".
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **STATUS LEGEND (v2 shipped pass):** a task prefixed **`[DONE]`** is realized in the shipped `apps/cli` (the file/behavior exists, possibly with `TODO(M2)` stubs that keep the contract shape — see research.md "Known gaps / follow-ups"). A task prefixed **`[DONE·VARIANT]`** shipped, but with a reconciled shape that differs additively from the original task text (the differences are documented inline and in the spec's RESOLVED clarifications — nothing was removed). Unmarked tasks are still open. NEW tasks added in this pass are numbered **T051+** (no existing task is renumbered or removed).

---

## Phase A — Setup (package.json, tsconfig, deps, src scaffolding stubs)

- **[DONE·VARIANT] T001** Create the `apps/cli` package manifest at `apps/cli/package.json` — name `@ever-zero/cli`, `type: module`, `bin: { "0": "./bin/run.js" }`, **(SHIPPED VARIANT: the package ships as name `"0"` — not `@ever-zero/cli` — with `bin: { "0": "./dist/bin/run.js" }` (built output), oclif `topicSeparator: " "` (space, not `:`), and deps incl. `@ever-zero/catalog`/`@ever-zero/plugin`/`ajv`/`zod` beyond the planned set; the fixed-substrate constraint still holds — no Git host/model SDK/render/deploy vendor baked in.)** an `oclif` config block (`commands` dir, `topicSeparator: ":"`, `plugins: ["@oclif/plugin-plugins"]`, `default` command for bare `0`), dependencies `@oclif/core` + `@oclif/plugin-plugins` (routing/flags/runtime plugin tree, plan "Key direct dependencies"), `ink` (console launch only), a YAML parser for `ever.yml`, workspace deps `@ever-zero/kernel` / `@ever-zero/core` / `@ever-zero/runtime` (types/resolution only), and `vitest` devDep. Assert NO Git host / model SDK / render engine / deploy target dependency baked in beyond the fixed substrate (NFR-005, plan "does not itself contain", Constitution Principle 8).

- **T002** [P] Add `apps/cli/tsconfig.json` extending the repo base config (`../../tsconfig.base.json`) with `include: ["src"]` and project references to `../../packages/kernel`, `../../packages/core`, and `../../packages/runtime` as **types only** (no vendor edge), so the CLI imports the provider sockets without a runtime dependency on their internals (plan "imported as types"; NFR-010).

- **T003** [P] Add `apps/cli/vitest.config.ts` wiring Vitest over `apps/cli/test/` (unit) and a separate project/config for the `apps/cli/test/e2e/` oclif command tree, plus a `typecheck` (`tsc --noEmit`) script for the `ReadOnlyCommand`/`TeachingCommand` negative-write fixtures (plan Testing row; contract `cli-command.ts`).

- **T004** [P] Add the oclif entrypoint at `apps/cli/bin/run.js` (and `bin/dev.js`) that boots `@oclif/core` `run()` → `flush()` and routes into `src/index.ts` (plan Project Structure; §70 "single oclif binary").

- **T005** [P] Add the substrate scaffolding stubs (each exporting `{}` / `throw new Error('not implemented')`) at `apps/cli/src/index.ts`, `dispatch.ts`, `base-command.ts`, `journal.ts`, `repo-context.ts`, and `console/launch.ts`, so imports resolve while Phase B tests are written red (plan Project Structure `src/*`).

- **[DONE·VARIANT] T006** [P] **[v2]** Add the command-tree stub files (typed `EverCommand` stubs that `throw 'not implemented'`) under `apps/cli/src/commands/` mirroring the plan's tree: `index.ts` (bare `0`), `init.ts`, the conventional/ops verbs `dev.ts`/`build.ts`/`deploy.ts`/`promote.ts`/`rollback.ts`/`alias.ts`/`inspect.ts`/`logs.ts`/`env.ts`/`link.ts`/**`pull.ts`**/**`domains.ts`** (the last two are v2 Vercel-parity adds), the extension verbs `add.ts`/`remove.ts`/`plugins.ts`, the v2 non-teaching data verbs **`import.ts`**/**`validate.ts`** and the guidance escape hatch **`memory.ts`** (these replace the removed `content.ts` — there is **no** `0 content update` verb in v2), the teaching verbs `teach/{fact,correct,forget,prefer,always,never,tone,learn,connect,goal,why}.ts`, the automation verbs `loop.ts`/`workflow.ts`/`schedule.ts`/`replay.ts`/`watch.ts`/`review.ts`/`eval.ts`, the adoption verbs `shadow/{index,promote}.ts`, and the operational verbs `ui.ts`/`login.ts`/`check.ts`/`config.ts`/`status.ts`. One file per verb in the catalog (`contracts/command-surface.ts`). **Do NOT create `content.ts`** (§24.4/§38.1). For `pull.ts`/`domains.ts` (and the v2 ops semantics of the existing ops verbs), the body is a thin registration that delegates to the `DeployTarget` provider per **`034-cli-ops-verbs`** — do not re-implement ops semantics here.
  - **SHIPPED VARIANT (no removal):** All verbs above shipped EXCEPT the disposition of `content`/`import`. The shipped CLI **retained a SCOPED `content.ts`** (`0 content <import|validate>`, no `update`) and did NOT create a standalone `import.ts`; bulk ingest is `0 content import`. A top-level `validate.ts` and `memory.ts` shipped as planned. The teaching verbs live FLAT under `commands/` (e.g. `commands/fact.ts`), not under a `teach/` subdir. Additionally shipped: `agents.ts` and `migrate.ts` (see new tasks T051/T052). The no-`content update` invariant is upheld (spec FR-009d).

- **[DONE·VARIANT] T006a** **[v2]** Update the typed contracts + data-model for the v2 delta. In `contracts/command-surface.ts`: **remove** the `content` (`0 content <update/import/validate>`) catalog entry; **add** `import` (`data-diff`, non-teaching, no destination), `validate` (`read-only`), `memory` (`data-diff`, direct-edit, `destination: instructions`, `appendsJournal: false`, `intent: false`), the `init` teaching facet (`destination: instructions+journal`), and the ops verbs `pull` + `domains` (`deploy` side-effect); update `env` action set to `<ls|add|update|rm|pull|run>` and `deploy` flags `--prebuilt`/`--target`. In `data-model.md` §3: add `init` to the teaching destinations and a `DirectEditVerb` (`memory`) + `DataVerb` (`import`/`validate`) note with the invariant **"no `content`/`content update` verb exists"**; cross-reference `034-cli-ops-verbs` (ops semantics), `027-agentic-primitives` (memory/skills/tools), `013-self-improvement` (journal). The `teaching-journal.schema.json` is unchanged (only model-interpreted verbs append). Gates the Phase B tests that read `command-surface.ts` (T010/T011/T012/T015/T019). Depends on the Phase 1 contracts existing.
  - **SHIPPED VARIANT (no removal):** The runtime catalog `apps/cli/src/command-surface.ts` and the contract `contracts/command-surface.ts` (this pass) reconcile to the shipped surface: the `content` entry is **RETAINED but SCOPED** to `import|validate` (not removed); `validate`/`memory`/`pull`/`domains`/`agents`/`migrate` are added; `env` carries `--env`, `deploy` carries `--prebuilt`/`--target`, `replay` carries `--model`/`--kit`/`--fork`. The `teaching-journal.schema.json` **was** updated this pass to add `instructions+journal` to the destination enum and the `sideEffecting` property (additive). Data-model adds the `agents`/`migrate`/`profile`/`requiresBoot`/`sideEffecting` seams (§10).

- **T007** **[v2]** Add the shared test fixtures under `apps/cli/test/fixtures/` — `repo-ever/` (an initialized Ever Zero repo: `ever.yml` + `.ever/` incl. `instructions.md` + `journal/`), `dir-empty/`, `dir-has-content/`, `dir-detected-app/` (a stub Next/Astro signal), a fake `ever-plugin-analytics` package contributing `0 analytics:report`, a fake `ever-plugin-ui` contributing `0 ui`, and a fake-`GitProvider`/`AgentProvider`/`DeployTarget`/`SecretsProvider` test double set (so verbs resolve sockets without a real vendor). Mirrors quickstart §1–10. Depends on T005/T006 stubs being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Two-register dispatch & repo-context

- **T008** [P] Write `apps/cli/test/dispatch.test.ts` — assert `register === "verb"` **iff** `argv[0]` matches a registered command, else `"console"` (data-model §1, FR-001); the bare-`0` branch table resolves purely from `RepoContext.dirState` with **no model call**: `empty → scaffold`, `has-content → autodiscover`, `detected-app → in-place-init offer`, `ever-repo → console` (FR-003, FR-004, acceptance #2, quickstart §1, Complexity "two-register seam"). Must fail (stub throws).

- **T009** [P] Write `apps/cli/test/repo-context.test.ts` — `repoContext(cwd)` returns `isEverRepo` true only when both `ever.yml` and `.ever/` are present, and classifies `dirState` over the four fixtures from T007 (data-model §1 `RepoContext`, FR-004). Cover the edge case: a non-scaffold verb run where `isEverRepo === false` surfaces a clear outcome + exit code — encode the open `[NEEDS CLARIFICATION]` (exact exit code) as a TODO/skipped assertion pending Governance (spec Clarification 1, edge case). Must fail.

### One-shot verb contract

- **T010** [P] Write `apps/cli/test/one-shot.test.ts` against `contracts/cli-command.ts` — every non-`session` `EverCommand.run()` returns a `VerbResult { ok, exitCode, output }` with machine-readable `output`, exits with a status code, and the `opensPrompt: false` invariant holds (no interactive prompt) (FR-002, FR-029/FR-030, acceptance #1, §70.3, quickstart §1/§11). Drive a representative read-only (`status`), deploy (`build`), and data-diff (`env`) verb. Must fail.

### Teaching destination & intent-not-CRUD

- **T011** [P] **[v2]** Write `apps/cli/test/teaching-destination.test.ts` — each teaching verb declares the destination from `command-surface.ts` Table 30: `fact`/`correct`/`forget` → `content`, `prefer`/`always`/`never`/`tone` → `instructions`, `learn` → `content+skills`, `connect` → `ever+skill`, `goal` → `loop-goal`, **`init` → `instructions+journal` (scaffold in place)** (FR-010, FR-009c, acceptance #4/#4b, quickstart §4); and every model-interpreted teaching verb routes its intent through `submitIntent(intent, ctx)` to the `AgentProvider` test double and proposes a reviewable diff — there is **no** `writeField(path,value)` path (FR-011, NFR-002, Complexity "must not become CRUD"). **v2 assertions:** there is **no `content` / `0 content update` command** in `command-surface.ts` (assert lookup returns undefined — acceptance #4a); `0 memory <edit>` is a **direct guidance edit** scoped to `.ever/instructions.md` that does **not** call `submitIntent` (it is the escape hatch, FR-009b/NFR-002); `0 validate` and `0 import` are **non-teaching** (no `submitIntent`, no `declaredDestination`). Must fail.

### Journal append-on-teach (the durability guarantee)

- **T012** [P] **[v2]** Write `apps/cli/test/journal.test.ts` — running all ten model-interpreted teaching verbs (`fact`, `correct`, `forget`, `prefer`, `always`, `never`, `tone`, `learn`, `connect`, `goal`) appends **exactly one** entry each to `.ever/journal/`, in order, with strictly increasing `index`; entries are append-only (never reordered/edited/deleted) and written through the `GitProvider` double, never a shelled-out `git` (FR-016, acceptance #5, NFR-003, data-model §4, Complexity "journal ordering is the durability guarantee"). Each entry validates against `contracts/teaching-journal.schema.json`. **v2 non-appenders:** `0 why` (read-only), `0 validate` (read-only), `0 memory <edit>` (direct guidance edit), and `0 import` append **none**; `0 init` **creates** the journal rather than appending a model-interpreted entry. (There is no `0 content update` to test — it does not exist.) Must fail.

### `0 why` read-only invariant

- **T013** [P] **[v2]** Write `apps/cli/test/why-readonly.test.ts` — `0 why <url>` **and `0 validate`** implement the `ReadOnlyCommand` contract: each `run(ctx)` is handed a `CommandContext` with `git`/`secrets` omitted, makes **zero** repo writes (HEAD unchanged, no journal entry), and `0 why` explains provenance (which facts/skills/data source produced the render) while `0 validate` reports schema/consistency results read-only (FR-015, FR-009a, NFR-006, acceptance #7/#4d, §70.5, quickstart §5). Add a `// @ts-expect-error` fixture proving `why` **and `validate`** cannot reach a write socket at compile time. Must fail.

### Bounded autonomy

- **T014** [P] Write `apps/cli/test/loop-budget.test.ts` — `0 loop`/`0 goal` (`AutonomousCommand.start`) **refuse to start** without a `LoopBudget` (eval-bar required); a reached ceiling (eval-bar / spend / tool-call / file-touch) surfaces `stoppedBy` as a traced event in `VerbResult.output`, never a silent continue (FR-017, NFR-004, acceptance #8, edge case "loop reaching its budget", data-model §5, §76.5, quickstart §6). Must fail.

### Conventional operator verbs (same-binary, secrets-by-name)

- **T015** [P] **[v2]** Write `apps/cli/test/operator-verbs.test.ts` — `build`/`deploy`/`promote`/`rollback`/`alias`/`inspect`/`logs`/`env`/`link`/**`pull`**/**`domains`** keep the Vercel/Git names + shapes (args/flags per `command-surface.ts`) and pass through to the `DeployTarget` double; switching the configured deploy target changes only `ever.yml` + `0 link`, not the verbs (FR-006, FR-029, NFR-008, acceptance #1/#1a, quickstart §3); `0 env <ls|add|update|rm|pull|run>` (v2 action set) manages secret **references** only — no secret value is written to `ever.yml` (NFR-009, quickstart §3). **Scope guard:** this test only asserts the verbs are **registered with the right names/shapes and delegate** to the provider — the **detailed ops semantics** (no-rebuild promote/rollback against `ever.output/`, `link`/`pull` split, provenance-rich logs/inspect, `--prebuilt`/`--target`) are owned and tested by **`034-cli-ops-verbs`**; reference, don't duplicate. Must fail.

### Runtime plugin-contributed verbs

- **T016** [P] Write `apps/cli/test/plugin-verb.test.ts` — after `0 add analytics` (install + `ever.yml` data-diff via the kernel double), the contributed `0 analytics:report` appears in `0 --help` with **no core rebuild**; `0 remove analytics` cleanly reverses it (verb gone + `ever.yml` line removed) (FR-007, FR-028, NFR-005, acceptance #14, quickstart §9, data-model §8). Cover the open `[NEEDS CLARIFICATION]`: a contributed verb name colliding with a core verb — encode the precedence rule as a TODO/skipped assertion pending Governance (spec Clarification 2, edge case). Must fail.

- **T017** [P] Write `apps/cli/test/ui-conditional.test.ts` — `0 ui` is **absent** from `0 --help` and errors as unknown until `0 add ui` installs `ever-plugin-ui`, after which `0 ui` is present and opens the dashboard backed by the workspace repo (FR-025, acceptance #15, data-model §8, quickstart §10, Complexity "0 ui availability is conditional"). Must fail.

### In-place init & escape hatch

- **T018** [P] **[v2]** Write `apps/cli/test/init.test.ts` — `0 init` on a non-Ever Zero repo adds `.ever/` + a root `ever.yml` in place without scaffolding a separate repo and without altering the existing app; re-running surfaces "already an Ever Zero repo" (FR-005, acceptance #3, quickstart §2); the actual scaffold/branch is delegated to feature 011 (assert the hand-off seam, not the scaffold). **v2 teaching facet:** assert `0 init` also scaffolds **`.ever/instructions.md` + the teaching journal** in place (the `CLAUDE.md`/`AGENTS.md` analogue) and is modeled as **one** verb with both the operator (FR-005) and teaching (FR-009c) effects (acceptance #4b, §38.1 Table 30); encode the open `[NEEDS CLARIFICATION]` (single `0 init` vs two) as a TODO/skipped assertion pending Governance. Must fail.

- **T019** [P] **[v2]** Write `apps/cli/test/data-verbs.test.ts` (replaces the former `content-escape-hatch.test.ts`) — assert the v2 content model: there is **no `0 content` / `0 content update` command** (`command-surface.ts` lookup is undefined; `0 content update` errors as unknown — acceptance #4a, FR-009, NFR-002); editing content is routed through the `teach/` verbs. The two surviving non-teaching data verbs are `0 import <source>` (ingest external sources, appends no journal entry — FR-009) and `0 validate` (read-only schema check, no writes, no journal entry — FR-009a). The **only** direct, non-intent edit verb is `0 memory <edit>`, scoped to `.ever/instructions.md` (guidance) and **never** content; it appends no model-interpreted journal entry but lands a reviewable Git diff (FR-009b, NFR-002, data-model §3, Complexity "must not become CRUD"). Must fail.

### Automation & adoption surface

- **T020** [P] Write `apps/cli/test/automation.test.ts` — `0 workflow <name>` runs the deterministic steps from `.ever/workflows/<name>` in order (FR-018, acceptance #9); `0 schedule "<cmd>" <cadence>` registers a `0` command on a cadence (FR-019, acceptance #10) — encode the open `[NEEDS CLARIFICATION]` (cadence grammar: named/cron/interval) as a TODO/skipped assertion (spec Clarification 5); `0 watch` regenerates on repo/source change (FR-021, acceptance #11); `0 replay [--since <tag>]` re-runs the journal **in order** over the current model+kit (FR-020, acceptance #6, quickstart §7) — encode the open `--model`/`--since`-vocabulary `[NEEDS CLARIFICATION]` as a TODO/skipped assertion (spec Clarification 3). Must fail.

- **T021** [P] Write `apps/cli/test/shadow.test.ts` — `0 shadow <url>` registers the proxy session surface (the proxy/parity loop is feature 014) (FR-023, acceptance #12); `0 shadow:promote <route...>` cuts the listed route(s) over with the origin as fallback and **refuses to promote a mutation route** via replay (e.g. `/cart`) (FR-024, NFR-007, acceptance #13, edge case "shadow on mutations", data-model §7, quickstart §8). Encode the variadic/glob-arity `[NEEDS CLARIFICATION]` as a TODO/skipped assertion (spec Clarification 6). Must fail.

### End-to-end command tree

- **T022** **[v2]** Write `apps/cli/test/e2e/verbs.e2e.ts` driving the full oclif tree end-to-end — `0 --help` lists every core verb in `contracts/command-surface.ts` (and no plugin verb until installed); a representative one-shot per side-effect class (`status` read-only, `build` deploy, `fact` data-diff+journal, `validate` read-only-no-journal, `memory` direct-guidance-edit, `loop` autonomous, bare `0` session-branch) exits with the right code and machine output; assert `0 content update` errors as unknown (no such verb) and that the v2 ops verbs `pull`/`domains` are present; the full quickstart §1–§11 walkthrough holds (FR-001, FR-002, FR-030). Depends on the fixtures (T007) and all unit specs (T008–T021) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Substrate (no command bodies yet — implement first)

- **T023** Implement `repo-context.ts` in `apps/cli/src/repo-context.ts` — `repoContext(cwd): RepoContext` as a cheap filesystem gate (no model call): detect `ever.yml` + `.ever/` → `isEverRepo`, classify `dirState` (`empty`/`has-content`/`detected-app`/`ever-repo`), and signal-scan for a detected app (`next`/`astro`) without owning the branch (data-model §1, research D1). Makes T009 green. No command dependency.

- **T024** Implement the two-register dispatcher in `apps/cli/src/dispatch.ts` — decide `register` (`"verb"` iff `argv[0]` is a registered command, else `"console"`); for the verb register hand off to the oclif command; for the console register branch on `RepoContext.dirState` and hand off to `console/launch.ts` (console) or the feature-011 seam (scaffold/autodiscover/in-place-init) — **without a model call** (FR-001, FR-003, FR-004, data-model §1, Complexity "two-register seam"). Makes T008 green. Depends on T023.

- **T025** Implement the `EverCommand` base in `apps/cli/src/base-command.ts` per `contracts/cli-command.ts` — the one-shot body returning `VerbResult { ok, exitCode, output }`, the `opensPrompt: false` invariant guard (a one-shot verb cannot open an interactive prompt), and machine-readable output emission; resolve the `CommandContext` sockets (`agent`/`git`/`deploy`/`secrets`) through `@ever-zero/kernel` (FR-002, FR-030, §70.3, contract `EverCommand`). Makes T010 green. Depends on the kernel resolution seam (types from feature 001).

- **T026** Implement append-on-teach journalling in `apps/cli/src/journal.ts` — `appendJournal(entry, ctx)` writes exactly one ordered `JournalEntry` (auto-assigned strictly-increasing `index`) to `.ever/journal/` through the `GitProvider` (never a shelled-out `git`), append-only (never reorder/edit/delete), conforming to `contracts/teaching-journal.schema.json` (FR-016, NFR-003, data-model §4, Complexity "journal ordering"). Makes the journal assertions in T012 green. Depends on T025 (context/sockets).

### Command bodies — base classes

- **T027** Implement the `TeachingCommand` base in `apps/cli/src/base-command.ts` (the teaching subclass) — `submitIntent(intent, ctx)` is the **only** repo-mutation path (hands the intent to the `AgentProvider`, returns the model-proposed `{ commit, diff }`); after the diff lands it calls `appendJournal` exactly once; carries `declaredDestination`; there is no direct field-write socket (FR-010, FR-011, NFR-002, contract `TeachingCommand`, Complexity "must not become CRUD"). Makes the intent-routing half of T011 + T012 green. Depends on T025, T026.

- **T028** [P] Implement the `ReadOnlyCommand` base in `apps/cli/src/base-command.ts` (the read-only subclass) — `run(ctx)` is typed with `git`/`secrets` omitted from `CommandContext` so a read-only verb is statically barred from every write socket; no `submitIntent`, no `appendJournal`, no `commit` (FR-015, NFR-006, contract `ReadOnlyCommand`). Makes the compile-time half of T013 green. Depends on T025.

- **T029** [P] Implement the `AutonomousCommand` base in `apps/cli/src/base-command.ts` (the autonomous subclass) — `start(goal, budget, ctx)` refuses to start unless a `LoopBudget` (eval-bar required) is supplied, wires the budget/tool-call/file-touch ceilings to the runtime, and surfaces a cap hit as a traced `stoppedBy` event in `VerbResult.output` (never a silent stop) (FR-017, NFR-004, data-model §5, contract `AutonomousCommand`, §76.5). Makes the refuse-uncapped + traced-stop half of T014 green. Depends on T025.

### Teaching verbs

- **T030** Implement the content teaching verbs `apps/cli/src/commands/teach/{fact,correct,forget}.ts` — each extends `TeachingCommand` with `declaredDestination: "content"`, submits its `text` intent through `submitIntent`, and appends one journal entry (FR-010, FR-016, quickstart §4). Makes the `content`-destination rows of T011 + T012 green. Depends on T027.

- **T031** [P] Implement the instructions teaching verbs `apps/cli/src/commands/teach/{prefer,always,never,tone}.ts` — each extends `TeachingCommand` with `declaredDestination: "instructions"` (→ `.ever/instructions.md`) and appends one journal entry (FR-010, FR-016, quickstart §4). Makes the `instructions`-destination rows of T011 + T012 green. Depends on T027.

- **T032** [P] Implement `apps/cli/src/commands/teach/{learn,connect,goal}.ts` — `learn <file|url>` → `content+skills` (FR-012), `connect <dsn>` → `ever+skill` with the DSN secret referenced **by name** (FR-013, NFR-009), `goal "<objective>"` → `loop-goal` (FR-014); each appends one journal entry (FR-016). Makes the remaining teaching rows of T011 + T012 green. Depends on T027.

- **T033** [P] Implement `apps/cli/src/commands/teach/why.ts` — extends `ReadOnlyCommand`; explains a render's provenance (facts/skills/data source) and makes zero repo writes, appends no journal entry (FR-015, NFR-006, quickstart §5). Makes the runtime half of T013 green. Depends on T028.

### Conventional, extension, automation, adoption & operational verbs

- **T034** [P] **[v2]** Implement the conventional operator/ops verbs `apps/cli/src/commands/{dev,build,deploy,promote,rollback,alias,inspect,logs,env,link,pull,domains}.ts` — each extends `EverCommand`, mirrors the args/flags from `command-surface.ts` (incl. the v2 adds `pull`, `domains`, env action set `<ls|add|update|rm|pull|run>`, deploy flags `--prebuilt`/`--target`), and **delegates to the resolved `DeployTarget` provider**; `env` manages secret **references** in `ever.yml` + the target env store, never values (FR-006, FR-029, NFR-008, NFR-009, quickstart §3). **Scope guard:** implement only the **registration + delegation** here; the **ops behavior contract** (no-rebuild promote/rollback against `ever.output/`, `link`/`pull` split, provenance-rich logs/inspect, per-env model selection) is owned by **`034-cli-ops-verbs`** and the `DeployTarget` provider (`010-deploy-targets`) — do not re-implement. Makes T015 green. Depends on T025.

- **T035** [P] **[v2]** Implement the extension-management verbs `apps/cli/src/commands/{add,remove,plugins}.ts` — `add <name>` installs + wires `ever.yml` (a reviewable data diff) by delegating to `@ever-zero/kernel`; `remove <name>` uninstalls + unwires; `plugins <install|list|remove>` is the lower-level oclif surface (FR-007, FR-008, FR-028, NFR-005, quickstart §9/§11). **Do NOT implement `content.ts`** — there is no `0 content update` verb in v2. Makes the install/remove half of T016. Depends on T025.

- **[DONE·VARIANT] T035a** [P] **[v2]** Implement the non-teaching data verbs + guidance escape hatch `apps/cli/src/commands/{import,validate,memory}.ts` — `import <source>` ingests external sources into the repo (no journal entry, FR-009); `validate` extends `ReadOnlyCommand` and checks the repo against its schemas read-only, flagging stale/contradictory facts, with **zero** writes and **no** journal entry (FR-009a, NFR-006); `memory <edit>` is the **only** direct, non-intent edit verb — it edits `.ever/instructions.md` (guidance) directly, never content, and appends no model-interpreted journal entry but lands a reviewable Git diff (FR-009b, NFR-002, §38.1 Table 30). Makes T019 green (and the `validate` half of T013). Depends on T025, T028 (`ReadOnlyCommand` for `validate`).
  - **SHIPPED VARIANT (no removal):** `validate.ts` and `memory.ts` shipped as written. Ingest shipped as **`0 content import`** under a scoped `content.ts` topic (no standalone `import.ts`); `validate.ts` and `content.ts` extend `EverCommand` with `requiresBoot = false` and enforce read-only **at the body level** (no `ReadOnlyCommand` Omit-context subclass yet — see research.md "Known gaps / follow-ups" #1). `memory.ts` writes via `RepoMemoryOps`. The no-`content update` invariant holds (spec FR-009d).

- **T036** [P] Implement the automation verbs `apps/cli/src/commands/{loop,workflow,schedule,replay,watch,review,eval}.ts` — `loop "<goal>"` extends `AutonomousCommand`; `workflow <name>` runs `.ever/workflows/<name>` steps in order; `schedule "<cmd>" <cadence>` registers a `0` command on a cadence; `replay [--since <tag>]` re-runs the journal in order over the current model+kit; `watch` regenerates on change; `review`/`eval` are one-shots (FR-017–FR-022). Makes T020 + the autonomous half of T014 green. Depends on T029, T026.

- **T037** [P] Implement the adoption verbs `apps/cli/src/commands/shadow/{index,promote}.ts` — `shadow <url>` registers the proxy session surface (proxy/parity loop = feature 014); `shadow:promote <route...>` (variadic) cuts route(s) over with origin fallback and refuses to promote a mutation route via replay (FR-023, FR-024, NFR-007, data-model §7, quickstart §8). Makes T021 green. Depends on T025.

- **T038** [P] **[v2]** Implement the operational verbs `apps/cli/src/commands/{init,ui,login,check,config,status}.ts` — `init` delegates in-place init to feature 011 (FR-005) **and** scaffolds `.ever/instructions.md` + the teaching journal in place (the teaching facet, FR-009c, §38.1 Table 30) as **one** verb; `login` authenticates to the hosted platform or a Git host with the same binary (FR-026, NFR-008); `check`/`config`/`status` are diagnostics / `ever.yml` read-set / what-is-live (FR-027); `ui` is surfaced from the optional plugin path, not as a built-in (FR-025). Makes T017 + T018 green. Depends on T025, T035 (plugin path for `ui`).

### Wire the tree

- **T039** Implement the binary entry + command registration in `apps/cli/src/index.ts` and `apps/cli/src/commands/index.ts` — register the bare-`0` default command (→ `dispatch.ts`) and the full verb tree (oclif `commands`/topic routing for `<topic>:<cmd>`), so `0 --help` renders the catalog from `command-surface.ts` and verbs route to their bodies (FR-001, FR-028, §70). **[v2]** Assert `0 --help` includes the v2 verbs (`init`, `memory`, `validate`, `import`, `pull`, `domains`) and **excludes** any `content` verb. Makes T022 green. Depends on T023–T038 (incl. T035a).

---

## Phase D — Integration (wire into kernel/runtime/host as relevant)

- **T040** Wire `0 add/remove`/`0 plugins` into `@ever-zero/kernel`'s discovery + grant + manifest-read path so an installed `ever-plugin-NAME` contributes its `0 <topic>:<cmd>` to the oclif tree at **install time with no core rebuild**, and `0 remove` reverses both the install and the `ever.yml` wiring (FR-007, FR-028, NFR-005, §70.4, quickstart §9). Makes the help-tree half of T016 green. Updates `apps/cli/src/commands/{add,remove,plugins}.ts` + the oclif plugin config in `apps/cli/package.json`.

- **T041** Wire the optional `ever-plugin-ui` so `0 ui` is **absent** from `0 --help` until `0 add ui`, then routes to the dashboard backed by the workspace repo — surfaced via the same runtime-plugin path as any contributed verb, never a built-in (FR-025, §71.5, quickstart §10). Makes T017 green end-to-end. Confirms `apps/cli/src/commands/ui.ts` is plugin-gated, not core-registered.

- **T042** Wire the bare-`0` console + scaffold hand-offs in `apps/cli/src/console/launch.ts` and the feature-011 seam — `console/launch.ts` is a **stub** that hands the resolved repo to feature 006's Ink console; the `empty`/`has-content`/`detected-app` branches hand off to feature 011's scaffold/autodiscover/in-place-init (this feature owns only the dispatch, not the console/scaffold internals) (FR-003, FR-004, plan "console internals = feature 006", Complexity "two-register seam"). Updates `apps/cli/src/dispatch.ts` to thread `RepoContext` to the right seam.

- **T043** Thread the `DeployTarget`/`GitProvider`/`AgentProvider`/`SecretsProvider` sockets through `CommandContext` at the kernel boundary so every verb body resolves providers (not vendor SDKs) and `0 link` + the provider are the only difference between a self-owned target and the hosted platform — both as `ever.yml` lines (FR-006, NFR-008, plan "same binary, both targets"). Updates `apps/cli/src/base-command.ts` context resolution.

- **T044** Add the workspace + build-pipeline wiring so `apps/cli` builds, tests, and links from the repo root — register `apps/cli` in `pnpm-workspace.yaml` and the Turborepo pipeline (`build`/`test`/`typecheck`/`e2e` tasks), and confirm the `0` bin links from `apps/cli/bin/run.js` (quickstart Prereqs). Touches root `pnpm-workspace.yaml` / `turbo.json` / `package.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T045** [P] Author `apps/cli/README.md` from `quickstart.md` — the two registers, the conventional + teaching + automation + adoption verb groups, the journal/replay relationship, runtime plugin verbs, and the verification walkthrough (§70, quickstart §1–§11). Docs-only.

- **T046** [P] Add the no-model-call dispatch guard test in `apps/cli/test/dispatch-no-model.test.ts` — assert the register/branch decision in `dispatch.ts`/`repo-context.ts` invokes the `AgentProvider` double **zero** times (the branch is a cheap filesystem gate, not a model call) (FR-003, NFR-001 boundary, §70.3, Complexity "two-register seam"; Progress "register decided with no model call"). Edge case / perf.

- **T047** [P] Add the never-prompt / machine-output guardrail test in `apps/cli/test/never-prompt.test.ts` — assert that no non-`session` verb ever reads from an interactive prompt and that every one-shot prints parseable machine output and exits with a status code, so a GitHub Action / cron / Makefile / another agent can drive `0` headless (FR-002, FR-030, §70.3, quickstart §11). Edge case / guardrail.

- **T048** [P] Add the negative-type CI hook — a `typecheck` script (root + `apps/cli`) that runs `tsc --noEmit` and **fails the build if the `// @ts-expect-error` write-socket fixtures (T013) on `ReadOnlyCommand`, or the no-`writeField` fixtures (T011) on `TeachingCommand`, stop erroring**, locking in the read-only and intent-not-CRUD invariants at compile time (FR-011, FR-015, NFR-002, NFR-006, Complexity "must not become CRUD"). Touches `apps/cli/package.json` scripts + CI config.

- **T049** [P] **[v2]** Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — verb-outside-a-Ever Zero-repo exit code (`apps/cli/src/repo-context.ts`, T009), core-vs-plugin verb collision precedence (`apps/cli/src/dispatch.ts`/`commands/index.ts`, T016/T039), `0 replay --model`/`--since` flag set (`apps/cli/src/commands/replay.ts`, T036), top-level `0 sources` verb (NOT created — note in `apps/cli/src/commands/index.ts`), `0 schedule` cadence grammar (`apps/cli/src/commands/schedule.ts`, T036), and `0 shadow:promote` glob arity (`apps/cli/src/commands/shadow/promote.ts`, T037) — plus the **v2 items**: the stale §70.1 `0 content` row vs §24.4/§38.1 (resolved in favor of "no `0 content update`"; note in `apps/cli/src/commands/index.ts` that `content.ts` is intentionally absent), `0 import`/`0 validate` surface shape (top-level vs `0 content` topic — note in `import.ts`/`validate.ts`), `0 memory` sub-action grammar (`apps/cli/src/commands/memory.ts`), single `0 init` vs two facets (`apps/cli/src/commands/init.ts`), and the deferral of detailed ops semantics to `034-cli-ops-verbs` (note in `pull.ts`/`domains.ts`/`deploy.ts`) — each linked to plan "Complexity & Risks" / spec Clarifications, routed to Governance. Docs/comments.

- **T050** [P] Final no-vendor-dependency audit — a `apps/cli/test/no-vendor.test.ts` (or lint rule) asserting `@ever-zero/cli` imports no Git host / model SDK / render engine / deploy target package directly; the only fixed substrate is oclif + Ink + `@ever-zero/kernel` + the AI-SDK tool loop, and everything else is reached through a provider/plugin (CON / NFR-005, Constitution Principle 8, plan "does not itself contain"; Progress "no vendor dependency baked into apps/cli"). Edge case / guardrail.

---

## Phase F — v2 shipped seams (NEW tasks; documenting/aligning what shipped — additive, no removal)

> These tasks were added in the v2 docs-alignment pass to cover surface the original T001–T050 did
> not enumerate but which the shipped `apps/cli` realizes. They do NOT replace any earlier task; each
> is marked **[DONE]** / **[DONE·VARIANT]** where shipped, with any follow-up noted.

- **[DONE] T051** [P] **[v2]** Implement `0 agents <list|create>` in `apps/cli/src/commands/agents.ts` — `list` is a deterministic CI-safe one-shot listing of `.ever/agents/` via a `SubAgentRegistry`; `create <name> --description <d> --tools <t,t>` writes an agent file with a scoped tool set as a reviewable data diff (FR-009e, §38.2). One-shot contract holds (machine output, status-code exit, never prompt). Console-side sub-agent behavior is owned by 006/034/027. Register in the tree (T039) and the catalog.

- **[DONE] T052** [P] **[v2]** Implement `0 migrate [<section>]` in `apps/cli/src/commands/migrate.ts` — runs the detect→import→map→verify→cut-over flow (delegating the orchestrator to feature 015), writing only confirmed FACTS (skill + tool decl, markup-free schema, name-only EnvRef) with the invariant `appCodeLines: 0` asserted after a run (FR-009f, NFR-001, Principle 1). The bare-`0` "detected-app" branch (`commands/index.ts`) offers it alongside `0 init`. Register in the tree + catalog.

- **[DONE·VARIANT] T053** [P] **[v2]** Retain a SCOPED `0 content <import|validate>` topic in `apps/cli/src/commands/content.ts` — reconciles the import/validate surface-shape clarification by keeping the `0 content` name but exposing ONLY `import` (bulk DATA ingest) and `validate` (read-only check), with **no** `update` action (FR-009, FR-009a, FR-009d). This supersedes the original "do NOT create content.ts" instruction (T006) additively — nothing else was removed; the firm no-`content update` invariant is upheld, and a top-level `0 validate` (T035a) coexists. Follow-up (optional): unify the two read-only entry points if governance prefers a single surface.

- **[DONE] T054** [P] **[v2]** Implement the universal `--profile <name>` overlay in `apps/cli/src/base-command.ts` — read from raw argv by the base (`readProfileFlag`) so ANY verb honors it without redeclaring; applied as a declarative overlay on `ever.yml` at context-build time via `kernel-bridge.makeContext` → `resolveWithProfile`, secrets kept by name (FR-031, NFR-009). The `0` surface of the §034 `--profile` primitive.

- **[DONE] T055** [P] **[v2]** Implement the `requiresBoot` capability guard in `apps/cli/src/base-command.ts` — default `true`; read-only / no-provider verbs (`validate`, `memory`, `init`, `check`, `status`, `config`) set `requiresBoot = false` so `makeContext({ skipBoot })` does not boot the kernel/AgentProvider (FR-032). MUST NOT change the one-shot contract — only skips provider resolution. Test: a boot-skipping verb resolves with `agent: null` and still emits machine output + status-code exit.

- **[DONE] T056** [P] **[v2]** Add the `JournalEntry.sideEffecting?` field (`apps/cli/src/contracts.ts`) and honor it in `0 replay` (`commands/replay.ts` `isExcluded`) — a side-effecting teaching entry is reported under `skippedSideEffecting` and never re-executed on replay (FR-024). The teaching base sets `sideEffecting: false` by default. The `teaching-journal.schema.json` was extended (this docs pass) to allow the field.

- **[DONE·VARIANT] T057** [P] **[v2]** Implement the `0 replay` target triple in `apps/cli/src/commands/replay.ts` — `--since <tag>`, `--model <name>`, `--kit <name>`, `--fork <repo>` (the `{ model?, kit?, forkRepo? }` triple; omitted = current config); replay re-runs intents in original order, NEVER auto-promotes, and reports `skippedSideEffecting` (FR-020, FR-033). Resolves the earlier `--model` `[NEEDS CLARIFICATION]` (it IS supported). Remaining open sub-question: `--since` tag vocabulary (governance).

- **[DONE] T058** **[v2]** Standardize the "not an Ever Zero repo" outcome — every non-scaffold verb body returns `{ error: "not-an-ever-repo", hint: "run \`0 init\` first" }` with **exit code 2** when `!ctx.isEverRepo` (de-facto resolution of the verb-outside-repo edge case / Clarification 1; the required shape — clear error + non-zero exit — is met). Follow-up (governance): ratify exit code 2 as canonical, then fold into spec Clarification 1.

- **T059** **[v2 · OPEN follow-up, code]** Introduce a `ReadOnlyEverCommand` base whose `oneShot` context omits the write sockets so `0 why`/`0 validate` enforce read-only **at the type level** (matching the contract `cli-command.ts` `ReadOnlyCommand` Omit-context ideal), and add the negative-type fixture (T048) over it. Currently read-only is enforced at the body level only (research.md "Known gaps / follow-ups" #1). NOT done in this docs pass (no code edited); recorded for a future code task.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede all of Phase B and C. **[v2]** T006a (contracts update — remove `content`, add `import`/`validate`/`memory`/`init`-facet/`pull`/`domains`) gates the Phase B tests that read `command-surface.ts` (T010/T011/T012/T015/T019). T007 (fixtures) depends on T005/T006 (substrate + command stubs) and gates the integration/e2e tests T016–T022.
- **TDD ordering:** every Phase B test (T008–T022) is authored *red* before its Phase C counterpart. Specifically: T008→T024, T009→T023, T010→T025, T011→{T027,T030,T031,T032,T035a}, T012→{T026,T027,T030–T032}, T013→{T028,T033,T035a}, T014→{T029,T036}, T015→T034, T016→{T035,T040}, T017→{T038,T041}, T018→T038, **T019→T035a** (the v2 data-verbs `import`/`validate`/`memory`, replacing the former content escape hatch), T020→T036, T021→T037, T022→T039.
- **Substrate before command bodies:**
  - T023 (repo-context) blocks T024.
  - T025 (`EverCommand` base) blocks T026, T027, T028, T029, and every command body (T030–T038, T035a).
  - T026 (journal) blocks T027 (teaching base appends) and T036 (`replay`).
  - T027 (`TeachingCommand`) blocks T030, T031, T032.
  - T028 (`ReadOnlyCommand`) blocks T033 (`why`) **and T035a (`validate` is read-only)**.
  - T029 (`AutonomousCommand`) blocks T036 (`loop`).
  - T035 (extension verbs / plugin path) blocks T038 (`ui` is plugin-gated).
- **Tree wiring after bodies:** T039 (registration) depends on T023–T038 **+ T035a** (every body + dispatcher must exist).
- **Integration after core:** T040/T041 depend on T035/T038/T039 (the plugin path + tree); T042 depends on T024 (dispatcher); T043 depends on T025; T044 (workspace wiring) can land once the package compiles (after T039) but before the full suite + e2e run green.
- **Polish last:** T045–T050 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package manifest exists):**
```
T002 [P]  apps/cli/tsconfig.json
T003 [P]  apps/cli/vitest.config.ts
T004 [P]  apps/cli/bin/run.js
T005 [P]  apps/cli/src/* substrate stubs
T006 [P]  apps/cli/src/commands/** verb stubs   ([v2] incl. import/validate/memory/pull/domains; NO content.ts)
```
Different files, no shared state — run together. (T006a contracts update + T007 fixtures follow once T005/T006 resolve.)

**Batch 2 — Tests-first, written red in parallel (after T007):**
```
T008 [P]  apps/cli/test/dispatch.test.ts
T009 [P]  apps/cli/test/repo-context.test.ts
T010 [P]  apps/cli/test/one-shot.test.ts
T011 [P]  apps/cli/test/teaching-destination.test.ts
T012 [P]  apps/cli/test/journal.test.ts
T013 [P]  apps/cli/test/why-readonly.test.ts
T014 [P]  apps/cli/test/loop-budget.test.ts
T015 [P]  apps/cli/test/operator-verbs.test.ts
T016 [P]  apps/cli/test/plugin-verb.test.ts
T017 [P]  apps/cli/test/ui-conditional.test.ts
T018 [P]  apps/cli/test/init.test.ts
T019 [P]  apps/cli/test/data-verbs.test.ts   ([v2] no `0 content update`; import/validate/memory)
T020 [P]  apps/cli/test/automation.test.ts
T021 [P]  apps/cli/test/shadow.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T022 e2e follows once these exist.)

**Batch 3 — Independent command bodies (after T025–T029 base classes exist):**
```
T031 [P]  commands/teach/{prefer,always,never,tone}.ts
T032 [P]  commands/teach/{learn,connect,goal}.ts
T033 [P]  commands/teach/why.ts
T034 [P]  commands/{dev,build,deploy,promote,rollback,alias,inspect,logs,env,link,pull,domains}.ts   ([v2] +pull,+domains)
T035 [P]  commands/{add,remove,plugins}.ts   ([v2] NO content.ts)
T035a[P]  commands/{import,validate,memory}.ts   ([v2] non-teaching data verbs + guidance escape hatch)
T036 [P]  commands/{loop,workflow,schedule,replay,watch,review,eval}.ts
T037 [P]  commands/shadow/{index,promote}.ts
```
No shared file; they converge only at T039 (the tree registration). (T030 blocks-with T031/T032 on T027 but writes its own files.)

**Batch 4 — Polish (after Phase C/D green):**
```
T045 [P]  apps/cli/README.md
T046 [P]  apps/cli/test/dispatch-no-model.test.ts
T047 [P]  apps/cli/test/never-prompt.test.ts
T048 [P]  negative-type CI hook
T049 [P]  NEEDS-CLARIFICATION TODOs
T050 [P]  apps/cli/test/no-vendor.test.ts
```
