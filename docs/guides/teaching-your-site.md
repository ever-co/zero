---
title: Teaching Your Site
sidebar_position: 5
description: "In Ever Zero you curate facts, not code — the teaching commands turn content edits into reviewable Git diffs, and 0 replay makes that history portable across models."
---

# Teaching Your Site

In a conventional framework you edit a component or push to a CMS. In Zero there are no components to hand-edit and no CMS dashboard to open. Instead you **teach the model**: you state what is true, how the site should sound, and what it should always or never do. The model locates the right files in the data repo, proposes a concrete diff, and commits it. Rendering picks up the change automatically — no rebuild, no redeploy.

This guide explains the teaching model in full and walks through every teaching command.

---

## The teaching model: editing data _is_ teaching

The unit of a content edit in Zero is a **prompt about what to change**, not a CRUD verb. As §24.4 of the design states:

> *Content edits are teaching commands (§38.1) that resolve to data changes, not code changes — there is no separate `0 content update` verb.*

When you run `0 fact "the SF office headcount is now 240"`, the model interprets the prompt, decides which file in the data repo needs updating, proposes the diff, and writes it as a Git commit (or opens a PR for review). It never touches a component or any rendering logic — there is none to touch.

Three properties follow directly from this model:

- **You change the datum, not the markup.** To update a headline you change the headline — a fact in the data repo — not a `<h1>` in a component. The model owns rendering; you own the facts.
- **Provenance by default.** Every content edit is a commit. The prompt becomes the commit message; the human author is recorded. The audit trail a headless CMS charges extra for is free.
- **Safe for non-engineers.** A prompt plus a diff-to-approve is a lower-risk editing surface than a CMS form that publishes straight to production.

### Two kinds of change, kept apart

:::note
**Content changes** — the teaching commands (`0 fact` / `0 correct` / `0 learn`, validated with `0 validate`) — are frequent, data-only, and safe for anyone. They touch files in the data repo and nothing else.

**Capability changes** — how something is rendered, a new data source, a new skill or tool (§13) — are rarer and are engineering work on `.ever/`. Keeping these two operations distinct is precisely what lets non-engineers own content without being able to break the system.
:::

---

## Teaching commands

The `0` CLI exposes teaching as first-class verbs (§38.1). Each states an **intent**; the model works out the change.

| Command | Teaches the model… | Lands in |
|---|---|---|
| `0 fact "SF headcount is 200 now"` | a fact — it files it where it belongs | content / a facts store |
| `0 correct "we no longer ship to CA"` | to fix a wrong belief | the relevant content |
| `0 forget "the 2024 pricing"` | to retract stale knowledge | removed from content |
| `0 prefer "lead jobs with team + location"` | a soft preference | `.ever/instructions.md` |
| `0 always "cite a source on stats"` | a hard rule | `.ever/instructions.md` |
| `0 never "…"` | an absolute prohibition | `.ever/instructions.md` |
| `0 tone "warm, plain-spoken"` | the voice to render in | `.ever/instructions.md` |
| `0 learn ./brand.pdf` · `0 learn <url>` | to ingest a doc or site as knowledge | content + skills |
| `0 connect postgres://…` | where live truth lives, so facts stay fresh (§35) | `.ever/` + a skill |
| `0 goal "make /careers convert better"` | an objective to pursue (loops, §38.2) | a goal the loop works |
| `0 init` | to scaffold `.ever/instructions.md` + the journal | `.ever/` (instructions + journal) |
| `0 memory <edit>` | to edit the durable guidance file directly | `.ever/instructions.md` |
| `0 validate` | to check the data repo against its schemas and flag stale or contradictory facts | (read-only) |
| `0 why /careers` | nothing — asks the model to explain its render (§15.2) | (read-only) |

*Table 30 — Teaching verbs, not CRUD. Each states an intent; the model works out the change to the data repo.*

### Where each command lands

Facts and corrections become **content** — versioned files under the conventional data-repo folders (§13). Preferences, rules, and tone become **durable guidance** under `.ever/instructions.md` (§13, §45). `0 learn` can land in both: a PDF becomes structured records in a content collection, and the model's understanding of the document becomes a skill.

