---
title: Part IX · The 0 CLI
sidebar_position: 18
description: "The 0 CLI is the front door to Zero, and it wears two faces: a conventional framework CLI (the verbs every developer expects — dev, build, deploy, plus the"
format: md
---

# Part IX · The 0 CLI

## 38. Two CLIs in one binary

The `0` CLI is the front door to Ever Zero, and it wears two faces: a conventional framework CLI (the verbs every developer expects — `dev`, `build`, `deploy`, plus the full ops surface: `env`, `link`, `pull`, `promote`, `rollback`, `logs`, `inspect`, `domains`) and an AI-first agentic console. Run `0` with no arguments and you chat with your site, the way `claude` opens Claude Code.

The conventional surface follows familiar CLIs — `create-next-app` / `create-vite` / `npm create astro` for scaffolding, then per-project verbs — and is built on **oclif**, the one mainstream Node CLI framework with a real third-party plugin system (dynamic command loading, topic routing, runtime `plugins:install`). That is what lets extensions register new `0` commands without a core change (§40).

| Command | Does | Analogue |
| --- | --- | --- |
| npx create-ever-zero | scaffold a site + data repo (a prompt, or a folder of docs) | create-next-app |
| 0 | open the agentic console (the headline experience) | claude · codex |
| 0 dev | run the renderer locally with live reload + preview URL | next dev |
| 0 build | snapshot the data repo into deployable artifacts | next build |
| 0 deploy [--prod] | deploy via the configured target adapter (§37); --prebuilt deploys an existing 0 build render without re-rendering, --target=<env> selects a custom environment | vercel · wrangler |
| 0 env <ls\|add\|update\|rm\|pull\|run> | manage env vars across production / preview / development + per-branch | vercel env |
| 0 link / 0 pull | bind the data repo; pull project settings + env into config | vercel link / vercel pull |
| 0 promote <id> | instant alias re-point to an existing render (no rebuild) | vercel promote |
| 0 rollback [id] | instant revert of production to a prior render | vercel rollback |
| 0 logs | request + Agent-render traces; --follow to stream | vercel logs |
| 0 inspect <id> | deployment / render info; --logs for build logs | vercel inspect |
| 0 domains / 0 alias | attach custom + preview URLs | vercel domains / vercel alias |
| 0 content &lt;import/validate&gt; · 0 validate | ingest external data · check the repo against its schemas (content edits are taught, §38.1) | — |
| 0 add <extension> | install + configure an extension | astro add |
| 0 plugins <install\|list\|remove> | manage third-party command plugins | sf / heroku plugins |
| 0 check · 0 login · 0 config | diagnostics · auth · configuration | astro check |

*Table 20 — The conventional command surface. Scaffolding ships as a separate create-ever-zero package; everything else is a verb under 0.*

The three-environment model and the full Vercel mapping for these deploy/ops verbs is detailed in §62.


### 38.1 Teaching commands: how you coach the model

Here is where the `0` CLI departs from every framework CLI before it. The verbs of §38 manage a *project*; these verbs **teach a model**. You do not edit fields in a database — you tell the model what is true, how to behave, and what to aim for, the way you would onboard a teammate, and *the model* decides what changes in the data repo (§13). The unit is **intent**, never a CRUD operation.

| Command | Teaches the model… | Lands in |
| --- | --- | --- |
| 0 fact "SF headcount is 200 now" | a fact — it files it where it belongs | content / a facts store |
| 0 correct "we no longer ship to CA" | to fix a wrong belief | the relevant content |
| 0 forget "the 2024 pricing" | to retract stale knowledge | removed from content |
| 0 prefer "lead jobs with team + location" | a soft preference | .ever/instructions.md |
| 0 always "cite a source on stats" | a hard rule (and 0 never "…") | .ever/instructions.md |
| 0 tone "warm, plain-spoken" | the voice to render in | .ever/instructions.md |
| 0 learn ./brand.pdf · 0 learn <url> | to ingest a doc or site as knowledge | content + skills |
| 0 connect postgres://… | where live truth lives, so facts stay fresh (§35) | .ever/ + a skill |
| 0 goal "make /careers convert better" | an objective to pursue (loops, §38.2) | a goal the loop works |
| 0 init | to scaffold .ever/instructions.md + the journal (the CLAUDE.md / AGENTS.md analogue) | .ever/ (instructions + journal) |
| 0 memory <edit> | to edit the durable guidance file directly (the named memory primitive) | .ever/instructions.md |
| 0 validate | to check the data repo against its schemas and flag stale or contradictory facts | (read-only) |
| 0 why /careers | nothing — it asks the model to explain its render (§15.2) | (read-only) |

