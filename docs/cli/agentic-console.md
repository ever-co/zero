---
title: The Agentic Console
sidebar_position: 3
description: "Bare `0` opens an Ink-based conversational console — the primary authoring surface for teaching the site, watching live previews, and launching autonomous loops."
---

# The Agentic Console

Running bare `0` — no verb, no arguments — opens the **agentic console**: an Ink terminal UI (React for the terminal) over the AI SDK `ToolLoopAgent`. It is the headline experience of the `0` binary, and the day-to-day authoring surface (§24.5, §39).

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site       preview ▸ http://localhost:3000
```

The console and the conventional verb surface (`0 build`, `0 deploy`, …) share the same binary, the same `ever.yml`, the same data repo, and the same Agent — only the register changes. See [Two modes](#two-modes-and-when-each-is-used) for the rule on which to reach for.

## How the console loop works

The console runs a streaming tool loop (§39):

- **Streaming-first.** Your prompt assembles context, calls the model, streams the reply, and dispatches tool calls mid-stream; results feed back until the turn is done (`ToolLoopAgent`). The transcript is append-only; a live panel shows the current step.
- **Tools edit data, never code.** Every tool the console runs edits Markdown, YAML, or JSON in the data repo, or updates guidance under `.ever/` — never a hand-written component. What you teach becomes content and lasting guidance; the generated artifacts are cached outside the repo and are never the artifact a human reviews.
- **Live preview.** The status footer carries a live preview URL (e.g. `localhost:3000`). When a data diff lands, the preview hot-updates. The primary acceptance signal is "does the site look right," not "is the patch correct." The diff still exists as a reviewable Git diff (`/diff`) and is revertible (`/undo`).
- **Durable sessions.** Context persists across resume, automatic compaction, and **checkpoint/rewind** — roll the data repo and conversation back to a prior point. Teaching the site is a continuing conversation, not a one-shot prompt.

:::info The IDE is a conversation
Every tool the console runs edits *data in the repo* (§24.4) and re-renders — never a hand-written component. What you teach becomes content (data) and lasting guidance (skills / instructions under `.ever/`, §13), so the knowledge compounds. The terminal is just another rendering target for the same model that serves the site.
:::

## Permission model

The console uses five permission modes (§39):

| Mode | Behaviour |
| --- | --- |
| `plan` | Propose data diffs + preview render; apply nothing — "read the page, not the patch" taken to its limit |
| `read-only` | Inspect and query; no writes |
| `accept-edits` | Auto-apply data edits + rebuild; you watch the preview update |
| `prompt` | Confirm each write before it lands |
| `bypass` | Auto-approve all (for CI/scripted flows) |

Read-only tools run in parallel; edits and rebuilds run sequentially. Allow-rules persist per repo.

Switch modes from within the console:

```
> /mode accept-edits
  mode → accept-edits   (data edits auto-apply + re-render; you watch the preview)

  acme · anthropic▸openai · accept-edits · main · $0.01 · preview ▸ localhost:3000
