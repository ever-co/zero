---
title: The Workspace & the 0 ui Dashboard
sidebar_position: 5
description: "The ever-workspace repo is a Git-native registry of teams and projects; the optional @ever-zero/plugin-ui plugin (0 add ui) turns it into a browser dashboard — locally, single-team, serverless."
---

# The Workspace & the 0 ui Dashboard

Ever Zero ships its own control surface — a dashboard for teams and projects. It is an **optional, runtime-installable plugin** (`packages/plugins/ui`; add it with `0 add ui`), and its state lives in **Git, not a database**.

Once installed, `0 ui` opens the dashboard over a **ever-workspace** repo you own.

## The ever-workspace repo

The workspace repo is a **registry, not a vault** (§45). It holds team settings and a registry of projects — each project's name, a pointer to its data repo, the setup inferred at import, and its render/deploy config — never the projects' content. Each project is its own data repo (project ↔ repo). The dashboard's own state is therefore facts in Git, like everything else.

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

## Running 0 ui locally

`0 ui [path]` runs from inside (or pointed at) a local clone of an ever-workspace repo. All of the following are equivalent:

```sh
0 ui
0 ui .
0 ui ./workspace
```

It serves a browser dashboard from the local process (streamed to the browser, not run in it) where you create and manage **projects**, each a Zero-powered site bound to its own Git repo.

**Local is single-team and serverless.** Run locally, `0 ui` manages one team; the data is your ever-workspace clone, so a teammate who clones and pulls sees the same dashboard. There is no service to sign up for.

## Opening a project: the streamed console

Opening a project in the dashboard **streams the Zero console**. The Ink agent loop (§39) runs as a process; its terminal output is streamed to the browser and rendered by **wterm**, a WASM/DOM web terminal: a generic WebSocket byte-stream client that shows the Ink TUI with real selection, copy, and find.

The process runs wherever the dashboard runs — locally, or a remote/background job when hosted (§68); the browser is only the screen. Zero supplies the small relay between the process's PTY and the socket.

## The dashboard is a Zero app

The target for `0 ui` is to be rendered by Zero itself: the Agent renders the dashboard from the workspace repo's data (§7), over the same tiers and cache, with kit/asset files from the `@ever-zero/plugin-ui` package.

## What is Apache-2.0 (the @ever-zero/plugin-ui plugin)

The entire dashboard — projects, the create/import wizards, the ever-workspace registry, and the browser-streamed console — plus single-team use, is **Apache-2.0-licensed** and ships as `packages/plugins/ui` inside the `ever-co/zero` framework monorepo. Anyone can `0 add ui` and `0 ui` locally and get the whole experience, free (§69).

The hosted platform at `one-app.ever.co` adds multiple teams/orgs, billing, and server-side execution *around* the same `@ever-zero/plugin-ui` plugin. It is optional, and the data (your workspace and project repos) stays in your own Git either way (§68).

## Learn more

- [Part XVIII · Workspace & Dashboard](../design/18-ever-zero-as-a-product.md) — §67 The workspace and the 0 ui dashboard, §68 The hosted platform: one-app.ever.co, §69 What runs where.
- [The Hosted Platform](./hosted-platform.md) — one-app.ever.co, multi-team, hosted execution (§68)
- [Repositories and Licences](./open-core.md) — what each repo contains, EverAuthAdapter, data ownership (§69)
