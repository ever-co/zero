---
title: Part XVI · Platform & Ecosystem
sidebar_position: 25
description: "Several environments of the same site at once: production, preview and development, with instant promote and rollback"
format: md
---

# Part XVI · Platform & Ecosystem

## 62. Environments, previews & the ops CLI

Ever Zero runs several environments of the same site at once, because self-improvement (§14) *needs* it: every improvement is a PR you can **preview** before it goes live.

- **Three environments** — **production** (the live alias), **preview** (every data-repo branch / self-improvement PR gets its own immutable deployment at a unique URL), and **development** (`0 dev`). Env vars — *and the Agent/model itself* — scope per environment (a cheap local model in preview, hosted in prod).
- **Previews are how self-improvement is reviewed.** A proposed improvement (§14) renders into its own preview environment; you open it as a **link — never an iframe** (§9.4), diff it (humans read HTML, agents diff the Markdown/JSON), and only then `0 promote` it.
- **Promote and rollback are instant** — they re-point an alias at an existing immutable rendered artifact (`ever.output/`, the Build-Output-API analog), so there is no rebuild; a bad release is a one-command revert.

| Command | Purpose |
| --- | --- |
| 0 deploy [--prod] | preview by default; --prod to production; --prebuilt redeploys an existing render, --target selects a custom environment |
| 0 dev | local Vite + Nitro; Agent renders on demand |
| 0 build | emit immutable ever.output/ (never committed to the repo) |
| 0 env … | three-target scoping + per-branch overrides |
| 0 link / 0 pull | bind the data repo + cache config |
| 0 promote <id> / 0 promote status | instant alias re-point, no re-render; status reports the pending operation |
| 0 rollback / 0 rollback status | instant revert, no re-render; status reports the pending operation |
| 0 domains / 0 alias | custom-domain management + preview / custom URLs |
| 0 logs / 0 inspect | request + Agent-render traces (model / version / seed / cache-hit per §15.2); 0 logs --follow streams runtime, 0 inspect --logs shows render logs |
| ever.yml | declarative config - YAML, not code (§45) |

*Table 33 — The deployment verbs over the three-environment model. The immutable artifact is rendered output, never source — the data repo stays code-free (§45).*

**Local preview vs. watched remote.** `0 dev` is local preview only; the deployed target re-renders by **watching the data repo** (a `push` webhook → on-demand revalidation, or a Deploy Hook for structural changes — §15.4), not by re-running `0 dev` remotely. `0 watch` / `0 link --watch-data-repo` provisions that GitHub webhook + revalidation route on the chosen target.

> **[KEY] Why environments matter**
> 
> Environments + per-PR previews are not a nicety here — they are the safety mechanism that lets an autonomous self-improvement loop (§14) propose changes a human or agent reviews before promotion.

**Out of scope (hosted-platform surface).** The open-source `0` CLI deliberately does *not* include platform or billing verbs: domain commerce (`buy`, `domains buy/price/check`), `blob`, `certs`, `dns`, `firewall`, `cache purge`, `metrics` / `traces` / `usage`, `rolling-release`, `microfrontends`, `webhooks`, and `teams` / `project`. These belong to the managed `ever.co` host (§37) and are adopted as that platform matures, not on day 0.

### 63. One-line integrations: plugins that wrap Skills

Adding auth, analytics, or error-tracking should be one line. In `ever.yml` you write `auth: betterauth` or `analytics: [posthog, sentry]`; the **Agent** wires it at build time and keeps it current. Each integration is a vendor-maintained **plugin** (§31) that may **wrap an Agent Skill** — a `SKILL.md` recipe the render Agent loads by progressive disclosure (§16b) and runs inside the tool loop.

```
# ever.yml - a line of intent, not code
auth: betterauth            # or clerk | authjs
  twoFactor: true
analytics: [posthog, sentry]
```
*Listing 24 — declare the capability; the Agent builds it.*

- **Plugin (+ optional bundled SKILL.md).** A `SKILL.md` (Anthropic's open Agent-Skills format: name + description + a progressive-disclosure body) is the *recipe*; the plugin is the typed contract + execution harness. Vendors already ship these — **Sentry** publishes an official agent skill, **PostHog** an AI setup wizard — so Zero inherits their maintenance instead of re-implementing it.
- **Facts to the repo, code to the cache.** The Agent runs the skill and splits the result per §45: **the provider choice, feature flags, and env-var *names* are committed as facts; the generated wiring code is cached outside the repo, never committed.** The skills themselves live as facts too — `SKILL.md` recipes under `.ever/skills/` (§13.1, §16b).
- **Default `auth: betterauth`** (code-first, self-hosted, no lock-in); **Clerk** and **Auth.js** are swap-ins behind the same `auth:` surface. Analytics and observability follow the identical pattern, each its own plugin so PostHog, Sentry, and others own their integration.
- **It keeps itself updated.** Pin the skill/plugin version; on rebuild the Agent re-runs it against the current output mode (§61) and re-bakes the cached code — because nothing is committed, an upgraded skill simply re-generates.

> **[KEY] Skills are the unit of know-how**
> 
> A Skill is *how to do something*; a plugin is *the typed contract that runs it*; the cache holds *the baked result*; the data repo holds *only the facts* (§45). That is the same split everywhere in Zero — and it is what lets a one-line `analytics: posthog` produce a correct, maintained integration with **no code in your repo** and great DX.

### 64. Zero inside Claude Code & Codex

Claude Code and Codex are where a growing share of building now happens, so Zero ships to run *inside* them — scaffold, teach, preview, and deploy a Zero site without leaving your agent. The design is one **MCP server** core with two thin wrappers.

- **`@ever-zero/proto-mcp` — the canonical artifact.** An MCP server (official TypeScript SDK, §36) exposing Zero as tools — `ever.init`, `ever.set_content`, `ever.set_guidance`, `ever.render_preview` (returns a URL, never an embedded frame), `ever.build`, `ever.deploy`, `ever.status` — plus resources for repo facts and prompts for common flows. The host's agent drives Zero; Zero's own Agent still renders server-side.
- **Claude Code: a plugin.** Bundle the MCP server (`.mcp.json`) + `SKILL.md` skills ("build a Zero site", "add a page") in a Claude Code plugin, distributed via a marketplace — one-step install.
- **Codex: an MCP entry + the same skills.** `codex mcp add ever …` plus the *same* SKILL.md folders (Codex reads the open skills standard) and an `AGENTS.md` snippet stating the data-repo-only invariant, so the host never tries to commit generated code. Zero's MCP prompts (the `ever.*` flows) appear as `/mcp__ever__<prompt>` slash commands inside both hosts, so a host user invokes Zero flows without leaving the agent.

One source of truth — the MCP server + the skills — generates both wrappers, and the tools return Markdown/JSON so host agents consume results natively (§3). "Use Zero inside Claude Code" becomes: install the plugin, then *talk to your site*.

