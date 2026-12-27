# Quickstart: Export adapters for external frameworks (`@ever-zero/export-*`)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/ · **Repo**: ever

> A short, **creds-free** walkthrough of exporting an Ever Zero agent into an external agent framework's
> artifact with the opt-in `@ever-zero/export-*` plugins and `0 export <target>`. Export is **one-way**
> (Ever Zero → a framework artifact), written **outside** the data repo, with an **honest fidelity
> report** of what the target framework can and cannot express. This is an **integration** surface,
> so the frameworks are named here: **Claude Code, the OpenAI Agents SDK, Gemini, CrewAI, Cursor,
> Copilot, Codex, GitHub Models** (niche/commercial like Lyzr are out of scope). The default Ever Zero
> path needs **none** of this — everything below activates only because you ran `0 add` + `0
> export`. The common prose/skills exports are **fully creds-free**; the code targets' tool bodies
> use the generation layer's offline deterministic-decode path in tests, so even those run without
> a model key.

## 0. The one idea

Your agent is **facts** (`ever.yml` + `.ever/`); an export is a **disposable build artifact** for
another tool, generated on demand and written **outside** your repo. You never hand-edit an export —
you edit facts and re-export. Every export tells you, honestly, **what it lost** in translation.

DIAGRAM: facts => 0 export <target> => materialize (037) => eval+policy gate => write OUTSIDE repo + honest fidelity

## 1. Start from any code-free Ever Zero agent

Nothing special is required — a normal facts repo. (If you already have one, skip ahead.)

```
acme-support/
  ever.yml                       # the agent's config (facts)
  tools/
    search.yaml                  # a declarative tool fact (schema, no code)
  .ever/
    instructions.md              # identity / standing guidance (a fact)
    skills/
      triage/SKILL.md            # a portable skill (Agent-Skills format)
```

```yaml
# ever.yml — a normal native agent. No `export:` block yet → nothing changes.
brand:
  voice: friendly, concise
agent:
  model: <your default model>
```

CALLOUT[key] Export is opt-in, one-way interop :: There is no mode in which a plain Ever Zero project
emits a foreign artifact. The adapters exist and lie dormant until you `0 add` one and run `0
export`. The default path stays code-free and creds-free.

## 2. Install an export adapter (opt-in)

Each framework is a separate `@ever-zero/export-<target>` plugin. Add the one(s) you want — they are
never installed by default (OSS-only rule):

```bash
0 add @ever-zero/export-claude-code      # Claude Code
0 add @ever-zero/export-cursor           # Cursor
0 add @ever-zero/export-github           # GitHub Models
# also available: @ever-zero/export-openai @ever-zero/export-gemini @ever-zero/export-crewai
#                 @ever-zero/export-copilot @ever-zero/export-codex
```

List what is installed and what each can honestly express (read-only, creds-free):

```bash
0 adapters
```

```text
EXPORT ADAPTERS (installed)
  claude-code   Claude Code         shape=skills  creds-free  (Apache-2.0 surface)
  cursor        Cursor              shape=prose   creds-free
  github        GitHub Models       shape=prose   creds-free  (publish: opt-in)
```

## 3. Export to Claude Code (skills shape — verbatim skill copy)

```bash
0 export claude-code
```

```text
[export] target=claude-code  shape=skills  out=.ever-export/claude-code/
[export] instructions             -> deterministic (template)         bytes-stable
[export] skills/triage/SKILL.md   -> copy (portable skill, verbatim)  zero-translation
[export] eval-gate: typecheck n/a · policy-gate ok                    status=Trusted
[export] cache put (claude-code, dataVersion a91…, seed —)
[export] -> wrote 2 artifacts to .ever-export/claude-code/ (gitignored; OUTSIDE the data repo)

FIDELITY (claude-code)        # the fixed ten-element catalog (FR-009)
  instructions  full
  tools         partial   tool contracts exported as descriptions; bodies are not Ever Zero-executable here
  skills        full      Agent-Skills SKILL.md copied verbatim
  subagents     absent    no sub-agent delegation in this artifact
  memory        partial   memory conventions emitted as guidance, not a live store
  hooks         absent    Claude Code hooks are not derived from Ever Zero facts in v1
  workflows     partial   workflows summarized as guidance, not an executable graph
  channels      absent    export is not a runtime — no inbound channels
  sandbox       partial   sandbox preference noted; the target fixes its own execution env
  model         full
```

The exported files live under `.ever-export/` (gitignored). Your fact repo is untouched — `git
status` shows nothing new to commit, and nothing was written under `.ever/`.

## 4. Read the honesty: nothing is silently dropped

Every `partial`/`absent` element carries a reason. This is the contract (Principle 5): the adapter
**cannot** fake a capability the target lacks, and you see the loss **before** you rely on the
artifact. The most-dropped elements (hooks, sub-agents) are surfaced explicitly, never hidden.

```bash
0 export claude-code --json | jq '.elements[] | select(.level != "full")'
```

```json
{ "element": "tools",     "level": "partial", "note": "tool contracts exported as descriptions; bodies are not Ever Zero-executable here" }
{ "element": "subagents", "level": "absent",  "note": "no sub-agent delegation in this artifact" }
{ "element": "hooks",     "level": "absent",  "note": "Claude Code hooks are not derived from Ever Zero facts in v1" }
```

## 5. Export to Cursor (prose shape — fully deterministic)

A prose target is pure transcription — no model call, fully reproducible, creds-free:

```bash
0 export cursor --out .ever-export/cursor
```