*Table 30 — Teaching verbs, not CRUD. Each states an intent; the model works out the change to the data repo. Editing content IS teaching — there is no separate `0 content update` verb (§24.4).*

> **[KEY] You coach; the model edits**
> 
> `0 fact` is not a hardcoded field write — it is a prompt the model interprets, deciding *where* the fact belongs and *what else* it implies, then proposing a reviewable diff (§24.4). Facts and corrections become **content**; preferences, rules, and tone become **durable guidance** under `.ever/` (§13, §45). Teaching compounds: the model gets better at *your* site the more you coach it.

**Teaching is recorded as a replayable history.** Every teaching command — every `fact`, `correct`, `prefer`, `goal` — is appended, in order, to a **teaching journal** in the data repo (`.ever/journal/`). The journal is *facts about how the site was taught* (§45), not code, so it is versioned and reviewable like everything else. Because a Zero site is a function of its data *and* its teaching, that history is **replayable**: `0 replay` (§38.2) re-runs the sequence of intents over a new model, a new kit, or a forked repo and reconstructs the site's learned behaviour from first principles — the education is portable across models, not trapped in one. `.ever/instructions.md` + the teaching journal are Zero's `CLAUDE.md` / `AGENTS.md`: durable, repo-versioned guidance — but **ordered and replayable**.

> **Why a journal, not just the final state**
> 
> Storing only the end state (current content + instructions) loses *why* the site is the way it is. The journal keeps the ordered intents, so you can audit a decision, diff two teachings, fork-and-replay onto a better model the day it ships, or re-derive the whole site when the kit changes. The prompts that shaped the site are themselves durable, portable data — which is exactly why they belong in the repo and not in a vendor's training run.


### 38.2 Loops, workflows & schedules

Teaching is one-shot; sometimes you want the model to keep working, or to repeat a routine. These commands automate the agent — and they are the self-improvement loop (§14) and traffic-aware prebake (§8.1) exposed as something you can invoke.

| Command | Does |
| --- | --- |
| 0 loop "raise /careers eval to 0.9" | work autonomously toward a goal until a stop bar (eval / budget) is hit (§14) |
| 0 workflow weekly-refresh | run a defined multi-step routine from .ever/workflows/ (learn data → regenerate → eval → deploy) |
| 0 schedule "0 learn <feed>" daily | run a teaching/refresh command on a cadence — re-learn a source, re-prebake from traffic (§8.1) |
| 0 replay [--since <tag>] | re-run the teaching journal (§38.1) over the current model + kit - reconstruct or port the site's learned behaviour to a new model |
| 0 watch | the dev loop: regenerate as the repo or a connected source changes |
| 0 agents <list/create> | manage specialist sub-agents under .ever/agents/ (own context window + tool set) that loops/workflows dispatch |
| 0 review · 0 eval | run the self-improvement review pass (§14) / the golden evals (§9.1) |

*Table 31 — Automation. A workflow is *deterministic* steps you define; a loop is *autonomous* work toward a goal, bounded by an eval bar and a budget so it cannot run away (§25).*

A `0 loop` or `0 workflow` need not run in the foreground: it can **dispatch specialist sub-agents** — each with its own context window and a scoped tool set, defined under `.ever/agents/` — so a long render, an eval sweep, or a background refresh proceeds without blocking the console.


### 39. The agentic console

Running bare `0` opens a terminal UI built with **Ink** (React for the terminal) over the **AI SDK** agent loop. It is the authoring surface of §24.5, and it runs a streaming tool loop:

