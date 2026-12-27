# Phase 0 Research: Scaffolder & in-place init / autodiscovery

**Feature**: `011-scaffolder-init` · **Spec**: ./spec.md · **Plan**: ./plan.md

Every decision below is grounded in the design doc and
cross-checked against **Appendix L** (the decided MVP stack). Decisions are stated as
*Decision / Rationale / Alternatives considered*. Genuine gaps the doc does not resolve are
collected at the end as `[NEEDS CLARIFICATION]` — none are silently decided.

---

## D1 — The scaffolder ships as a separate `create-ever-zero` package

- **Decision:** `create-ever-zero` is a standalone npm package with its own `bin`, invoked as
  `npx create-ever-zero [name]`. It is **not** a verb under `0`. The `0 init` on-ramp and the bare-`0`
  branch dispatcher are registers of the one `0` binary.
- **Rationale:** Table 20: "Scaffolding ships as a separate `create-ever-zero` package;
  everything else is a verb under `0`." §38: the surface follows the familiar shape of `create-next-app` /
  `create-vite` / `npm create astro`. §65.3 monorepo map lists `apps/create-ever-zero` separately from
  `apps/cli`. NFR-006.
- **Alternatives considered:** a single `0 create` verb (rejected — contradicts Table 20 and the
  `create-*` convention developers already carry); bundling the scaffolder into the CLI binary
  (rejected — the doc deliberately separates the two so `npx create-ever-zero` works before `0` is
  installed, §70 line 4347 "create-ever-zero@latest, then `0 login`").

## D2 — Bare `0` decides its branch by a cheap deterministic scan, not the model

- **Decision:** When `0` is run bare, a synchronous filesystem inspection classifies the directory
  into one of three branches **before** any agent turn: empty → run the scaffold flow; has content
  → autodiscover & ground; detected app → offer in-place init. No model call participates in the
  branch decision.
- **Rationale:** §24.7: "Bare `0` therefore branches on what it finds… One command, three
  sensible defaults." NFR-005 / §41 require the empty-folder → grounded-site path to "feel
  effortless" and the branch to be "immediate." Constitution Principle 4 (cache-first; inference is
  the exception) forbids spending a model call on a decision a `readdir` can make.
- **Alternatives considered:** ask the model to classify the directory (rejected — slow, costly,
  and non-deterministic for a decision that must be instant and reproducible).

## D3 — Framework detection signals; MVP covers Next.js and Astro only

- **Decision:** The "detected app" branch fires on explicit framework signals: a `next.config.*`
  file, an `astro.config.*` file, or recognized framework dependencies in `package.json`. The MVP
  recognizes **Next.js and Astro**. Detection reports what it found before offering choices.
- **Rationale:** §24.7: "it detects the framework (a `next.config`, an `astro.config`, the
  `package.json` deps)." §71.2: "detected Next.js (`next.config.mjs`)…". NFR-007 names
  Next.js + Astro as the MVP targets (also §41B "Ever Zero detects the framework (Next / Astro)").
- **Alternatives considered:** broad framework detection (Vue/Svelte/Remix/etc.) — deferred; the
  doc scopes MVP detection to Next/Astro. Treating any `package.json` as an app — rejected as
  over-eager (would suppress autodiscovery); see CL-3.

## D4 — Autodiscovery infers a folder's role from its contents (zero-config first)

- **Decision:** For the "has content" branch, Ever Zero infers each folder's role from what is inside:
  front-matter Markdown → a routed **collection**; prose / PDFs → a **rag** corpus; images →
  **assets**. A per-folder marker (`ever.yml` / `.ever.yml` / `.ever.json` / `ever` / `.ever`)
  overrides inference and may declare `use:`, `route:`, `schema:`, and a natural-language
  `describe:`. Markers are optional, never required boilerplate.
- **Rationale:** §13.1: "Zero-config first. Ever Zero infers a folder's role from its contents —
  front-matter `.md` → a routed collection, prose/PDFs → a rag corpus, images → assets. Most
  folders need no marker at all. Markers override inference." FR-010, FR-022.
