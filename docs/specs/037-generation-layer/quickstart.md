# Quickstart: Generation / materialization layer (`MaterializationProviderRef`)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/ · **Repo**: ever

> A short, **creds-free** walkthrough of the generation layer: how a code-free data repo
> materializes a *selected runtime's* required artifacts (including code) on demand —
> deterministic templating where a 1:1 map exists, constrained generation where not — all
> eval-gated, cached, and regenerated on fact change. Generic phrasing: a target named `a`
> stands for "a code-shaped guest runtime selected in `ever.yml`"; no product names. The
> default native path needs **none** of this; everything below activates only because a
> `runtime:` target was opted in. The creds-free deterministic-decode (offline) path lets
> these steps run in tests without a model key.

## 0. The one idea

Facts are the source of truth; generated code is a disposable build artifact. You never edit
generated code — you edit facts and let the engine regenerate. Steps 1-2 below are the whole
thesis: a declarative tool fact becomes a typed module whose *signature* is deterministic and
whose *body* is generated and eval-gated, cached so the hot path never regenerates.

DIAGRAM: facts => select target => gather => generate => eval-gate => cache => materialize (+commit)

## 1. The default path needs zero generated code

A finished native project is content + `ever.yml` + `.ever/` guidance — *Count Lines Of
Code → 0*. With no code-shaped `runtime:` selected, the generation layer is **dormant**:

```yaml
# ever.yml — a native project. No runtime target → no codegen, ever.
brand:
  voice: friendly, concise
# (no `runtime:` target, no `materialize:` block)
```

```bash
0 build      # renders the site; generates NO .ts — the engine never runs
0 why /      # explains a rendered page (the existing branch)
```

CALLOUT[key] Generation is opt-in machinery :: There is no mode in which a plain Ever Zero project
emits `.ts`. The engine exists and lies dormant until a code-shaped runtime target is
selected. This is how "code never required" and "run a code-shaped runtime" coexist — they
never apply to the same project unless its author opted in.

## 2. Opt in to a code-shaped runtime target

Add a `runtime:` selection by name and (optionally) a `materialize:` block. All keys are
optional with sane defaults; the model credential is referenced **by name** (Principle 9).

```yaml
# ever.yml — opt in to a code-shaped target named `a`. (Generic; no product name.)
runtime: a                       # selects a guest target → generation may run

runtime:
  codegen:
    outDir: .ever-build          # configurable output folder (gitignored build cache)

materialize:
  commit: false                  # DEFAULT: cache-only (nothing enters git)
  seed: 7                        # pin for reproducible generation (part of the cache key)
  eval:
    typecheck: always            # L1 — always
    runtimeValidate: always      # L2 — the runtime's own validator, always
    golden: on-commit            # L3 — required only before commit
  regenerate: on-fact-change

secrets:
  model: MODEL_API_KEY           # by NAME only; never the value
```

The project itself stays code-free. Here is a minimal repo with one declarative tool fact and
one portable skill:

```
acme-support/
  ever.yml                       # the config above
  tools/
    search.yaml                  # a declarative tool fact (input/output schema, no code)
  .ever/
    instructions.md              # identity / standing guidance (a fact)
    skills/
      triage/SKILL.md            # a portable skill (Agent-Skills format)
```

```yaml
# tools/search.yaml — a fact: the tool's contract, not its implementation.
name: search
description: Search the support knowledge base for an answer.
input:
  query: { type: string, description: the user question }
output:
  hits: { type: array, items: { type: string } }
```

## 3. Materialize on demand

`0 build` (or a hosted re-bake) runs the six-step pipeline for the selected target. The
console trace shows the per-artifact dispatch — most artifacts are deterministic or copied;
only genuine code bodies take the AI path:

```bash
0 build
```

```text
[gen] target=a artifacts=3
[gen] agent-entry              -> deterministic (template)            bytes-stable
[gen] tools/search (module)   -> ai (AgentProviderRef.generate)      seed=7
[gen]   ground=tools/search.yaml(schema)+instructions  constrain=typed-tool  Output=Untrusted
[gen] skills/triage/SKILL.md  -> copy (portable skill, verbatim)     zero-translation
[gen] eval-gate: typecheck ok · runtime-validate ok                  status=Trusted
[gen] cache put (a, dataVersion d41…, seed 7)
[gen] -> wrote 3 artifacts to .ever-build/ (gitignored build cache)
```

What happened, mapped to the data model:

| Artifact | Mode | Why |
|---|---|---|
| the agent-entry module | `deterministic` | model/instructions/sandbox transcribe 1:1 from facts |
| `tools/search` module | `ai` | a typed signature (deterministic) wrapped around an **AI-authored body** |
| `triage/SKILL.md` | `copy` | the portable skill format is universal — byte-copied, never generated |

The generated files live under `.ever-build/` (gitignored). The fact repo is untouched —
`git status` shows nothing new to commit.

## 4. Hot path never regenerates

Re-run `0 build` with no fact change: every artifact is a cache hit, so the engine skips both
generate and eval-gate.

```bash
0 build
```

```text
[gen] target=a artifacts=3
[gen] agent-entry             -> cache HIT  (a, dataVersion …, seed 7)
[gen] tools/search (module)  -> cache HIT  (a, dataVersion d41…, seed 7)   no model call
[gen] skills/triage/SKILL.md -> cache HIT
[gen] -> 0 regenerated, 3 served from cache
```