```text
[export] target=cursor  shape=prose  out=.ever-export/cursor/
[export] <rules/instructions file>  -> deterministic (template)   bytes-stable
[export] eval-gate: policy-gate ok                                status=Trusted
[export] -> wrote 1 artifact to .ever-export/cursor/

FIDELITY (cursor)             # abbreviated; all ten elements under --json (FR-009)
  instructions  full
  tools         partial   tools described as guidance, not executable definitions
  skills        partial   skills summarized into the rules file (Cursor has no SKILL.md slot)
  subagents     absent    Cursor has no sub-agent delegation surface
  hooks         absent    Cursor has no lifecycle-hook surface for these facts
  workflows     absent    no executable workflow graph in the rules file
  ... (model, memory, channels, sandbox under --json)
```

## 6. The hot path never re-exports

Re-run with no fact change: every artifact is a cache hit, so the engine skips both generate and the
gate — identical to a page served from cache.

```bash
0 export claude-code
```

```text
[export] instructions             -> cache HIT (claude-code, dataVersion a91…)
[export] skills/triage/SKILL.md   -> cache HIT
[export] -> 0 regenerated, 2 served from cache
```

Edit one fact and only the affected artifact re-exports (per-artifact `dataVersion`, 037). Cosmetic
diffs (whitespace/CRLF, a comment) do **not** re-export — facts are normalized before hashing.

## 7. A code-shape target (OpenAI Agents SDK) — typed bodies, seed-pinned

A `code` target (OpenAI Agents SDK, CrewAI) emits a program: deterministic signatures with
AI-authored tool bodies, pinned by `seed`, eval-gated by the framework's own validator, cached. The
body uses the generation layer's offline deterministic-decode path in tests, so it runs creds-free:

```bash
0 add @ever-zero/export-openai
0 export openai --seed 7
```

```text
[export] target=openai  shape=code  out=.ever-export/openai/  seed=7
[export] <agent entry>            -> deterministic (template)        bytes-stable
[export] tools/search (module)    -> ai (generation layer)           seed=7
[export]   ground=tools/search.yaml(schema)+instructions  constrain=typed-tool  Output=Untrusted
[export] eval-gate: typecheck ok · runtime-validate ok (framework validator)   status=Trusted
[export] -> wrote 2 artifacts to .ever-export/openai/

FIDELITY (openai)
  instructions  full
  tools         full      typed tool modules generated
  skills        partial   skills folded into instructions (no native SKILL.md slot)
  hooks         absent
  channels      absent
  ... (--json for the rest)
```

## 8. Optional `ever.yml` sugar (still all-optional)

You never need config — `0 export <target>` works from an installed adapter. But you may set a
default and per-target output dirs declaratively (secrets, if any, by name):

```yaml
# ever.yml — PROPOSED. All keys optional; omitting `export:` changes nothing.
export:
  default: claude-code                 # `0 export` with no arg uses this
  targets:
    claude-code: { outDir: .ever-export/claude-code }
    cursor:      { outDir: .ever-export/cursor, commit: true }   # opt-in committed artifact
    openai:      { outDir: .ever-export/openai, seed: 7 }
```

`commit: true` writes the export into the tree as a **clearly-marked generated artifact** (banner +
`.gitattributes` `linguist-generated`), reviewable like a lockfile, **never the source of truth**;
committing earns the stronger gate (golden eval on top of typecheck + the framework validator).

## 9. The opt-in publish leg (the ONLY thing that needs credentials)

`0 export` itself never touches the network. A target that can push to a hosted service (e.g. GitHub
Models) gates that behind an explicit `publish: true` and **by-name** secrets:

```yaml
# ever.yml
export:
  targets:
    github:
      outDir: .ever-export/github
      publish: true                    # opt-in; ONLY now is a network/secret needed
      secrets:
        token: GITHUB_MODELS_TOKEN     # NAME only — resolved via the secrets provider (P9)
```

A blank/whitespace `GITHUB_MODELS_TOKEN` is treated as **absent** (fail loud), never sent as an empty
token. Without `publish`, the GitHub Models export is just a local file — fully creds-free.

## 10. Explain an exported artifact with `0 why`

The existing `0 why` verb (037) reads an exported artifact's provenance — including its fidelity:

```bash
0 why .ever-export/openai/tools/search.py
```

```text
EXPORTED ARTIFACT  .ever-export/openai/tools/search.py
  target        openai          (0 export openai)
  shape         code            path=ai (typed body)
  from facts    tools/search.yaml, .ever/instructions.md
  seed          7               (deterministic; same seed → same bytes)
  eval-gate     typecheck ok · runtime-validate ok                → Trusted
  fidelity      tools=full · skills=partial · hooks=absent · channels=absent
  cache         (openai, dataVersion d41…, seed 7)  HIT
  one-way       export only — nothing was read back into the data repo
```

## 11. Verify it (creds-free)

Everything above is REAL-testable without a credential: prose/skills exports are deterministic, and
the code targets honor the typed `outputSchema` boundary via the generation layer's offline
deterministic-decode mode.

```bash
pnpm build
pnpm typecheck
pnpm test            # exercises declareManifest → materialize (offline) → eval+policy gate → write + fidelity
```

A passing run proves the invariants operationally: a code-free agent produced a gated, cached,
provenance-bearing artifact **outside** the data repo; nothing entered git (cache-only default);
nothing was read back (one-way); and every lossy element was reported with a reason.

## 12. What you did and did not need

| You needed | You did NOT need |
|---|---|
| `0 add @ever-zero/export-<target>` + `0 export <target>` | any change to your default code-free agent |
| declarative facts (instructions, `tools/*.yaml`, skills) | a model key for prose/skills (or the test path) |
| an output dir outside the data repo (defaulted) | to commit anything (cache-only by default) |
| (optional) the `export:` block for a default/outDir | a credential — unless you opted into `publish` |
| `0 adapters` / `0 why` to inspect fidelity | to hand-edit any exported file (re-export from facts) |