:::info
`0 fact` is not a hardcoded field write — it is a prompt the model interprets, deciding *where* the fact belongs and *what else* it implies, then proposing a reviewable diff (§24.4). Teaching compounds: the model gets better at *your* site the more you coach it.
:::

### Command examples from §24.4

```sh
# change a single fact — a teaching command (§38.1)
0 fact "the SF office headcount is now 240"

# bring in a folder of new material
0 learn ./new-jobs/      # e.g. "add the Q2 job openings"

# fix something everywhere it appears
0 correct "the 'Starter' plan is now called 'Basic' — update every reference"

# check the data repo is consistent with its schemas
0 validate
```

---

## Every teach lands as a reviewable Git diff

When a teaching command runs, the model:

1. Locates (or creates) the relevant file(s) in the data repo.
2. Proposes a concrete diff to the data.
3. Writes it as a Git commit, or opens a PR for review.

Because the change is data under Git, it is **reviewable, reversible, and attributable for free**. Renders pick it up with no rebuild: Tier-0 entries are re-baked; cached tiers invalidate by data dependency (§7, §8).

You never merge a change to rendering logic — there is none. The only artifact you review is the data.

---

## The teaching journal and `0 replay`

Teaching is recorded as a **replayable history** (§38.1). Every teaching command — every `fact`, `correct`, `prefer`, `goal` — is appended in order to a **teaching journal** at `.ever/journal/`. The journal is facts about how the site was taught, versioned and reviewable like everything else in the data repo.

Because a Zero site is a function of its data *and* its teaching, that history is **replayable**:

```sh
# re-run the full teaching sequence over the current model + kit
0 replay

# replay only from a tagged checkpoint
0 replay --since v1.2
```

`0 replay` re-runs the ordered sequence of intents over a new model, a new kit, or a forked repo and reconstructs the site's learned behaviour from first principles. The education is portable across models — it is not trapped in one model's weights or in a vendor's training run.

:::tip
**Why a journal, not just the final state?**

Storing only the end state (current content + instructions) loses *why* the site is the way it is. The journal keeps the ordered intents, so you can:

- Audit a past decision.
- Diff two teaching histories.
- Fork a repo and replay onto a better model the day it ships.
- Re-derive the whole site when the kit changes.

The prompts that shaped the site are themselves durable, portable data — which is exactly why they belong in the repo and not in a vendor's training run.
:::

`.ever/instructions.md` plus the teaching journal are Zero's `CLAUDE.md` / `AGENTS.md` analogue — durable, repo-versioned guidance — but **ordered and replayable**, where agent CLIs keep only the latest state.

---

## Teaching in the agentic console

The one-shot verbs above have slash-command equivalents inside the interactive `0` console (§39.1):

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site
  > add a careers page with three open roles
  ✓ wrote data/careers/*.md · regenerated /careers
  ──────────────────────────────
  ▲ preview  http://localhost:3000   ·   deploy → acme.sites.example
```

Inside the console, every `/fact`, `/correct`, `/prefer`, `/always`, `/never`, `/tone`, `/learn`, `/connect` behaves identically to its `0 <verb>` counterpart — each turn proposes a reviewable diff and, on acceptance, regenerates only the affected routes (§8, §8.1).

**Teaching is durable.** What you tell it becomes part of the repo — content as data, and lasting guidance as instructions and skills under `.ever/` (§13) — so the knowledge compounds instead of evaporating when the session ends.

For the full console reference including `/goal`, `/loop`, `/workflow`, and the permission model, see [../cli/teaching-commands.md](../cli/teaching-commands.md).

---

## Learn more

- [Part V · Product & Platform](../design/05-product-and-platform.md) — §24.4 Content operations: editing data is teaching, not a CRUD verb; §24.5 The `0` CLI as agentic TUI.
- [Part IX · The 0 CLI](../design/09-the-0-cli.md) — §38.1 Teaching commands in full; §38.2 Loops, workflows, and `0 replay`.