CALLOUT[pro] Generate once per dataVersion, serve forever :: AI codegen is expensive (a model
call + typecheck + the runtime's build). The cache pays it **once** per `(target, dataVersion,
seed)`. A repo that never edits `tools/search.yaml` runs the model for that tool exactly zero
times after the first materialization — identical to a page rendered once and served from
cache.

## 5. Regenerate surgically on a fact change

Edit one fact; only the affected artifact's `dataVersion` changes, so only it regenerates.

```yaml
# tools/search.yaml — add an optional `limit` input
input:
  query: { type: string, description: the user question }
  limit: { type: number, description: max results }   # changed
```

```bash
0 build
```

```text
[gen] agent-entry             -> cache HIT   (unaffected)
[gen] tools/search (module)   -> MISS → ai regenerate   seed=7   (its dataVersion moved)
[gen]   eval-gate: typecheck ok · runtime-validate ok    status=Trusted
[gen] skills/triage/SKILL.md  -> cache HIT   (unaffected)
[gen] -> 1 regenerated, 2 served from cache
```

Editing a comment (a cosmetic diff) would **not** regenerate: facts are normalized (LF,
trimmed) before hashing, so `dataVersion` is stable across whitespace/CRLF churn.

## 6. Bring your own code — it is never overwritten

If your imported project already ships a hand-written module for a manifest slot, the engine
uses **yours** and generates nothing for that slot. Add a real `tools/search.ts` and rebuild:

```bash
0 build
```

```text
[gen] tools/search (module)   -> user-authored (no banner) → used as-is, not generated
[gen] -> generation fills only gaps; your file is off-limits
```

The manifest is a **gap list, not a clobber list**. Generated files carry a `@ever-generated`
header banner; a file without one is user-authored and the engine never touches it.

## 7. Opt in to committing a generated artifact

`commit: true` writes the artifact into the tree as a **clearly-marked generated artifact**,
reviewable in a PR like a lockfile. Committing earns the **stronger gate** — a golden eval on
top of the always-on typecheck + runtime-validate.

```yaml
# ever.yml
materialize:
  commit: true                   # opt in; now requires golden eval before the commit lands
```

A committed file opens with a provenance banner and is marked generated in `.gitattributes`:

```ts
// @ever-generated target=a artifact=tools/search.ts
// @ever-provenance dataVersion=d41… seed=7 path=ai generator=model:…
// @ever-source tools/search.yaml, .ever/instructions.md
// @ever-validators typecheck=ok runtime-validate=ok golden=ok  status=Trusted
// DO NOT EDIT — regenerated from facts on dataVersion change (0 why tools/search.ts).
// Bring your own tools/search.ts to override; a user file is never overwritten.
```

```gitattributes
# .gitattributes — generated artifacts are derived output, not source.
.ever-build/**            -diff linguist-generated
**/*.ever.ts             linguist-generated
.ever/generated.json     linguist-generated
```

CALLOUT[con] A committed artifact is never the source of truth :: The facts are canonical; the
committed `.ts` is a snapshot of what they currently generate. Hand-edit it and the next
`dataVersion`-triggered regen **overwrites** it (and the banner says so). Committing is for
auditability and tree-based deploys — never for turning generated code into a fact (that would
break Principle 1).

## 8. Explain a generated artifact with `0 why`

The existing `0 why` verb is extended with a branch for generated artifacts. Point it at a
generated file and it reads the provenance record:

```bash
0 why tools/search.ts
```

```text
GENERATED ARTIFACT  tools/search.ts
  target        a               (selected in ever.yml: runtime: a)
  path          ai              constrained generation (no 1:1 template)
  from facts    tools/search.yaml, .ever/instructions.md
  learned in    0-chat 7f3a…    ("teach me a web-search tool")  [if applicable]
  seed          7               (deterministic; same seed → same bytes)
  generator     model:…         via the web-render engine
  eval-gate     typecheck ok · runtime-validate ok · golden ok   → Trusted
  cache         (a, dataVersion d41…, seed 7)  HIT
  override      drop a hand-written tools/search.ts to replace this (never overwritten)
```

## 9. Verify it (creds-free)

Everything above is REAL-testable without a model key: the constrained-decode path honors the
typed `outputSchema` boundary in a deterministic offline mode, so the AI step runs creds-free
in tests.

```bash
pnpm build
pnpm typecheck
pnpm test            # exercises gather → generate (offline) → eval-gate → cache → materialize
```

A passing run proves the invariants operationally: a code-free repo produced a gated, cached,
provenance-bearing artifact; nothing entered git (cache-only default); editing one fact
regenerated exactly one artifact; and a user-authored file was left untouched.

## 10. What you did and did not need

| You needed | You did NOT need |
|---|---|
| `ever.yml` with a `runtime:` target + optional `materialize:` block | any `.ts` in the data repo (code is never required) |
| declarative facts (`tools/*.yaml`, instructions, skills) | a model key for the test path (creds-free offline decode) |
| `0 build` / `0 why` | to commit anything (cache-only by default) |
| the `outDir` knob (optional) | to hand-write or hand-edit any generated file |
