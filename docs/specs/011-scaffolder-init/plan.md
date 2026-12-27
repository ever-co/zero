# Implementation Plan: Scaffolder & in-place init / autodiscovery

**Spec**: ./spec.md · **Repo**: ever

This plan turns `spec.md` into a buildable shape: where the code lives, what it depends on
and why, how it satisfies the constitution, and the Phase-0/1 artifacts that precede
task breakdown. Every technical choice traces to the design doc — primarily §24.7 (in-place
init & autodiscovery), §38/Table 20 + §70.1 (command surface),
§71.1–71.2 (greenfield & existing-app walkthroughs), §13.1/Figure 6 (repo layout), §65.1/§65.3 (MVP scope & monorepo layout), and **Appendix L** (the
decided MVP stack). Nothing here is invented beyond the doc; genuine gaps carry
`[NEEDS CLARIFICATION]`.

## Technical Context

| Aspect | Choice | Why (Appendix L / design anchor) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1: latest LTS, above Vite 8's floor; Bun + Deno are first-class deploy runtimes (L.5). Constitution Principle 12 — single TypeScript runtime end-to-end. |
| **CLI / verb routing** | **oclif** | Appendix L.4 ("oclif + Ink"); §38: "the one mainstream Node CLI framework with a real third-party plugin system (dynamic command loading, topic routing, runtime `plugins:install`)". `0 init` is an oclif verb; `create-ever-zero` is the `create-*` analogue (Table 20). |
| **Interactive console / prompts** | Agentic console: **Ink 7** (React TUI, §39). Scaffolder onboarding: **@clack/prompts** (as built) | Appendix L.4: Ink for the agentic *console*. *As built (NFR-013):* the scaffolder's small linear prompt set uses `@clack/prompts` (no React/Ink runtime in the `create-ever-zero` package); the observable contract (`cli-surface.md §1`) is identical. The bare-`0` branch decision is a non-interactive filesystem gate (`apps/cli/src/repo-context.ts`), not a TUI render. |
| **Config format** | **`ever.yml`** — declarative YAML, parsed as YAML (JSON is a YAML subset, one parser) | Appendix L.1: `ever.yml` chosen, `ever.config.ts` **rejected (executable)**. §13.1: extensionless `.ever`/`ever` parsed as YAML. Constitution Principle 1. |
| **Git operations** | **isomorphic-git** (commit/init, pure-JS, runs in Node and at edge) **+ Octokit** (hosted GitHub ops) | Appendix L.4: "isomorphic-git + Octokit". §65.1: GitProvider via isomorphic-git + Octokit. The scaffold/init commit goes through the `GitProvider` seam (spec 008), never a shelled-out `git`. |
| **Framework detection** | Filesystem signal scan: `next.config.*`, `astro.config.*`, `package.json` dependencies | §24.7, §71.2. MVP targets **Next.js and Astro** only (NFR-007; §24.7, §71.2, §41B). |
| **Autodiscovery inference** | Content-shape classification: front-matter `.md` → collection, prose/PDFs → rag, images → assets | §13.1 (lines "Zero-config first… infers a folder's role from its contents"). *As built:* the engine reuses `@ever-zero/core`'s `normalizeRepoPath` (data-repo path convention, spec 002) and lives in `apps/create-ever-zero/src/onramp/autodiscover.ts` pending the `@ever-zero/core/onramp` move; markdown WITHOUT front-matter classifies as prose/`rag` (FR-032). |
| **Storage / target** | A Git working tree on the local filesystem (the data repo itself). No database. | §13.1: "the repo IS the site". The feature writes files and one commit; it owns no runtime store. (The cache/`unstorage` layer of Appendix L.4 is out of scope here.) |
| **Testing** | e2e tests for `create-ever-zero` (per §65.3 monorepo map: `create-ever-zero the scaffolder e2e end-to-end tests`); unit tests for detection + autodiscovery classification; a non-destructiveness invariant test for in-place init. | §65.3. Constitution Governance — Constitution Check is a gate. |
| **Target / runtime surface** | Three entry points (as built): the `create-ever-zero` bin (`apps/create-ever-zero/src/bin.ts`), the importable engine API (`apps/create-ever-zero/src/index.ts`) + a `EverPlugin` (`plugin.ts`), and the `0` binary's `init` verb (`apps/cli/src/commands/init.ts`) + bare-`0` dispatcher (`apps/cli/src/dispatch.ts` + `repo-context.ts`). | NFR-006: scaffolder ships as a separate `create-ever-zero` package; everything else is a register of the one `0` binary (Table 20, §70). *As built:* the shared engine currently lives inside the `create-ever-zero` package and is consumed by the CLI register through its own cheap filesystem gate (FR-038/FR-039). |
| **Performance & constraints** | Bare-`0`'s branch decision must be **immediate** (a cheap filesystem scan, no model call) so the empty-folder → grounded-site path "feels effortless" (NFR-005; §41, §71.1). In-place init must be **provably non-destructive** to the host app (NFR-004; §24.7, §71.2). |

