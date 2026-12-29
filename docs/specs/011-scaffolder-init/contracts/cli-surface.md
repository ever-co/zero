# Contract: CLI surface — `create-ever-zero`, bare `0`, `0 init`

**Feature**: `011-scaffolder-init` · **Spec**: ../spec.md · **Plan**: ../plan.md

The observable command-line contract for the three on-ramps. Shapes are taken verbatim from
Table 20 (§38), §70.1, and the walkthroughs §71.1 & §71.2.
`create-ever-zero` is a separate package; `0 init` and bare-`0` branching are registers of the one `0`
binary (NFR-006). Built on **oclif** verbs + **Ink** prompts (Appendix L.4).

---

## 1. `npx create-ever-zero [name]` — scaffold a new data repo

This is the intended registry command. The [quickstart](../quickstart.md) shows how to use
the local build while the registry name is a placeholder.

**Purpose:** "Scaffold a new data repo + `ever.yml` + `.ever/`" — the `create-next-app` analogue
(Table 20; §70.1). FR-001.

**Prompts** (§71.1 verbatim; FR-002):
```
? seed from…   (a) a prompt   (b) a folder of docs   (c) nothing — start blank
? Git host?    github
? who serves the model?   hosted (AI Gateway)
```

**Success output** (§71.1):
```
✓ created <name>/  ·  ever.yml + .ever/  committed
```

**As built — additive bin surface (FR-037):** beyond the positional `<name>`, the shipped
`apps/create-ever-zero/src/bin.ts` accepts `--name <name>`, `--target-dir <dir>`, `-y`/`--yes`/
`--non-interactive` (skip the TTY; defaults seed: blank, git: github, model: hosted), `-h`/`--help`,
`-V`/`--version`, and a POSIX `--` end-of-options marker; unknown flags are ignored (forward-compat).
A cancelled prompt exits `130`; any other failure exits non-zero with the message. Onboarding prompts
are implemented with `@clack/prompts` (NFR-013), not Ink; the contract here is identical either way.
The engine is also importable (`apps/create-ever-zero/src/index.ts`, FR-038) and loadable as a `EverPlugin`
(`plugin.ts`, FR-039).

**Postconditions (testable):**
- A directory `<name>/` exists containing a root `ever.yml` (YAML) and a `.ever/` folder (FR-003).
- The repo has **0 lines of application code** (FR-004; inspect the files in the scaffold commit, §71.2).
- The root config is `ever.yml`, **not** `ever.config.ts` (FR-018; Appendix L.1).
- The repo is committed (FR-003) via the GitProvider seam.
- `seed = docs` → the named folder's content grounds the first render (FR-005); `seed = blank` →
  still a valid committed repo (FR-007).

**Open:** offline / no-host completion `[NEEDS CLARIFICATION: CL-4]`; re-run over existing target
`[CL-2]`.

---

## 2. `0` (bare) — branch on what the directory holds

**Purpose:** "Open the agentic console… or branch on what the directory holds (§24.7)" (§70.1).
FR-008, FR-023.

**Branch table** (§24.7 "three sensible defaults"):

| Directory state | Branch | Behavior | Req |
|---|---|---|---|
| **empty** | scaffold | run the `create-ever-zero` flow rather than open the console against nothing | FR-009 |
| **has content** | autodiscover | read + index existing material; first render is grounded in it, not blank | FR-010 |
| **detected app** (Next/Astro) | offer in-place | report what was detected, then present the three choices | FR-011/012 |
| **ever-repo** (ever.yml + .ever/) | console | already initialized → open the agentic console; do not re-scaffold | FR-024 |

**As built (drift):** the shipped CLI gate recognizes a **fourth** state — `ever-repo` — that the
original three-row table omitted. `apps/cli/src/repo-context.ts` (`resolveRepoContext`) returns
`DirState = "empty" | "has-content" | "detected-app" | "ever-repo"`, and `apps/cli/src/dispatch.ts`
(`decideBareBranch`) maps them to `{ kind: "scaffold" | "autodiscover" | "offer-init" | "console" }`
respectively. `ever-repo` is decided first (a lone `ever.yml` without `.ever/` is NOT an Ever Zero repo).
The module path is `dispatch.ts` + `repo-context.ts`, not the plan's `bare/dispatch.ts`.

**Detected-app prompt** (§71.2, example)

```text
Ever Zero detected Next.js in this folder.
  a) Initialize here and commit .ever/ and ever.yml (create a local Git repo if needed)
  b) Full source migration — show the next command
  c) Observe traffic only — show the next command
Choose a, b or c, or press Enter to cancel:
```

The shared detector reads framework markers without evaluating app code. The app
takes precedence over content (CL-1). Only **a** runs setup. **b** prints
`0 migrate --help` for a separate destination (spec 015). **c** prints
`0 shadow --help` for an initialized repo and an origin the user controls (spec 014).
Neither starts the operation. Enter and Ctrl-C cancel with exit 130. Any other
unrecognized answer exits 2. All three of these exits leave the folder untouched.

With redirected input or output or with `CI` set, the CLI prints a JSON object with
`branch` set to `offer-init`, `detectedApp` set to `next` or `astro`, a `hint` and
the `choices` array `["init-in-place", "source-migration", "observe-traffic"]`.
It never waits for input or runs setup in this mode.

Content-only folders still receive a read-only hint pending the indexing and consent decision (CL-6).

---

## 3. `0 init` — initialize in the current folder

**Purpose:** "Initialize Ever Zero in place in the current repo (in-place init, §24.7) without
scaffolding a new one" (§70.1). FR-017.

**Success output** (§71.2 verbatim):
```
+ added .ever/ + ever.yml to THIS repo · your app untouched
✓ Ever Zero now renders alongside what you have
```

**Postconditions (testable):**
- A `.ever/` folder and a root `ever.yml` are added to the **current** repo (FR-013).
- Setup uses the current repository. If the folder has no Git repository,
  the setup choice explicitly includes creating a local one there (FR-015).
  Existing app files are preserved byte for byte (FR-014, NFR-004).
- Reports that Ever Zero renders alongside the existing app (FR-016).
- Identical effect to bare-`0` choice (a), via the same `initInPlace()` (research D8/D10).

**Shared implementation**

Both entry points call `initInPlace()` in `apps/create-ever-zero/src/onramp/scaffold.ts`.
The writer adds `ever.yml` and the full `.ever/` skeleton with `instructions.md`,
`state.json`, `kit/`, `journal/` and `evals/` in one local commit. The interactive
choice prints the success lines. The explicit `0 init` command returns them in
its structured `report` field.

**Open:** re-run over existing `.ever/` `[CL-2]` — *resolved per register:* `0 init` idempotent no-op;
engine `scaffold` refuse-to-overwrite; bare `0` opens the console (FR-024).

---

## Exit semantics (all three)

- Success → exit `0` after a single reviewable commit (FR-003; Principle 10).
- Duplicate accepted config names in a folder encountered during scan → **fail fast**, non-zero
  exit, no partial write (FR-021; §13.1).
- Secrets never echoed or written to `ever.yml`; provider selections recorded as tokens (NFR-003).