- **Alternatives considered:** require a marker per folder (rejected — §13.1 explicitly makes
  markers optional overrides); ask the model to classify each folder (rejected — same NFR-005 /
  Principle 4 reasoning as D2; this is a content-shape heuristic).

## D5 — Root config is `ever.yml` (declarative YAML); `ever.config.ts` is rejected

- **Decision:** Every on-ramp emits a declarative `ever.yml` at the repo root. The accepted config
  names inside subfolders are `ever.yml` / `.ever.yml` / `ever.json` / `.ever.json` / `ever` /
  `.ever` (extensionless parsed as YAML). At the **root**, `ever.yml` is canonical because a file
  cannot share a name with the `.ever/` directory.
- **Rationale:** Appendix L.1: config format `ever.yml (declarative YAML)`, alternative
  `ever.config.ts (rejected: executable)`. §13.1: collision rule — "where the `.ever/`
  folder lives (the repo root) the root config must use a non-colliding name — `ever.yml` is
  canonical; bare `.ever` as a file is only used inside subfolders." §46: "There is no
  `.ts` config: configuration is data, not a program." Constitution Principle 1. FR-018, FR-020.
- **Alternatives considered:** `ever.config.ts` (explicitly rejected by Appendix L and the
  constitution — executable config admits code into the repo).

## D6 — Duplicate accepted config names in one folder → fail fast

- **Decision:** If two accepted config names appear in the same folder, the on-ramp errors rather
  than guessing which to use.
- **Rationale:** §13.1: "Duplicates & format: if two accepted config names appear in one
  folder, Ever Zero fails fast rather than guessing." FR-021.
- **Alternatives considered:** precedence order (e.g. `ever.yml` beats `.ever`) — rejected; the doc
  chooses fail-fast over silent precedence.

## D7 — The commit goes through the `GitProvider` seam (isomorphic-git + Octokit)

- **Decision:** Initializing the repo and creating the single onboarding commit route through the
  `GitProvider` interface (spec 008), backed by **isomorphic-git** for local commit/init and
  **Octokit** for hosted GitHub operations. The chosen Git host is recorded as a token in
  `ever.yml`, not hard-wired.