```

## Slash commands

Inside the console, teaching verbs double as slash commands — plus a handful that only make sense in a live session. See §39.1 for the full set.

### Teach

| Command | Does |
| --- | --- |
| `/fact "<statement>"` | State a fact — model decides where it belongs in the data repo |
| `/correct "<statement>"` | Fix a wrong belief in the content |
| `/forget "<topic>"` | Retract stale knowledge from the content |
| `/prefer "<preference>"` | Set a soft preference in `.ever/instructions.md` |
| `/always "<rule>"` | Set a hard rule (or `/never "…"`) in `.ever/instructions.md` |
| `/tone "<voice>"` | Set the rendering voice in `.ever/instructions.md` |
| `/learn <file-or-url>` | Ingest a document or site as durable knowledge |
| `/connect <dsn>` | Bind a live data source so facts stay fresh (§35) |

### Direct

| Command | Does |
| --- | --- |
| `/goal "<objective>"` | Set a goal the agent works toward and keeps working until met |
| `/loop` | Start an autonomous loop toward the current goal (§38.2, §14) |
| `/workflow <name>` | Start a deterministic multi-step routine from `.ever/workflows/` |

### Inspect

| Command | Does |
| --- | --- |
| `/why [url]` | Explain the last render's provenance — which facts, skills, and data sources produced the page (§15.2) |
| `/sources` | List connected data sources |
| `/diff` | Show pending data repo changes |
| `/undo` | Revert the last data diff |
| `/review` | Run the self-improvement review pass (§14) |
| `/eval` | Run the golden evals (§9.1) |
| `/usage` | Report token and budget spend |

### Operate

| Command | Does |
| --- | --- |
| `/preview` | Open or refresh the live preview |
| `/deploy` | Deploy the current data repo state |
| `/plan` | Enter propose-only mode (data diff + preview; apply nothing) |
| `/rewind [id]` | Roll the data repo + conversation back to a captured checkpoint (no id = the most recent) |
| `/mode <mode>` | Switch permission mode |
| `/agents` | Manage specialist sub-agents under `.ever/agents/` |
| `/compact` / `/context` | Context-window management |
| `/resume` | Resume a durable session |
| `/model` / `/effort` | Switch model or effort level mid-session |
| `/clear` | Clear the transcript |

### MCP and custom commands

MCP-server prompts are surfaced automatically as `/mcp__<server>__<prompt>`. Custom slash commands live in `.ever/commands/` (front-matter `description` + `argument-hint`, `$ARGUMENTS` placeholders). The durable, shareable unit for reusable commands is a **Skill (`SKILL.md`)**, the same artifact §64 ships to Claude Code and Codex. Plugins may also contribute new slash commands (§40).

:::tip Two registers, one model
`/goal` and `/loop` make the console *agentic over time*; `/fact` and `/prefer` make it a *teacher's surface*. Both work against the same model and the same data repo — slash commands are the fastest way to express intent to it.
:::

## Status footer

The footer is always visible and carries:

```
acme · anthropic▸openai · accept-edits · main · $0.01 · preview ▸ localhost:3000
```

| Field | Meaning |
| --- | --- |
| Site name | The linked project |
| Model | Active AI provider + model |
| Mode | Current permission mode |
| Branch | Git branch of the data repo |
| Cost | Cumulative token spend for the session |
| Preview URL | Live preview (hot-updates on every data diff) |
| Deployed URL | Production URL, shown once the site is live |

The footer carries live URLs because the review surface is the rendered page, not a diff hunk.

## Capabilities at a glance

The console *teaches a model and edits a data repo of facts*; it does not edit code in a working tree (§70.2).

| Capability | How the `0` console does it |
| --- | --- |
| Core loop | Streaming tool-loop (AI SDK `ToolLoopAgent`): assemble context → call model → dispatch tools mid-stream → feed results back; append-only transcript, live step panel (§39) |
| What tools touch | Data in the repo (Markdown/YAML/JSON) + guidance under `.ever/`; never hand-written components |
| Permission modes | plan · read-only · accept-edits · prompt · bypass; reads run in parallel, edits + rebuilds run sequentially; rules persist per repo (§39). An "edit" is a data diff + targeted re-render (§24.4) |
| Slash commands | Teaching verbs as slashes; `/why`, `/sources`, `/diff`, `/undo`, `/preview`, `/deploy`, `/plan`, `/agents`; MCP prompts as `/mcp__…`; custom in `.ever/commands/` and Skills (§39.1) |
| Plan mode | `/plan` = propose data diff + preview render, apply nothing |
| Sub-agents | Specialist agents under `.ever/agents/` drive loops/evals/renders as background workers (§14) |
| Hooks / lifecycle | Console hooks over the §31 kernel bus + the policy-before-execution gate (§58) |
| Config & profiles | `ever.yml` + `.ever/` project / `~/.ever/` user scope; named profiles via `--profile` |
| Memory | `.ever/instructions.md` + the teaching journal — ordered, replayable, repo-versioned (§38.1) |
| Durable sessions | Resume + compaction (§39); the teaching journal persists intent as repo data, so the session's effect outlives the session (§38.1) |
| MCP | The console consumes MCP tools (§40), and `0 add mcp` makes the site itself an MCP server (§70.4, §64) |
| Status footer | Model, cost, mode, branch, the live preview URL and (once deployed) the production URL (§24.5, §39) |
| Output projection | Tools return Markdown/JSON so a *host* agent can drive Ever Zero too; the human watches the browser preview hot-update |
| Substrate | Ink (§24.5) — the chrome stays thin so the model + data repo are the real product |

:::note The rendered page is the review surface
In the `0` console the review surface is the *rendered page*, not a diff of code — the preview hot-updates as the data diff lands. The diff still exists (it is a Git diff to data, reviewable via `/diff` and revertible via `/undo`), but the primary acceptance signal is "does the site look right," not "is the patch correct." That is why the footer carries a live URL and why `accept-edits` means *apply the data diff and re-render*, not *apply a patch*.
:::

## Two modes, and when each is used

The two registers of the `0` binary are not redundant — they serve different operators (§70.3).

**One-shot verbs — deterministic, composable, for CI and scripts.**
`0 build`, `0 deploy --prod`, `0 promote`, `0 rollback`, `0 env`, `0 eval`, `0 replay`. Each does exactly one thing, exits with a status code, prints machine-readable output, and never opens a prompt. This is what a GitHub Action, a cron, a `Makefile`, or another agent calls. Even *teaching* is scriptable: `0 fact "…"` and `0 learn <url>` run headless, append to the journal, and exit — so a nightly job can keep the site fresh without a human in the loop.

**The conversational console — exploratory, ambiguous, for authoring.**
Bare `0`. Reach for it when the change is *under-specified* — "make the hero bolder," "the SF office is 200 people now, fix anything that's stale" — and you want the model to interpret, locate the right files, propose a diff, and let you watch the preview resolve.

> **Rule of thumb:** if you can name the exact change, use a verb; if you can only name the intent, open the console.

They share state, so you move between them freely — author a section in the console, then `0 deploy --prod` from the same shell, or have CI run `0 eval` against what you taught yesterday.

:::tip The same teaching, headless
Because teaching verbs are scriptable, the console is never *required*. A team that prefers code-review-driven authoring can keep all teaching in `0 fact "…"` calls inside pull requests, run `0 eval` as a gate (§9.1), and `0 deploy` on merge — never opening the TUI. The console is the fast path for humans, not a privileged one; anything it does, a verb can do for a pipeline.
:::

## Full session example

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site       preview ▸ http://localhost:3000

> add a benefits section to /careers, lead with health + remote
  ⟳ read content/careers.md … editing
  + content/careers/benefits.md   (4 items)
  ✓ rendered /careers              preview updated   (/diff to review · /undo)

> /mode accept-edits
  mode → accept-edits   (data edits auto-apply + re-render; you watch the preview)

  acme · anthropic▸openai · accept-edits · main · $0.01 · preview ▸ localhost:3000
```

## Learn more

- [Part IX · The 0 CLI](../design/09-the-0-cli.md) — §39 The agentic console, §39.1 Slash commands, §38.1 Teaching verbs and the teaching journal, §38.2 Loops and schedules
- [Part XIX · The CLI in Depth](../design/19-cli-in-depth.md) — §70.2 The agentic console in depth, §70.3 Two modes, §70.1 Complete command surface reference
