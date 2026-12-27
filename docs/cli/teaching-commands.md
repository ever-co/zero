---
title: Teaching Commands
sidebar_position: 4
description: The 0 fact/correct/prefer/always/never/learn/replay verbs that coach the model by writing reviewable diffs to the data repo — not CRUD operations.
---

# Teaching Commands

Teaching commands are where the `0` CLI departs from every framework CLI before it. The conventional verbs (`dev`, `build`, `deploy`, …) manage a *project*; teaching commands **coach a model**. You state an intent — a fact, a correction, a preference, a rule — and the model decides what changes in the data repo (§13). The unit is **intent**, never a CRUD operation.

:::info You coach; the model edits
`0 fact` is not a hardcoded field write. It is a prompt the model interprets, deciding *where* the fact belongs and *what else* it implies, then proposing a reviewable diff (§24.4). Facts and corrections become **content**; preferences, rules, and tone become **durable guidance** under `.ever/` (§13, §45). Teaching compounds: the model gets better at *your* site the more you coach it.
:::

## The teaching verbs

| Command | Teaches the model… | Lands in |
| --- | --- | --- |
| `0 fact "SF headcount is 200 now"` | a fact — it files it where it belongs | content / a facts store |
| `0 correct "we no longer ship to CA"` | to fix a wrong belief | the relevant content |
| `0 forget "the 2024 pricing"` | to retract stale knowledge | removed from content |
| `0 prefer "lead jobs with team + location"` | a soft preference | `.ever/instructions.md` |
| `0 always "cite a source on stats"` | a hard rule (and `0 never "…"`) | `.ever/instructions.md` |
| `0 tone "warm, plain-spoken"` | the voice to render in | `.ever/instructions.md` |
| `0 learn ./brand.pdf` · `0 learn <url>` | to ingest a doc or site as knowledge | content + skills |
| `0 connect postgres://…` | where live truth lives, so facts stay fresh (§35) | `.ever/` + a skill |
| `0 goal "make /careers convert better"` | an objective to pursue (loops, §38.2) | a goal the loop works |
| `0 init` | to scaffold `.ever/instructions.md` + the journal (the `CLAUDE.md` / `AGENTS.md` analogue) | `.ever/` (instructions + journal) |
| `0 memory <edit>` | to edit the durable guidance file directly (the named memory primitive) | `.ever/instructions.md` |
| `0 validate` | to check the data repo against its schemas and flag stale or contradictory facts | (read-only) |
| `0 why /careers` | nothing — it asks the model to explain its render (§15.2) | (read-only) |

*Table 30 — Teaching verbs, not CRUD. Each states an intent; the model works out the change to the data repo. Editing content IS teaching — there is no separate `0 content update` verb (§24.4).*

## Where each intent lands

Every teaching command produces one of two kinds of change in the data repo:

- **Content** — facts, corrections, and ingested documents land as data files (Markdown, YAML, or structured content) inside the site's content tree. The model decides the location and format; the result is a reviewable Git diff.
- **Durable guidance** — preferences, rules, tone, and goals land in `.ever/instructions.md` (the repo-versioned guidance file, analogous to `CLAUDE.md` / `AGENTS.md` in other agent CLIs). `0 memory` opens this file directly for manual edits.

## Teaching examples

### Recording a fact

```sh
0 fact "Our San Francisco office headcount is now 200"
```

The model interprets the intent, decides the fact belongs in `content/offices/san-francisco.md` (or a facts YAML store), and proposes a diff for review. No schema field is updated directly.

### Correcting a wrong belief

```sh
0 correct "we no longer ship to California — remove all mentions"
```

The model finds every content location where California shipping is asserted and proposes removals. You review and accept.

### Setting a hard rule

```sh
0 always "cite a source URL whenever you state a statistic"
```

Appends a `ALWAYS` directive to `.ever/instructions.md`. The Agent reads this file on every render; the rule is honoured from the next request onward.

### Blocking a behaviour

```sh
0 never "mention competitor pricing"
```

