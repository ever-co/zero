---
title: Build an agent (code-free)
sidebar_position: 50
description: "Author an autonomous agent as declarative facts — instructions, skills, and tools in Markdown and YAML — and run it on Ever Zero's native runtime with zero application code."
---

# Build an agent (code-free)

Ever Zero is an AI-native **web and agent framework**: the same data repo of facts that renders a
website can also define and run an autonomous agent. This guide shows how to author an agent
entirely as **facts** — an identity, skills, and tools written in Markdown and YAML — and run
it on Ever Zero's **native runtime** with **zero lines of application code**.

This is the agent counterpart of Ever Zero's web promise: *Count Lines Of Code → 0*. A finished
agent is content plus `ever.yml` plus `.ever/` guidance — a description of what the agent *is*,
not a codebase.

:::note Two principles do the heavy lifting

- **Facts, never code (Principle 1).** The data repo stores only what is true about the agent
  (its identity, rules, skills, tool contracts) as declarative YAML and Markdown — never an
  implementation. Ever Zero never *requires* code in the data repo.
- **The Agent is the handler (Principle 2).** At run time, a swappable *agent provider* turns a
  request plus the assembled facts into output. The model is one field of that provider, not the
  thing you write.
:::

## What you author

An agent is described by a small set of recognized files. None of them is code; all are
optional except a place to put the agent's standing guidance.

| Concept | What it is | Authored as | Lives at |
|---|---|---|---|
| Instructions / identity | who the agent is, its rules, its framing | Markdown prose | `.ever/instructions.md` (canonical writable sink); aliases like `SOUL.md`, `RULES.md`, `PROMPT.md`, `AGENTS.md` are recognized too |
| Skills | reusable, model-readable procedures the agent loads on demand | Agent-Skills `SKILL.md` (Markdown + YAML frontmatter) | `.ever/skills/<id>/SKILL.md` |
| Tools | typed capabilities the agent may call | a tool **contract** in YAML (input/output schema) — no implementation | `tools/<name>.yaml` |
| Sub-agents | delegated helpers with their own identity and least-privilege tools | Markdown with frontmatter | `.ever/agents/<name>.md` |
| Selection & secrets | which providers/runtime win; secrets **by name** | declarative YAML | `ever.yml` |

Everything is read as **data**. Recognizing a file never executes anything inside it — a line
in an instructions or rules file shapes the prompt but does not change the runtime's permission
decisions, and recognizing a repo generates no code (Principle 5, Principle 6).

## 1. Start a project

```bash
0 init        # scaffold a code-free Ever Zero project (ever.yml + .ever/)
```

The native runtime is the **default**: with no `runtime:` selected in `ever.yml`, Ever Zero resolves
its own fully-OSS, code-free runtime and handles every request itself. You do not select or
configure anything to get the default — omission *is* the selection.

```yaml
# ever.yml — a native agent project. No runtime target → the native runtime wins.
brand:
  voice: calm, precise
# (no `runtime:` block ⇒ native runtime, the default; no application code, ever)
```

## 2. Give the agent an identity (instructions)

Write the agent's standing guidance as prose in `.ever/instructions.md`. This is the **canonical
sink**: it is where teaching lands and it has the final say when guidance conflicts.

```markdown
<!-- .ever/instructions.md -->
You are the support agent for Acme. Be concise and candid.
Always cite the source document for any factual claim.
Never quote a price you cannot ground in the catalog.
```

Ever Zero also **recognizes** conventional instruction filenames at the repo root and folds them
into a single, ordered preamble — an *identity* file, a *rules* file, a *framing* file, and a
sectioned `AGENTS.md`. You may keep them split for readability; Ever Zero assembles them in a fixed,
published order so the same files always produce the same preamble. The assembled order
(proposed) is, by slot: identity → rules → … → framing → `.ever/instructions.md` (last, so the
canonical sink wins on conflict).

:::info One sectioned `AGENTS.md`, two audiences (proposed)

A single `AGENTS.md` can carry **both** general repo/coding-assistant guidance **and** an
agent-instruction section. Ever Zero reads the whole file but routes **only** the agent section into
the served agent's prompt; the rest stays repo-tooling and never reaches the model. A
pre-existing plain `AGENTS.md` (no recognized agent section) keeps its current meaning entirely.
The agent section is marked either with an explicit fenced marker or a recognized heading.

