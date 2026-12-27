---
title: Part XVIII · Workspace & Dashboard
sidebar_position: 27
description: "The optional 0 ui dashboard over an ever-workspace Git repo, and the hosted version of the same dashboard."
format: md
---

# Part XVIII · Workspace & Dashboard

## 67. The workspace, and the 0 ui dashboard

Ever Zero ships its own control surface — a dashboard for teams and projects. It is an **optional, runtime-installable plugin** (`packages/plugins/ui`; add it with `0 add ui` — some users will, many never will), and its state lives in **Git, not a database**. Once installed, `0 ui` opens the dashboard over an `ever-workspace` repo you own.

- **`0 ui [path]`** runs from inside (or pointed at) a local clone of a **ever-workspace** repo — `0 ui`, `0 ui .`, and `0 ui ./workspace` all work. It serves a browser dashboard from the local process (streamed to the browser, not run in it) where you create and manage **projects**, each a Zero-powered site bound to its own Git repo.
- **The workspace repo is a registry, not a vault (§45).** It holds team settings + a registry of projects — each project's name, a pointer to its data repo, the setup inferred at import, and its render / deploy config — never the projects' content. Each project is its own data repo (project ↔ repo). The dashboard's own state is therefore facts in Git, like everything else.
- **Opening a project streams the Zero console.** The Ink agent loop of §39 runs as a process; its terminal output is streamed to the browser and rendered by **wterm** (a WASM/DOM web terminal — a generic WebSocket byte-stream client that shows the Ink TUI with real selection / copy / find). The process runs wherever the dashboard runs — locally, or a remote / background job when hosted (§68); the browser is only the screen, and Zero supplies the small relay between the process's PTY and the socket.
- **Local is single-team and serverless.** Run locally, `0 ui` manages one team; the data is your ever-workspace clone, so a teammate who clones and pulls sees the same dashboard. There is no service to sign up for.

```
ever-workspace/                  a Git repo you own (no database)
  ever.yml                       workspace settings (team, defaults)
  team.yml                       members + roles (one team, locally)
  projects/
    acme-careers.yml             name - repo pointer - setup - deploy target
    docs-site.yml                ...one file per project (a registry)
  .ever/                         the dashboard's own guidance + state
# each project's CONTENT lives in its OWN data repo (project <-> repo), not here.
```
*The ever-workspace repo — a registry of teams and projects, in Git. The dashboard is rendered from this data; projects link out to their own data repos.*

> **The dashboard is a Zero app**
> 
> The target for `0 ui` is to be rendered by Zero itself, over the same tiers and cache (§7), from the ever-workspace data plus kit / asset *files* in the `@ever-zero/plugin-ui` package.


### 68. The hosted platform: one-app.ever.co

one-app.ever.co is a hosted version of the same dashboard, plus what a multi-tenant product needs: accounts, multiple teams, billing, and server-side execution, so a user does not have to install anything to start.

- **Start a repo.** Connect GitHub, answer a few questions — project name (which becomes the repo name), visibility, and a seed (a prompt or a template) — and the project's repo is created in your own GitHub account and registered in your ever-workspace repo.
- **Import a repo.** Pick an existing repo and a project is created for it, with the setup seeded from the repo's README and metadata (the source signals of §24.1).
- **The web terminal.** A project view streams the **server-side Zero console** into the browser with **wterm** (§67): the same agent console you get locally. The relay from the job's PTY to the browser socket lives on the job or a durable WebSocket service, **not** a plain serverless route (which cannot hold a long-lived socket).
- **Or do it locally.** `npx create-ever-zero@latest`, then `0 login` and `0 ...` drive the same project from your machine, reading the same ever-workspace repo. Hosted and local are two front-ends to one data model.
- **One identity adapter.** `@ever-zero/plugin-ui` never imports an auth vendor — it depends on a small `EverAuthAdapter` (who is the user + get a GitHub token). Locally that adapter is **Better Auth** (§63 — a mounted GitHub-OAuth handler + token store behind `0 login`). A hosted deployment injects its own adapter. The two never run together — one auth system per deployment, no `/api/auth` collision.

> **Where the data lives (and where it does not)**
> 
> Workspace and project data stay in the user's own **Git** repos — the hosted dashboard adds multi-tenant orchestration *around* them, not a copy *of* them. Its database holds only identities, team membership, and billing records. If you stop using it, the work is already in your GitHub account, renderable by `0 ui` locally.


### 69. What runs where

- **In this repository:** the framework and the `@ever-zero/plugin-ui` dashboard plugin (`packages/plugins/ui`) — projects, the create / import wizards, the ever-workspace registry, the browser-streamed console, and single-team use. Run `0 ui` locally to get all of it.
- **Hosted only:** multiple teams / orgs, role-based access, usage metering, billing, and server-side execution of the console.

Every artifact — a site's data repo, the ever-workspace registry, the teaching journal (§38.1) — lives in the user's own Git, so the hosted platform is optional.
