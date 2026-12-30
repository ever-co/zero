# create-ever-zero

The scaffolder creates a **data repo** with a root `ever.yml` and a `.ever/` folder, then commits
it locally. The examples use a [source build](../../docs/getting-started.md). Run them at the
repository root after `pnpm install` and `pnpm build`. Use a fresh directory outside any existing Git checkout.

```
node scripts/create-ever-zero.mjs acme --target-dir ../acme
? seed from…   (a) a prompt   (b) a folder of docs   (c) nothing — start blank
? Git host?    github
? who serves the model?   hosted (AI Gateway)
✓ created ../acme/  ·  ever.yml + .ever/  committed
```

The prompts are implemented with [`@clack/prompts`](https://www.npmjs.com/package/@clack/prompts)
(not Ink — the scaffolder's linear question set needs no React TUI). Cancelling a prompt (Ctrl-C)
exits `130`; any other failure exits non-zero with a one-line message (fail-fast on duplicate config
names, etc.). On success the binary makes exactly **one reviewable commit** and exits `0`.

Both the scaffolder and `0 init` check all planned paths before initializing Git or writing
project files. If a file such as `about/index.md` already occupies a planned destination,
the command reports that path and leaves the project unchanged. Pick another directory
or a different seed and try again. Files created during setup are never overwritten.

On Windows the CLI also recognizes a package manager's directory link when the path
to the executable uses a shortened Windows folder name.

### CLI flags

The argument parser is intentionally dependency-free (no oclif/yargs) for a fast cold start and a
tiny install footprint. Beyond the positional `[name]`, the shipped `src/bin.ts` accepts these
additive options — every one defaults to the prior behavior, and unknown `--flags` are ignored so
future flags stay forward-compatible:

| Flag | Meaning |
|---|---|
| `[name]` | Positional project name; pre-fills the prompt and names the new folder. |
| `--name <name>` | Alternative to the positional name (the positional wins if both are given). |
| `--target-dir <dir>` | Write into `<dir>` instead of `<cwd>/<name>` (advanced / CI). |
| `-y`, `--yes`, `--non-interactive` | Skip the TTY and use documented defaults (seed: blank, git: github, model: hosted). |
| `-h`, `--help` | Print usage and exit `0` without scaffolding. |
| `-V`, `--version` | Print the `create-ever-zero` version and exit `0` without scaffolding. |
| `--` | POSIX end-of-options marker, so a name beginning with `-` is still reachable. |

```
node scripts/create-ever-zero.mjs acme --target-dir ../acme --yes
node scripts/create-ever-zero.mjs --name acme --target-dir ../sites/acme --yes
```

> Both `--name <value>` and `--name=<value>` forms are supported; a value-taking flag with a missing
> value fails fast with a clear message.

## What it produces

- `ever.yml` — the declarative root config (YAML, never `ever.config.ts`). Provider selections
  are recorded as **tokens**; secrets are referenced by name, never inlined (Principle 9). Every
  emit runs through `assertNoInlineSecrets` (overridable via `DEFAULT_SECRET_PATTERNS`), so a pasted
  credential (`sk-…`, `ghp_…`, `AKIA…`, `xox[bp]-…`, or an `apiKey:`/`password:` line) can never be
  committed (NFR-003).
- `.ever/` — the framework-managed, committed, reviewable folder: `instructions.md`, `state.json`
  (schema-versioned via `STATE_VERSION`), and the curated `kit/`, `journal/`, `evals/` skeletons
  (kept committed with `README.md` placeholders).
- Optional seed content (a `docs/` copy or an `about/index.md` intent file) grounding the first
  render. The docs seed copies only document extensions (`.md`/`.mdx`/`.markdown`/`.txt`/`.json`/
  `.yml`/`.yaml`/`.pdf`/`.csv`), never follows symlinks, and skips VCS/build/dependency dirs — facts
  only, zero application code (Principle 1, FR-004).

Everything is written **create-only**: the writers never overwrite or delete a pre-existing path and
refuse any path that escapes the repo root, so output is provably non-destructive (NFR-004). The same
writer backs `initInPlace()` (used by `0 init` and the detected-app "init in place" choice), which
adds `.ever/` + `ever.yml` to the **current** repo without creating a new repository or touching your
existing files (FR-013..FR-016).

Run `git diff --cached` before setup in an existing checkout. If you have staged
changes, commit or unstage them first. Setup stops before writing project files
so those changes stay out of its commit. Unstaged edits and untracked files
outside the planned paths can stay where they are.

## The shared on-ramp engine

`src/onramp/` is the single source of truth for the three on-ramps — `classifyDirectory`,
`detectApp`, `autodiscover`, `scaffold`, `initInPlace`, the `ever.yml` emitter, and the config-name
rules used by the scaffolder, bare `0` and `0 init` (FR-023). It commits through a
swappable `GitProvider` (isomorphic-git), never a shelled-out `git` (Principle 8).

The `classifyDirectory` gate is a cheap, deterministic, **model-free** scan (NFR-005) that branches
the cwd into `empty` → scaffold, `detected-app` (Next.js/Astro) → in-place offer, or `has-content`
→ autodiscover. Autodiscovery infers each folder's role from its shape (front-matter Markdown →
`collection`, prose/PDFs → `rag`, images → `assets`); a per-folder marker (`ever.yml`/`.ever.yml`/…)
overrides inference (FR-010/FR-022). Detection is evidence-based and reports its signals (a
`next.config.*`/`astro.config.*` file or a recognized `package.json` dependency) plus informational
notes (e.g. Contentful/Sanity/Prisma SDKs, env files).

Each classification lists the root once and each candidate folder once. A folder marker takes
precedence over file inspection. Discovery checks the first Markdown file on its own. If needed,
it then reads groups of up to four prefixes and stops after the first group with front matter.
Each file contributes at most 64 bytes by default. A new classification sees subsequent edits.

The following options extend the defaults:

- `detectApp(cwd, { extraDepSignals, extraNoteHints })` — recognize extra `dependency → framework`
  / `dependency → note` signals beyond the Next/Astro built-ins.
- `autodiscover(cwd, { extraIgnoredDirs, frontMatterSniffBytes })` — skip extra folders and tune the
  Markdown front-matter sniff window (`FRONT_MATTER_SNIFF_BYTES`, default 64).
- `classifyDirectory(cwd, { detect, autodiscover })` — forwards the two option bags above.
- `assertNoInlineSecrets(raw, { patterns })` — tighten (never loosen) the secret gate.
- `resolveSeed` honors a configurable docs subdir / max walk depth via `collectDocs` options.

### Importable API

The package is also a library: `src/index.ts` re-exports the whole engine so bare `0`, `0 init`, and
tests call the exact same logic. The notable exports:

- **Orchestrators:** `runScaffolder` (+ `RunScaffolderOptions`), `main` / `parseArgs` / `USAGE`
  (+ `ParsedArgs`), `runOnboarding`, `validateProjectName`, `PromptCancelledError`.
- **Engine:** `classifyDirectory`, `detectApp`, `autodiscover`, `scaffold`, `initInPlace`,
  `resolveFolderConfig`, plus their option/result types and the constants
  (`ACCEPTED_CONFIG_NAMES`, `ROOT_CONFIG_NAME`, `DEFAULT_AUTHOR`, `IMAGE_EXTS`, `PROSE_EXTS`,
  `MARKDOWN_EXTS`, `IGNORED_DIRS`, `EMPTY_IGNORED`, `FRONT_MATTER_SNIFF_BYTES`) and errors
  (`DuplicateConfigError`, `RootConfigCollisionError`).
- **`ever.yml`:** `EverYmlSchema`, `buildEverYml`, `renderEverYml`, `emitEverYml`,
  `assertNoInlineSecrets`, `DEFAULT_SECRET_PATTERNS`.
- **Templates / seed:** `planDotEverSkeleton`, `planDotEverSkeletonInPlace`, `STATE_VERSION`,
  `IN_PLACE_INSTRUCTIONS_NOTE`, `PlannedFile`, `resolveSeed`, `DOC_EXTS`.
- **Git seam:** `IsomorphicGitProvider`, `defaultGitProvider`, `CommitCapableGitProvider`,
  `CommitRequest`.
- **Plugin (default export):** the package's `default` export is a `EverPlugin` (`src/plugin.ts`)
  that contributes the `create-ever-zero` command to the `0` kernel's `CommandPoint` and provides the
  commit-capable `GitProvider` for `GitProviderRef`. Importing it is side-effect-free.
- **Version:** `VERSION`.

> The plan's long-term home for this engine is `@ever-zero/core/src/onramp/` (D10). It lives here until
> that core submodule ships; the shapes do not change when it moves (see `src/onramp/contract.ts`).

## Package surface

- **`bin`:** `create-ever-zero` → `./dist/bin.js`.
- **`exports`:** `"."` → types `./dist/index.d.ts`, default `./src/index.ts` (the importable engine).
- **`type`:** `module` (ESM). Published `files`: `dist` + `src`.
- **Runtime deps:** `@ever-zero/core`, `@ever-zero/plugin`, `@clack/prompts`, `isomorphic-git`, `yaml`, `zod`.

## Scripts

- `pnpm build` — `tsc -p tsconfig.json`
- `pnpm typecheck` — `tsc --noEmit -p tsconfig.json`
- `pnpm test` — `vitest run` (e2e + the zero-app-code and non-destructiveness invariants, plus the
  hardening + on-ramp unit suites in `test/`)
- `pnpm test:watch` — `vitest` in watch mode

> Status: pre-alpha (`VERSION` / `package.json` version `0.0.0`). See `docs/specs/011-scaffolder-init/`
> for the spec, plan, data model, quickstart, and the `contracts/` (`cli-surface.md`,
> `onramp.contract.ts`, `ever-yml.schema.ts`).