```markdown
<!-- AGENTS.md -->
# Repo guidance (for coding assistants)
Use pnpm. Run `pnpm test` before pushing.

<!-- ever:agent -->
## Persona
You are the support agent for Acme. Be concise and cite the docs you used.
<!-- /ever:agent -->
```
:::

You can also **teach** the agent from the CLI; teaching writes the canonical sink only — never
your authored files — so it is reviewable and reversible in Git (Principle 10):

```bash
0 always "cite the source doc for every factual claim"
0 never  "quote an unverifiable price"
0 tone   "warm but brief"
```

```bash
git diff --stat .ever/instructions.md   # the taught rule landed here (reviewable)
git diff --stat RULES.md                # unchanged — teaching never edits authored files
```

## 3. Add a skill (a procedure, in Markdown)

A **skill** is a reusable, model-readable procedure in the Agent-Skills `SKILL.md` format
(Markdown body + YAML frontmatter). Skills are loaded on demand and may declare a
least-privilege tool allow-list. The format is portable and recognized verbatim.

```markdown
<!-- .ever/skills/triage/SKILL.md -->
---
name: Triage
description: Classify an incoming support request, then route it.
# allowed-tools: [search]    # optional least-privilege tool allow-list (Principle 9)
---

# Triage

1. Read the request and identify the customer's intent.
2. Search the knowledge base for a grounded answer.
3. If it is a refund request, hand off to a human checker.
```

Scaffold and inspect skills with the CLI:

```bash
0 new triage --title "Triage" --description "Classify and route a support request."  # writes a blank SKILL.md
0 add <skill>            # install a skill from the catalog
0 skills list            # list the skills this project resolved
```

> Skills are a strong native capability today (a skill manifest, the skill extension point, a
> three-level loader, and `0 add` from the catalog already exist). The blank-skill scaffold
> (`0 new`) and the read-only `0 skills list` projection are part of the `0`
> surface.

## 4. Add a tool (a contract, in YAML)

A **tool** is a typed capability the agent may call. You author its **contract** — name,
description, and input/output schema — as YAML. You do **not** write its implementation in the
data repo; native tool execution runs the declared contract behind a permission gate.

```yaml
# tools/search.yaml — a fact: the tool's contract, not its implementation.
name: search
description: Search the support knowledge base for an answer.
input:
  query: { type: string, description: the user question }
output:
  hits: { type: array, items: { type: string } }
```

Tools are accumulated through the native tool extension point and are subject to a host gate, so
a skill may only use the tools its frontmatter allows. Authored as a declarative contract, a
tool needs no code on the default path — the agent runs it from YAML.

## 5. (Optional) Delegate to a sub-agent

A sub-agent is a delegated helper with its **own** identity and a least-privilege tool set.
Author it as Markdown with frontmatter; it assembles its instructions from its own directory,
not the root agent's.

```markdown
<!-- .ever/agents/researcher.md -->
---
name: researcher
description: Gather and summarize background facts for the support agent.
tools: [search]          # least-privilege: only the tools this sub-agent needs
context: separate        # its own session/context
---

You research background facts. Cite every source. Do not answer the customer directly.
```

```bash
0 agents          # manage sub-agents (least-privilege tool sets; separate or shared context)
```

## 6. Run it — code-free and creds-free

With instructions, a skill, and a tool in place, run the agent on the native runtime:

```bash
0 dev                                   # boot the native runtime and serve the agent
# then drive a turn over the served HTTP surface — the runtime IS the request handler (Principle 2):
curl -s http://127.0.0.1:3000/ \
  -H 'content-type: application/json' \
  -d '{"prompt":"A customer asks for a refund after 20 days."}'
```

(Bare `0` also opens the interactive agentic console for the same runtime; a channel POST to
`/channels/<name>` is the inbound-message path — see [Add channels](./add-channels.md).)

The default path needs **no application code** and **no model key**: when no model credential is
configured, Ever Zero's offline/deterministic provider answers, so the whole flow is exercisable in
tests without secrets. When you *do* configure a model, reference its credential **by name** in
`ever.yml` — the value lives in your environment or secret store, never in the repo (Principle 9):