- **A streaming-first loop.** Your prompt assembles context, calls the model, streams the reply, and dispatches tool calls mid-stream; results feed back until the turn is done (the AI SDK `ToolLoopAgent`). The transcript is append-only; a live panel shows the current step.
- **A permission model**: `plan` (propose data diffs + a preview render, apply nothing — the §70.2 'read the page, not the patch' acceptance taken to its limit), `read-only`, `accept-edits` (auto-apply data edits + rebuild), `prompt` (confirm each write), `bypass`. Read-only tools run in parallel; edits and builds run sequentially; allow-rules persist per repo.
- **Slash commands** — session (`/clear`, `/resume`, `/compact`, `/context`), authoring (`/preview`, `/deploy`, `/content`, `/diff`, `/undo`), model (`/model`, `/effort`), governance (`/mode`, `/permissions`, `/agents`, `/hooks`), plus MCP-server prompts surfaced as `/mcp__<server>__<prompt>` — and any a plugin contributes — and a **status footer** showing the model, mode, token/cost, branch, and the **live preview URL** (and the deployed URL once it is live).
- **Durable sessions.** Context persists with resume, compaction, and **checkpoint/rewind** (roll the data repo + conversation back to a prior point), so teaching the site is a continuing conversation, not a one-shot.

> **[KEY] The IDE is a conversation**
> 
> Every tool the console runs edits *data in the repo* (§24.4) and re-renders — never a hand-written component. What you teach becomes content (data) and lasting guidance (skills / instructions under `.ever/`, §13), so the knowledge compounds. The terminal is just another rendering target for the same model that serves the site.


### 39.1 Slash commands in the console

Inside the agentic console, the same teaching verbs are slash commands — plus a few that only make sense in a live session. The set is intentionally close to Claude Code's, because that idiom is now familiar:

- **Teach** — `/fact`, `/correct`, `/forget`, `/prefer`, `/always`, `/never`, `/tone`, `/learn`, `/connect`: the §38.1 verbs, in-session.
- **Direct** — `/goal <objective>` sets a goal the agent works toward and keeps working until it is met; `/loop` and `/workflow` start the automation of §38.2.
- **Inspect** — `/why [url]` explains the last render's provenance (§15.2); `/sources` lists connected data; `/diff` shows pending repo changes; `/undo` reverts the last one; `/review` and `/eval` run the review pass / golden evals (§14, §9.1); `/usage` (the `/cost` parity) reports token + budget spend.
- **Operate** — `/preview`, `/deploy`, `/mode` (permission mode), `/plan` (enter propose-only mode), `/agents` (manage specialist agents), `/compact` + `/context` (context-window management), `/resume` (durable sessions), `/model` + `/effort`, `/clear`.
- **Your own** — custom slash commands in `.ever/commands/` (front-matter `description` + `argument-hint`, `$ARGUMENTS` placeholders) — but the durable, shareable unit is a **Skill (`SKILL.md`)**, the same artifact §64 ships to Claude Code and Codex; both vendors now steer reusable commands to Skills (or contributed by a plugin, §40).

> **[KEY] Two registers, one model**
> 
> `/goal` and `/loop` make the console *agentic over time*; `/fact` and `/prefer` make it a *teacher's surface*. Both are the same model and the same data repo — the slash commands are just the fastest way to say what you mean to it.


### 40. A CLI that extensions extend

Because the CLI is the front door, extensions plug into it on three surfaces, all governed by the same permission model:

- **New commands** — an oclif plugin adds `0 <topic>:<cmd>` (an analytics extension adds `0 analytics report`). Loaded dynamically; no core change.
- **New console tools** — an extension exports AI-SDK `tool()` definitions (or an **MCP server**, so tools can be written in any language) that join the agent's tool set, gated by the permission system. These same tools also join the **render Agent's** tool loop (not only the console agent), selected per step via `prepareStep` under the permission gate (§16b, §58). This is how `0 add graphql` lets the console *wire a GraphQL API to your data* by conversation.
- **New slash commands** — short workflows or canned prompts a plugin registers into the console.

Discovery uses the same `@ever-zero/plugin-NAME` manifest as the kernel (§31): the model can list available capabilities, install one with `0 add`, and configure it — closing the loop between the modular architecture and the human (or agent) driving it.