**Out of the technical envelope** (deferred to their own specs, per spec.md "Out of Scope"):
source migration (§24.1 → spec 015), CMS import (§24.3), shadow mode (§24.6 → spec 014),
the console/teaching loop itself (§38.1/§39 → spec 006), the render pipeline & tiers
(§8/§10 → specs 003/004), deploy (§37 → spec 010), and the detailed `ever.yml` field schema
(Appendix I). This feature **ends at a committed, ground-ready repo.**

## Constitution Check

| Principle | Verdict | Note |
|---|---|---|
| **1. Data repo is facts, never code** | **PASS** | No on-ramp writes app code (FR-004, NFR-001). Root config is declarative `ever.yml`, `ever.config.ts` rejected (FR-018, NFR-002). The scaffold output is `ever.yml` + `.ever/` + (optional) seed content only — "0 lines of application code" (§71.2 line 4903). The `.ever/kit/` is created empty/curated, not authored here. |
| **2. Agent is the request handler, not a codegen step** | **PASS** | The scaffolder is a one-time onboarding step that produces a *data repo*; it does not emit a static app. Autodiscovery hands the indexed content to the Agent to ground the first render (§24.7) — generation stays at request time. This feature ends *before* any render. |
| **3. Probabilistic planning, deterministic output** | **N/A** | No rendering or model projection occurs in this feature; it produces files + a commit. (The first render it enables is governed by specs 003/004.) |
| **4. Cache-first: inference is the exception** | **PASS** | The branch decision is a deterministic filesystem scan with **no model call** (NFR-005). Scaffolding/init touch no production database (Principle 4's build-isolation also holds: nothing here reaches a DB). |
| **5. No hallucinated facts — everything grounded** | **PASS** | Seed-from-docs and autodiscovery ground the repo in real, user-supplied files (FR-005, FR-010); the feature writes only what it read or the user typed. No fact is synthesized here. |
| **6. Sandboxed execution — no iframes, ever** | **N/A** | No generated output is executed or embedded by this feature. (Asserted to confirm no iframe is introduced.) |
| **7. One source, every audience** | **N/A** | Projection happens downstream; the on-ramp produces the single data definition the bi-modal pipeline later reads. |
| **8. Everything is a swappable plugin except the fixed substrate** | **PASS** | Git work routes through the `GitProvider` seam (spec 008), not a baked-in vendor; the chosen Git host is recorded in `ever.yml` by token, not hard-wired (FR-002). Detection/autodiscovery live in `core`/`create-ever-zero`, not the fixed substrate. |
| **9. Plugins install at runtime; secrets by reference** | **PASS** | Git-host / model-provider / data-connection selections are recorded as **tokens** in `ever.yml`; any secret is referenced by name and resolved via a secrets provider — never written into `ever.yml` (NFR-003; Principle 9). |
| **10. Self-improvement lands as reviewable, reversible commits** | **PASS** | Every on-ramp's output is a single reviewable Git commit (FR-003); `.ever/` is committed and reviewable (FR-019). In-place init adds files only and is reversible by `git revert`. |
| **11. Stable, crawlable URLs** | **N/A** | No routing/URL surface is produced here beyond the optional `route:` markers autodiscovery may infer; those are consumed downstream. |
| **12. TypeScript first; one spec across languages** | **PASS** | Single TypeScript runtime end-to-end (NFR-008); no Python/Rust, no agent-orchestration scope. |

**Violations:** none. No principle requires justification. The one constitutional risk to watch
during implementation is **Principle 1**: the scaffolder must never be tempted to drop a starter
component, theme file, or `.ts` config "for convenience." Guarded by a test asserting zero app-code
files in scaffold output and that the root config is `ever.yml` (not `.ts`).

## Project Structure

This feature spans **one app package** (the scaffolder), **one verb + dispatcher** inside the CLI
app, and a **shared detection/autodiscovery module** in `core` (so bare-`0` and `0 init` reuse the
exact same logic). Paths follow the §65.3 / Listing 15 monorepo map (`apps/`, `packages/`,
`packages/plugins/`).

```
ever/
  apps/
    create-ever-zero/                         # NEW — the separate scaffolder package (Table 20, §65.3)
      package.json                       #   bin: create-ever-zero ; "0 lines of app code" output contract
      src/
        bin.ts                           #   npx create-ever-zero [name] entry
        scaffold.ts                      #   orchestrates: prompts → seed → write ever.yml + .ever/ → commit
        prompts.ts                       #   Ink onboarding: name, seed, Git host, who-serves-the-model (§71.1)
        seed/
          from-prompt.ts                 #   seed = "a prompt"        (FR-006)
          from-docs.ts                   #   seed = "a folder of docs" (FR-005)
          blank.ts                       #   seed = "nothing - blank"  (FR-007)
        templates/
          ever.yml.ts                    #   the declarative root config emitter (YAML; never .ts) (FR-018)
          dotever/                        #   .ever/ scaffold: instructions.md, state.json, kit/, journal/, evals/
      test/
        scaffold.e2e.test.ts             #   §65.3: create-ever-zero -> e2e
        no-app-code.test.ts              #   asserts zero app-code files, root config is ever.yml (FR-004, FR-018)

    cli/                                  # EXISTING (spec 005/006) — the 0 binary (oclif + Ink)
      src/
        commands/
          init.ts                        # NEW — `0 init`: in-place init, no new repo (FR-017; §70.1)
        bare/
          dispatch.ts                    # NEW — bare `0` branch: empty | content | detected-app (FR-008; §24.7)
      test/
        bare-dispatch.test.ts            # NEW — the three-branch decision table
        init-in-place.test.ts            # NEW — non-destructiveness invariant (NFR-004)

  packages/
    core/                                 # EXISTING (spec 002) — data-repo conventions live here
      src/
        onramp/                          # NEW module, shared by create-ever-zero + cli (single source of truth)
          detect.ts                      #   framework-signal scan (next.config / astro.config / package.json) (FR-011)
          classify-dir.ts                #   empty | has-content | detected-app (FR-008)
          autodiscover.ts                #   infer folder role from contents (FR-010, FR-022; §13.1)
          init-in-place.ts               #   add .ever/ + ever.yml to current repo, app untouched (FR-013/14/15)
          config-names.ts                #   accepted names + collision/duplicate rules (FR-020, FR-021; §13.1)
      test/
        detect.test.ts                   #   Next.js / Astro fixtures + unrecognized fixture
        autodiscover.test.ts             #   md+front-matter→collection, prose→rag, images→assets
        config-names.test.ts             #   collision + fail-fast-on-duplicate
```

**Why this split:**
- `create-ever-zero` is a **separate package** because Table 20 and §65.3 ship scaffolding as a
  standalone `create-*` package, distinct from the `0` verb surface (NFR-006).
- `0 init` and the bare-`0` dispatcher live in `apps/cli` because they are **registers of the one
  `0` binary** (NFR-006; §70). They are thin: detection, classification, autodiscovery, and
  in-place init all delegate to `core/src/onramp/` so `create-ever-zero`, bare `0`, and `0 init`
  cannot drift.
- The shared module lands in **`core`** because §65.3 explicitly assigns "data-repo conventions"
  to `packages/core` (Listing 15) — the collision/duplicate rules and folder-role inference are
  exactly those conventions.

## Implementation drift (as built — additive notes, nothing removed)

The structure above is the *planned* layout. The shipped code differs in a few concrete, additive
ways. None of these break the contracts; they are recorded here so the plan matches the tree:

```
ever/
  apps/
    create-ever-zero/
      package.json                         # deps: @ever-zero/core, @ever-zero/plugin, @clack/prompts,
                                           #   isomorphic-git, yaml, zod  (NOT ink/react — NFR-013)
      src/
        bin.ts                             # npx create-ever-zero [name] (+ --name/--target-dir/--yes/
                                           #   --help/--version/-- ; unknown flags ignored)  (FR-037)
        scaffolder.ts                      # runScaffolder orchestrator
        prompts.ts                         # @clack/prompts onboarding + validateProjectName  (FR-034)
        index.ts                           # importable engine API + EverPlugin default export (FR-038)
        plugin.ts                          # EverPlugin: CommandPoint + GitProviderRef           (FR-039)
        version.ts                         # VERSION marker
        onramp/                            # *** the shared engine — local home, TODO(M2) → @ever-zero/core ***
          contract.ts                      #   shared types (DirectoryClassification, OnRampResult, …)
          classify-dir.ts                  #   classifyDirectory + EMPTY_IGNORED + ClassifyOptions (FR-026)
          detect.ts                        #   detectApp + DetectOptions + CONFIG_EXTS             (FR-027/28/29)
          autodiscover.ts                  #   autodiscover + AutodiscoverOptions + exported ext sets
          config-names.ts                  #   resolveFolderConfig + Duplicate/RootCollision errors
          ever-yml.ts                      #   EverYmlSchema/emitEverYml/assertNoInlineSecrets/
                                           #     DEFAULT_SECRET_PATTERNS                           (NFR-009)
          scaffold.ts                      #   scaffold + initInPlace + OnRampDeps + DEFAULT_AUTHOR (FR-033)
          index.ts                         #   engine public surface
        seed/index.ts                      # resolveSeed (docs/prompt/blank) + DOC_EXTS            (FR-035/36)
        templates/dotever.ts               # .ever/ skeleton + STATE_VERSION + IN_PLACE note       (NFR-012)
        git/provider.ts                    # IsomorphicGitProvider / CommitCapableGitProvider      (NFR-011)
      test/
        scaffold.e2e.test.ts               # §65.3 create-ever-zero → e2e (scaffold + non-destructiveness)
        onramp.unit.test.ts                # engine unit coverage (emitter/config/detect/autodiscover/seed)
        hardening.unit.test.ts             # adversarial / hardening edges

    cli/
      src/
        commands/init.ts                   # `0 init` register — RepoMemoryOps.init() + writeEverYml,
                                           #   IDEMPOTENT on an already-init repo (CL-2)
        dispatch.ts                        # decideBareBranch (NOT bare/dispatch.ts): ever-repo→console,
                                           #   empty→scaffold, has-content→autodiscover, detected-app→offer-init
        repo-context.ts                    # resolveRepoContext — the cheap no-model FS gate (FR-026)
      test/
        repo-context.test.ts               # the four-branch decision table (incl. ever-repo)
        teach/memory-verbs.test.ts         # 0 init / 0 memory / 0 validate
```

**Deltas from the planned layout (all additive):**
1. **Engine home.** The shared on-ramp engine lives in `apps/create-ever-zero/src/onramp/`, not
   `packages/core/src/onramp/`. Every engine file carries a `TODO(M2)` to move to `@ever-zero/core/onramp`
   once that submodule ships; the types in `onramp/contract.ts` are a faithful copy of
   `contracts/onramp.contract.ts` so the move changes only the home, not the shapes. The CLI consumes
   the engine through its own cheap FS gate (`repo-context.ts`) today.
2. **CLI bare-`0` path.** The dispatcher is `apps/cli/src/dispatch.ts` (`decideBareBranch`) plus
   `apps/cli/src/repo-context.ts` (`resolveRepoContext`), not `apps/cli/src/bare/dispatch.ts`. It adds
   a **fourth branch**, `ever-repo → console` (FR-024), absent from the original three-branch table.
3. **`0 init` is its own register.** The CLI `0 init` (`commands/init.ts`) scaffolds
   `.ever/instructions.md` + the teaching journal in place via `RepoMemoryOps.init()` and writes a
   minimal `ever.yml`; it is **idempotent** (no-op on an already-init repo) and does not print the
   §71.2 verbatim success lines. The engine's `initInPlace()` — the create-only writer that emits the
   full `.ever/` skeleton and the in-place instructions note (`IN_PLACE_INSTRUCTIONS_NOTE`) — is what
   bare-`0` detected-app choice (a) routes to. Both honor "add only, app untouched" (FR-014/FR-016).
4. **Prompt library.** `@clack/prompts`, not Ink, for onboarding (NFR-013).
5. **`create-ever-zero` is also a `EverPlugin`.** Beyond the standalone bin, the package default-exports a
   plugin that contributes the `create-ever-zero` command and binds the isomorphic-git commit provider to
   `GitProviderRef` (FR-039).

## Phase 0 — Research

Key decisions resolved before design, captured in **`./research.md`**:

1. **Where the scaffolder lives** — separate `create-ever-zero` package vs. a `0 create` verb.
   *Decided:* separate package (Table 20, §65.3, NFR-006).
2. **How bare `0` decides the branch** — model-driven vs. a cheap deterministic scan.
   *Decided:* deterministic filesystem scan, no inference, to honor NFR-005 / Principle 4.
3. **Framework-detection signals & MVP coverage** — which signals, which frameworks.
   *Decided:* `next.config.*`, `astro.config.*`, `package.json` deps; **Next.js + Astro only**
   for MVP (NFR-007).
4. **Autodiscovery inference rules** — the content-shape → role mapping and when a marker overrides.
   *Decided:* §13.1's zero-config inference (front-matter md→collection, prose/PDF→rag, images→assets),
   per-folder marker overrides.
5. **Config-name canon & failure modes** — collision at root, duplicates in a folder.
   *Decided:* `ever.yml` canonical at root; fail-fast on duplicate accepted names (§13.1).
6. **Git commit path** — shell-out vs. seam. *Decided:* through `GitProvider` (isomorphic-git +
   Octokit), Appendix L.4 / Principle 8.
7. **Single source of truth for shared logic** — duplicate in `create-ever-zero` and `cli` vs. share.
   *Decided:* share via `core/src/onramp/`.

`research.md` also records the **six open `[NEEDS CLARIFICATION]`** items from the spec
(branch precedence on overlap, re-running on an initialized repo, non-Next/Astro frameworks,
offline/no-Git-host scaffolding, "empty" definition, eager-vs-lazy indexing) with a recommended
default and the design anchor showing each is genuinely unspecified — none silently resolved.

## Phase 1 — Design

Produces three artifacts:

- **`./data-model.md`** — the entities from spec.md "Key Entities" as TS-ish interfaces:
  `OnRamp` (the three on-ramps), `DataRepo`, `EverYml`, `DotEverFolder`, `ScaffoldOnboardingInputs`,
  `FrameworkSignal` / `DetectionResult`, `DetectedAppChoice`, `PerFolderMarker`, and the
  `DirectoryClassification` discriminated union that drives bare-`0`. Includes fields,
  relationships, and validation rules (canonical config name, fail-fast duplicates, secrets by
  reference, zero-app-code invariant).

- **`./contracts/`** — the callable surfaces this feature exposes:
  - `onramp.contract.ts` — the TS interface for `classifyDirectory`, `detectApp`,
    `autodiscover`, `scaffold`, and `initInPlace`, plus their inputs/outputs.
  - `cli-surface.md` — the CLI contract: `npx create-ever-zero [name]`, bare `0` branch behavior,
    and `0 init`, with prompts and exit semantics (Table 20 / §70.1 / §71.1–71.2 verbatim shapes).
  - `ever-yml.schema.ts` — a Zod (via Standard Schema, per Appendix L.3) sketch of the *minimal*
    root config this feature emits (`site`, `git`, `model`, provider tokens), explicitly **not**
    the full Appendix I schema (out of scope) and explicitly secrets-by-reference.

- **`./quickstart.md`** — the developer's verification script: three on-ramps exercised end to
  end (empty → scaffold, content → autodiscover, detected app → in-place init), plus the
  review of the generated files for application code and the non-destructiveness assertion.

## Complexity & Risks

- **Non-destructiveness is the load-bearing invariant.** In-place init must add `.ever/` +
  `ever.yml` and touch nothing else (FR-014, NFR-004; §71.2 "your app untouched"). *Mitigation:*
  the writer only ever *creates* the two paths; an e2e test snapshots the host-app tree before/after
  and asserts byte-for-byte equality of every pre-existing file. **High priority.** *As built
  (RESOLVED):* `writeNew` refuses to overwrite + `resolveInsideRoot` refuses to escape the root
  (FR-033); covered by `apps/create-ever-zero/test/scaffold.e2e.test.ts` (sha256 before/after) and the
  AS-5 case in `onramp.unit.test.ts`.
- **Branch ambiguity (content + detected app).** A Next.js repo that also has a `docs/` tree
  matches two signals. The design says "detected app → offer in-place init" but does not resolve
  overlap → `[NEEDS CLARIFICATION]` carried to `research.md`. *Recommended default* (flagged, not
  decided): app signal wins and the in-place-init offer mentions discoverable content; the user
  is always prompted, never silently branched. *As built (RESOLVED, CL-1):* precedence
  empty → detected-app → has-content in `classifyDirectory`; user always prompted (FR-026).
- **Idempotency / re-runs.** Behavior when `.ever/` + `ever.yml` already exist is unspecified →
  `[NEEDS CLARIFICATION]`. *Recommended default:* refuse-with-message rather than overwrite, to
  protect the reversibility guarantee. *As built (RESOLVED, CL-2):* register-specific — bare `0`
  opens the console (FR-024); `0 init` is idempotent no-op; `create-ever-zero`/`scaffold` refuse-to-overwrite.
- **Detection precision vs. recall.** Over-eager detection (treating any `package.json` as an app)
  would wrongly suppress autodiscovery. *Mitigation:* require an explicit Next/Astro signal for
  the "detected app" branch; a bare `package.json` with no recognized framework falls through to
  the content/empty branches — flagged as `[NEEDS CLARIFICATION]` because the doc does not state it.
  *As built (RESOLVED, CL-3):* `detectApp` returns `framework: null` (signals dropped) for non-Next/
  Astro; disabled/backup config variants excluded via `CONFIG_EXTS` (FR-027/FR-029).
- **Offline scaffold.** Onboarding asks "Git host?" and the flow commits; whether it can complete
  with no host configured is unspecified → `[NEEDS CLARIFICATION]`. *Recommended default:* allow a
  purely-local commit (isomorphic-git needs no remote), defer remote creation to `0 link`. *As built
  (RESOLVED, CL-4):* local-only commit through the injected `GitProvider`; `generic (local only)`
  host option (NFR-011).
- **Keeping three on-ramps in lockstep.** Risk that `create-ever-zero`, bare `0`, and `0 init` diverge.
  *Mitigation:* one shared on-ramp module; the apps are thin adapters. *As built:* the engine lives
  in `apps/create-ever-zero/src/onramp/` (the planned `core` home is the `TODO(M2)` target). The CLI
  register has its own cheap FS gate (`repo-context.ts`) that mirrors the engine's classification —
  a deliberate, small duplication that the M2 move collapses.
- **Engine relocation (M2).** The shared engine's long-term home is `@ever-zero/core/onramp` but it
  ships inside `create-ever-zero` today. *Risk:* drift between the create-ever-zero engine and the CLI's
  `repo-context.ts` gate until they consume one module. *Mitigation:* both are tested
  (`onramp.unit.test.ts`, `repo-context.test.ts`); the `TODO(M2)` markers track the move. **Tracked,
  not blocking the MVP.**

No constitutional complexity to justify — the feature adds files and a commit, nothing that
strains a principle.

## Progress

- [x] **Constitution Check passed** (initial) — table above; no violations
- [x] **Phase 0 complete** — `research.md` written; all 6 `[NEEDS CLARIFICATION]` recorded with anchors
- [x] **Phase 1 complete** — `data-model.md`, `contracts/`, `quickstart.md` written
- [x] **Post-design Constitution Check** — re-confirmed Principles 1, 4, 8, 9 (engine commits via injected GitProvider; secrets gate at write; declarative `ever.yml`; cheap no-model scan)
- [x] **Clarifications resolved (in implementation)** — the 6 items adopt their recommended defaults in shipped code (CL-1..CL-6; see spec.md Clarifications). Governance ratification still pending.
- [x] **Ready for `/tasks`** — tasks broken down; see tasks.md
- [x] **Implemented (MVP)** — engine + scaffolder + CLI registers shipped (see "Implementation drift"); e2e + unit suites green
- [ ] **M2: relocate engine to `@ever-zero/core/onramp`** — outstanding `TODO(M2)` across `apps/create-ever-zero/src/onramp/*` (the engine's long-term home)