```yaml
# ever.yml — a model credential, referenced by NAME only.
secrets:
  model: MODEL_API_KEY
```

A minimal, complete agent repo looks like this:

```text
acme-support/
  ever.yml                       # selection + secrets by name (no code)
  tools/
    search.yaml                  # a declarative tool contract
  .ever/
    instructions.md              # identity / standing guidance (the canonical sink)
    skills/
      triage/SKILL.md            # a portable Agent-Skills procedure
    agents/
      researcher.md              # an optional sub-agent
```

## How it runs (the request path)

At run time the **agent provider** is the request handler. On a request, Ever Zero:

1. **Assembles** the recognized instruction files into one ordered preamble (deterministic — no
   model call).
2. **Grounds** the request in your facts (instructions, skills, knowledge content) so claims
   trace to a source (Principle 5).
3. **Plans and produces** output via the agent provider (`generate` / `stream`). The output is
   born `Untrusted` and stays inert until the **policy gate** clears it (Principle 6). See the
   *Agent security & trust* concept page for the full trust model.
4. **Caches** the result; inference is the exception, not the default path (Principle 4).

The default agent provider is fully swappable behind a typed seam — the model vendor and the
agent framework are plugins, not the handler itself (Principle 8). You never edit the request
path; you edit facts.

## When code *is* involved (and why you still write none)

The native runtime runs your agent directly from facts — declarative tools from YAML, skills
verbatim — so **no code is generated** for a plain project. If you later opt in to a
code-shaped guest runtime (an alternative execution engine selected by a `runtime:` token in
`ever.yml`), Ever Zero's **generation/materialization layer** (specified under
`docs/specs/037-generation-layer/`) compiles the *same facts* into whatever that runtime needs
— including typed code for a `tools/*.yaml` contract — on demand. That generated code is:

- **eval-gated** (type-checked and validated) and `Untrusted` until the policy gate clears it;
- a **build artifact** — cached outside the repo, optionally committed as a clearly-marked,
  reviewable artifact (like a lockfile), regenerated when its source facts change;
- **never the source of truth and never required** — the code-free path remains the default
  (Principle 1).

You still author only facts; the engine, not you, writes any code a guest runtime requires. If
you bring your own hand-written module for a slot, Ever Zero uses yours and generates nothing for it.

## Verify

The whole agent is REAL-testable without a credential, because recognition and assembly are
deterministic and the offline provider answers creds-free:

```bash
0 dev                 # boots; the native runtime wins the runtime seam
# drive a turn over the served surface (the runtime is the request handler; gate-before-execute):
curl -s http://127.0.0.1:3000/ -H 'content-type: application/json' -d '{"prompt":"..."}'
pnpm test             # exercises recognition → assembly → run (offline, creds-free)
```

## Recap

| You author (facts) | You never write |
|---|---|
| `.ever/instructions.md` (+ recognized `SOUL.md`/`RULES.md`/`PROMPT.md`/`AGENTS.md`) | an agent runtime or request handler |
| `.ever/skills/<id>/SKILL.md` (Agent-Skills) | skill execution code |
| `tools/<name>.yaml` (tool contracts) | tool implementations (default path) |
| `.ever/agents/<name>.md` (sub-agents) | orchestration code |
| `ever.yml` (selection + secrets by name) | an `ever.config.ts` or any code in the repo |

An agent on Ever Zero is a **description of behavior**, authored as facts and run on a swappable
native runtime — code-free by default, creds-free to test, and reviewable in Git.

---

*Status note.* What exists today: `.ever/instructions.md` recognition, the skill manifest /
skill extension point / three-level loader with `0 add`, declarative tools via the tool
extension point with a host gate, sub-agents (`.ever/agents/<name>.md`) with least-privilege
tool sets, and a default agent provider behind the `AgentProvider` seam. Marked **proposed**
above: the unified multi-file instruction assembler and assembly order, the sectioned
`AGENTS.md` agent-section routing. The relevant specifications live under `docs/specs/`
(`036-agent-layout-recognition`, `037-generation-layer`, `041-agent-instructions`,
`042-cli-agent-verbs`).