- **Rationale:** Appendix L.4: Git provider = `isomorphic-git + Octokit` ("Pure-JS git
  runs in Node and at the edge; Octokit for hosted GitHub ops"). §65.1: "GitHub + generic Git
  (GitProvider, via isomorphic-git + Octokit)." Constitution Principle 8 — the Git host is a
  swappable provider, not core.
- **Alternatives considered:** shelling out to system `git` (rejected — not edge-portable, and
  bypasses the provider seam); `simple-git` / `Gitbeaker` (the Appendix L alternatives — deferred).

## D8 — In-place init only ever *creates* `.ever/` + `ever.yml`; never modifies the host app

- **Decision:** In-place init writes exactly two new paths into the existing repo — the `.ever/`
  folder and a root `ever.yml` — and creates no new repository. It never edits or deletes any
  pre-existing file. A test asserts byte-for-byte preservation of the host-app tree.
- **Rationale:** §24.7: "it adds a `.ever/` folder and a root `ever.yml` to that same repo,
  leaving your app untouched… No new repository is created unless you ask for one." §71.2:
  "added `.ever/` + `ever.yml` to THIS repo · your app untouched / Ever Zero now renders alongside what
  you have. No new repository, nothing deleted." FR-013/014/015/016, NFR-004.
- **Alternatives considered:** none — this is a hard invariant from the doc, not a trade-off.

## D9 — Onboarding inputs collected by `create-ever-zero`

- **Decision:** The scaffolder collects: **project name**; **seed source** — (a) a prompt, (b) a
  folder of docs, or (c) nothing/blank; **Git host**; and **who serves the model** (hosted vs.
  local/in-browser). Provider selections are written to `ever.yml` as tokens; secrets are
  referenced by name, never stored.
- **Rationale:** §71.1 verbatim prompt sequence: "`? seed from… (a) a prompt (b) a folder
  of docs (c) nothing — start blank` / `? Git host? github` / `? who serves the model? hosted (AI
  Gateway)`" and "`created acme/ · ever.yml + .ever/ committed`". §41A: "name; seed from a
  prompt or a folder of docs; Git host; who serves the model." FR-002, NFR-003.
- **Alternatives considered:** a longer wizard (rejected — the doc keeps onboarding to "a few
  prompts," §41A).

## D10 — Shared `onramp` module in `packages/core` is the single source of truth

- **Decision:** Directory classification, framework detection, autodiscovery inference, config-name
  rules, and in-place init live in `packages/core/src/onramp/`. `create-ever-zero`, bare `0`, and
  `0 init` are thin adapters over it.
- **Rationale:** §65.3 / Listing 15 assign "data-repo conventions" to `packages/core`. The
  collision/duplicate rules and folder-role inference *are* those conventions. Sharing prevents the
  three on-ramps from drifting (the spec requires they be reachable through one command surface,
  FR-023).
- **Alternatives considered:** duplicate the logic in `create-ever-zero` and `cli` (rejected —
  guaranteed drift, and `core` is the doc-designated home).

## D11 — Onboarding prompts use @clack/prompts (Ink is for the agentic console)

- **Decision (as built):** the scaffolder's small, linear onboarding flow (name → seed → Git host →
  model serving) is implemented with **@clack/prompts**, not Ink. Ink (Appendix L.4) remains the TUI
  for the *agentic console* (§39, spec 006). The `create-ever-zero` package therefore does NOT depend on
  `react`/`ink`.
- **Rationale:** for a handful of sequential questions, a React TUI is more moving parts than needed;
  @clack/prompts is a maintained npm package with a tiny footprint and a fast cold start (matters for
  `npx create-ever-zero`). The observable contract (`contracts/cli-surface.md §1`) is identical either way.
- **Alternatives considered:** Ink 7 (the original plan choice) — kept for the console where rich,
  stateful rendering pays off; rejected here as over-engineered for a linear prompt set. A
  dependency-free bespoke prompt — rejected (re-implements a solved problem; @clack handles
  cancel/validation/TTY edge cases). Recorded as NFR-013.

## D12 — The shared engine ships locally in `create-ever-zero` until `@ever-zero/core/onramp` lands

- **Decision (as built):** the on-ramp engine (classification, detection, autodiscovery, config-name
  rules, the `ever.yml` emitter, the scaffold/init writers) lives in `apps/create-ever-zero/src/onramp/`,
  not `packages/core/src/onramp/`. Every file carries a `TODO(M2)` to move to `@ever-zero/core/onramp`;
  `onramp/contract.ts` is a faithful copy of `contracts/onramp.contract.ts`, so the move changes the
  home, not the shapes. The CLI register consumes an equivalent cheap FS gate locally
  (`apps/cli/src/repo-context.ts`) today.
- **Rationale:** `create-ever-zero` must run standalone via `npx` before `@ever-zero/core` exports an `./onramp`
  submodule; co-locating the engine unblocks the scaffolder without waiting on the core extraction
  (T023–T030). D10's single-source-of-truth intent is preserved as the M2 target.
- **Alternatives considered:** block the scaffolder on the core submodule (rejected — serializes work
  the doc wants shippable independently); duplicate the engine permanently in both apps (rejected —
  guaranteed drift; D10). The current state is a *temporary, tracked* near-duplication (create-ever-zero
  engine + CLI `repo-context.ts`) that M2 collapses.

## D13 — Hardening seams added during implementation (additive, no behavior removed)

- **Decision (as built):** the implementation adds defensive/configurable seams that the original
  research did not enumerate, all additive and defaulting to the documented behavior:
  - **Secrets gate hardened** beyond a single regex: `DEFAULT_SECRET_PATTERNS` also matches well-known
    provider key prefixes (`sk-…`, `gh[pousr]_…`, `AKIA…`, `xox[baprs]-…`); `assertNoInlineSecrets`
    accepts extra patterns (tighten-only) — NFR-009.
  - **Configurable, extend-only options:** `DetectOptions`, `AutodiscoverOptions`, `ClassifyOptions`,
    `CollectDocsOptions`, plus exported recognition sets/constants — NFR-010.
  - **Path-escape + duplicate-plan guards** in the writer (`resolveInsideRoot`, the duplicate-planned-
    path check) and a **blank-name guard** in `scaffold` — FR-033/FR-034.
  - **Disabled-config exclusion** (`CONFIG_EXTS`) and **malformed-`package.json` guard** in detection —
    FR-027/FR-028.
  - **Symlink-cycle-safe docs walk** (`lstat`, depth cap, ignored dirs) — FR-035.
  - **Injectable Git seam** (`CommitCapableGitProvider`, `OnRampDeps`, `DEFAULT_AUTHOR`) and a
    **`.ever/state.json` version marker** (`STATE_VERSION`) — NFR-011/NFR-012.
  - **Non-interactive bin surface** (`--yes`/`--name`/`--target-dir`/`--help`/`--version`/`--`) —
    FR-037; **importable package API** + **`EverPlugin`** — FR-038/FR-039.
- **Rationale:** these came out of the deep hardening audit; each is a new optional param / new export
  / new guard, never a removal or a public-API break (Constitution: improve additively).

---

## Open clarifications (carried from spec.md — recommended defaults flagged; all ADOPTED in code)

These remain `[NEEDS CLARIFICATION]`. Each shows the design anchor proving the doc does not
resolve it, plus a *recommended* default for discussion. None is treated as settled.

- **CL-1 — Branch precedence on overlap.** A directory that is both "has content" and "detected
  app" (e.g. a Next.js repo with a `docs/` tree). *Anchor:* §24.7 says "a detected app → offer
  in-place init" but never resolves the overlap. *Recommended default:* the app signal wins; the
  in-place-init offer notes discoverable content; the user is always prompted, never silently
  branched.
  `[NEEDS CLARIFICATION: precedence among the three bare-0 branches when signals overlap]`
  *Adopted in code:* `classifyDirectory` precedence is empty → detected-app → has-content
  (`apps/create-ever-zero/src/onramp/classify-dir.ts`); the CLI gate matches (`repo-context.ts`). FR-026.

- **CL-2 — Re-running on an already-initialized repo.** Running `0`, `0 init`, or `create-ever-zero`
  where `.ever/` + `ever.yml` already exist. *Anchor:* not specified anywhere in §24.7 / §70.1 /
  §71. *Recommended default:* refuse-with-message (open the console for bare `0`) rather than
  overwrite, to protect reversibility.
  `[NEEDS CLARIFICATION: behavior on re-run over an existing .ever/ + ever.yml — no-op, open console, re-init, or refuse]`
  *Adopted in code (register-specific):* bare `0` → console (`dirState: "ever-repo"`, FR-024,
  `apps/cli/src/dispatch.ts`); `0 init` → idempotent no-op ("already an Ever Zero repo",
  `apps/cli/src/commands/init.ts`); `create-ever-zero`/engine `scaffold` → refuse-to-overwrite (the
  create-only writer throws, `apps/create-ever-zero/src/onramp/scaffold.ts`). FR-024/FR-033.

- **CL-3 — Frameworks other than Next/Astro, or a bare `package.json`.** *Anchor:* §24.7 / §71.2 /
  §41B name only Next.js + Astro; behavior for other frameworks or an unrecognized `package.json`
  is unstated. *Recommended default:* fall through to the content/empty branch (do not offer
  in-place init) and report "no recognized framework."
  `[NEEDS CLARIFICATION: detected-app handling for non-Next/Astro frameworks or an unrecognized package.json]`
  *Adopted in code:* `detectApp` returns `framework: null` with `signals: []` (informational `notes`
  may ride along) for anything but Next/Astro; `classifyDirectory` proceeds to content/empty.
  `apps/create-ever-zero/src/onramp/detect.ts`. FR-029.

- **CL-4 — Offline / no Git host.** Onboarding asks "Git host?" and the flow commits. *Anchor:*
  §71.1 shows a commit but never states whether a host is required. *Recommended default:* allow a
  purely-local commit (isomorphic-git needs no remote); defer remote creation to `0 link` (§68).
  `[NEEDS CLARIFICATION: can scaffold/in-place init complete fully offline without a configured Git host]`
  *Adopted in code:* the commit is a local isomorphic-git commit through the injected `GitProvider`
  (no remote required); `generic (local only)` is a Git-host option in the prompt. NFR-011.

- **CL-5 — What "empty directory" means.** By absence of files vs. by Git working-tree status (an
  empty-but-Git-initialized folder). *Anchor:* §24.7 says "an empty directory → scaffold" without
  defining empty. *Recommended default:* judge by file content (ignore a bare `.git/`), so an
  initialized-but-empty repo still scaffolds.
  `[NEEDS CLARIFICATION: is "empty" judged by file content or by Git status]`
  *Adopted in code:* judged by file content; `EMPTY_IGNORED` skips `.git`, `.DS_Store`, `Thumbs.db`,
  `.gitkeep`, `.gitattributes`, `desktop.ini` (`classify-dir.ts`); the CLI gate ignores `.git`/
  `.DS_Store` (`repo-context.ts`). FR-026.

- **CL-6 — Eager vs. lazy autodiscovery indexing, and consent before reading files.** *Anchor:*
  §24.7 says the Agent "reads and indexes it" but does not say *when* or whether the user is
  prompted first. *Recommended default:* prompt before reading on the content branch; index lazily
  toward first render. (Indexing mechanics belong to the render/grounding specs 003/004; this
  feature only triggers the branch.)
  `[NEEDS CLARIFICATION: eager-at-startup vs. lazy-at-first-render indexing, and whether the user consents before Ever Zero reads existing files]`
  *Partially addressed in code:* this feature only CLASSIFIES — `autodiscover` reads only what
  classification needs (extensions + a `FRONT_MATTER_SNIFF_BYTES`-bounded sniff), never the full
  corpus (`autodiscover.ts`). Eager-vs-lazy indexing and the read-consent prompt are still OPEN and
  belong to specs 003/004 — not resolved by this feature.

---

## Known gaps / follow-ups (recorded, not changed — docs-only pass)

These are observations from reading the shipped code. Per the docs-only rule, no code/tests were
edited; they are logged here for a future code pass and for governance.

1. **Engine relocation outstanding (M2, D12).** The shared engine is in `apps/create-ever-zero/src/onramp/`
   with `TODO(M2)` markers; the plan's single-source-of-truth home is `@ever-zero/core/onramp` (D10). Until
   then, the CLI's bare-`0` gate (`apps/cli/src/repo-context.ts`) is a *second* implementation of
   directory classification/detection that mirrors — but does not import — the engine. They are
   independently tested, but the duplication is real drift risk. *Follow-up:* extract to
   `@ever-zero/core/onramp` and have both `create-ever-zero` and `apps/cli` consume it (collapses the CLI gate).
2. **CLI `0 init` does not emit the §71.2 verbatim lines.** The contract (`cli-surface.md §3`) and
   §71.2 specify "+ added .ever/ + ever.yml to THIS repo · your app untouched" / "✓ Ever Zero now renders
   alongside what you have". The CLI `0 init` (`apps/cli/src/commands/init.ts`) returns a structured
   `VerbResult` instead. The engine's `initInPlace` writes the in-place instructions note but the CLI
   verb's *console output* differs. *Follow-up:* have `0 init` surface the verbatim success lines (or
   confirm the structured result is the intended UX and amend §71.2). Documented in cli-surface.md.
3. **CLI `0 init` writes `.ever/instructions.md` + journal but not the full engine skeleton.** It uses
   `RepoMemoryOps.init()` (instructions + journal) + a minimal `ever.yml`, whereas the engine
   `initInPlace` emits the full `.ever/` skeleton (`state.json`, `kit/`, `journal/`, `evals/`). The two
   in-place paths therefore produce slightly different `.ever/` shapes. *Follow-up:* converge `0 init`
   on the engine `initInPlace` once the engine moves to `@ever-zero/core` (resolves gaps 1–3 together).
4. **isomorphic-git API not version-pinned/verified.** `apps/create-ever-zero/src/git/provider.ts` carries a
   `TODO(M2)`: the documented isomorphic-git signatures are followed but unverified against the
   installed version. Tests inject a fake provider, so the real adapter is not exercised in CI.
   *Follow-up:* pin the version and add an integration test against the real provider before GA.