Appends a `NEVER` directive to `.ever/instructions.md`, which the Agent treats as a hard constraint during the constrain step (§38.1; see the constrain stage of the request pipeline).

### Ingesting a document

```sh
0 learn ./brand-guidelines-2026.pdf
0 learn https://example.com/api-docs
```

The model reads the source, distils durable facts into content, and creates a reusable Skill under `.ever/skills/` so subsequent renders can draw on it efficiently.

### Connecting a live source

```sh
0 connect postgres://reporting:…@db.example.com/prod
```

The model generates the wiring configuration and a data-sync Skill under `.ever/`. Facts pulled from this source stay fresh automatically (§35); the connection string is stored as a secret reference, never in plain text in `ever.yml` (Constitution P9).

### Setting a tone

```sh
0 tone "warm, direct, plain-spoken — avoid jargon"
```

Writes a `TONE` directive to `.ever/instructions.md`. The Agent applies the voice constraint during the projection step on every render.

### Asking the model to explain a render

```sh
0 why /careers
```

Read-only. The model traces the last render of `/careers` and returns a provenance report: which facts were grounded, which Skills applied, which instructions shaped the output (§15.2). Nothing is written.

## The teaching journal

Every teaching command — every `fact`, `correct`, `prefer`, `goal` — is appended in order to a **teaching journal** in the data repo at `.ever/journal/`.

The journal is *facts about how the site was taught* (§45), not code, so it is versioned and reviewable like everything else. Because an Ever Zero site is a function of its data *and* its teaching, that history is **replayable**.

:::note Why a journal, not just the final state
Storing only the end state (current content + instructions) loses *why* the site is the way it is. The journal keeps the ordered intents, so you can audit a decision, diff two teachings, fork-and-replay onto a better model the day it ships, or re-derive the whole site when the kit changes. The prompts that shaped the site are themselves durable, portable data — which is exactly why they belong in the repo and not in a vendor's training run.
:::

### 0 replay

```sh
0 replay
0 replay --since v1.2.0
```

Re-runs the teaching journal over the current model and kit, reconstructing the site's learned behaviour from first principles. `--since <tag>` replays only intents recorded after a Git tag, which is useful when forking onto a new model or after a major kit upgrade.

`.ever/instructions.md` + the teaching journal are durable, repo-versioned guidance — but **ordered and replayable**.

## Teaching in the agentic console

Inside the bare `0` console, all teaching verbs are available as slash commands:

```
/fact "SF headcount is 200 now"
/correct "we no longer ship to CA"
/prefer "lead jobs with team + location"
/always "cite a source on stats"
/never "mention competitor pricing"
/tone "warm, plain-spoken"
/learn ./brand.pdf
/connect postgres://…
/forget "the 2024 pricing"
/why /careers
```

The console adds `/goal <objective>`, which sets a standing goal the agent works toward continuously until an eval threshold or budget limit is reached.

:::tip Two registers, one model
`/goal` and `/loop` make the console *agentic over time*; `/fact` and `/prefer` make it a *teacher's surface*. Both are the same model and the same data repo — the slash commands are the fastest way to state intent.
:::

## Relationship to Git history (Constitution P10)

Every accepted teaching diff lands as a Git commit in the data repo. Self-improvement passes are equally subject to this rule: no teaching — manual or autonomous — bypasses Git. This means:

- Every change is auditable: `git log .ever/journal/` shows the teaching history.
- Every change is reversible: `0 rollback` or a plain `git revert` returns the site to any prior state.
- Teaching is portable: clone the repo, run `0 replay`, and any model sees exactly what yours knows.

## Learn more

- [Part IX · The 0 CLI](../design/09-the-0-cli.md) — full design deep-dive covering §38 (command surface), §38.1 (teaching commands), §38.2 (loops and automation), §39 (the agentic console), and §40 (extension points).
- [Teaching Your Site](../guides/teaching-your-site.md) — practical step-by-step guide: first fact, first correction, reviewing diffs, and setting up a daily refresh schedule.
