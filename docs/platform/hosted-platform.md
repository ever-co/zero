---
title: The Hosted Platform (one-app.ever.co)
sidebar_position: 3
description: one-app.ever.co is a hosted version of 0 ui — same dashboard, plus multi-team accounts, billing, and server-side execution, so users never have to install anything to start.
---

# The Hosted Platform (one-app.ever.co)

one-app.ever.co is the **managed wrapper** around `0 ui` — the same dashboard (§67) with what a multi-tenant hosted product needs added on top: accounts, multiple teams, billing, and server-side execution. A user can go from ever.co to a running project without installing anything locally.

:::info Hosted and local are two front-ends to one data model
Workspace and project data stay in the user's own Git repos. one-app.ever.co adds multi-tenant orchestration *around* them, not a copy *of* them. Cancel a subscription and the work is already in the user's GitHub account, renderable by `0 ui` locally — no export step, no lock-in.
:::

## Onboarding

Two entry points lead into the same dashboard:

**Start a repo.** From ever.co, *Start a repo* sends the user to one-app.ever.co. A managed OAuth app connects GitHub, and the user lands in the dashboard.

A *Create-Project wizard* then asks a few questions — project name (becomes the repo name), visibility, and a seed (a prompt or template) — and one-app.ever.co creates the project's Git repo in the user's GitHub account and registers it in their ever-workspace repo.

**Import repo.** Connect GitHub, pick an existing repo, and one-app.ever.co creates a Project for it, seeding the setup from the repo's README and metadata (the source signals of §24.1), then opens it.

## The Web Terminal

A project view streams the **server-side Zero console** — running as a durable background job — into the browser with **wterm** (a WASM/DOM web terminal; §67).

- The browser is only the screen. The Ink agent loop runs as a process; its terminal output is byte-streamed over WebSocket to wterm, which renders the full TUI (selection / copy / find intact).
- Zero owns the relay from the job's PTY to the browser socket. This relay lives on the durable job or a durable WebSocket service — **not** a plain serverless route, which cannot hold a long-lived socket.
- The user interacts with the exact same agent console they would get from `0` locally.

## "Or Do It Locally" — Always Offered

To open an existing workspace locally, first [build the framework](../getting-started.md).
From the repository root, replace `../workspace` with your workspace checkout.

```bash
node scripts/zero.mjs login
node scripts/zero.mjs ui ../workspace
```

Hosted and local read from the same ever-workspace Git repo. Switching between them requires no migration.

## Teams & Billing (Hosted-Only Extras)

| Capability | Local `0 ui` | one-app.ever.co |
|---|---|---|
| Single team / org | yes | yes |
| Multiple teams / orgs | no | yes |
| Role-based access control | no | yes |
| Usage metering | no | yes |
| Billing | no | yes |
| Server-side durable execution | no | yes |
| Cost | free, always | subscription |

Local `0 ui` stays single-team and free. Multi-team, RBAC, metering, and billing live only in the hosted product.

## Identity: One Adapter, Two Deployments

`@ever-zero/plugin-ui` never imports an auth vendor directly. It depends on a small `EverAuthAdapter` interface (two capabilities: who is the current user; get a GitHub token).

| Deployment | Auth adapter | Notes |
|---|---|---|
| Local (`0 ui`) | **Better Auth** — the framework default (§63); a mounted GitHub-OAuth handler + token store behind `0 login` | Ships with `@ever-zero/plugin-ui` |
| Hosted (one-app.ever.co) | The hosted platform's own adapter, for identity, orgs and the GitHub token | Injected by the platform |

The two adapters never run together — one auth system per deployment, no `/api/auth` collision.

## What the Hosted Database Holds (and What It Does Not)

one-app.ever.co keeps in its database only what a hosted product must:

- Identities and sessions
- Team membership and roles
- Subscriptions and billing records

It does **not** hold workspace settings, project registries, content, or teaching journals. Those stay in the user's Git repos, as everywhere else in Zero (Constitution P1).

:::note Where the data lives
Workspace and project data → user's own Git repos.
Operational data → the hosted database (identities, memberships, billing).
That is the full split.
:::

## What Works Without It

The dashboard itself — projects, create/import wizards, the ever-workspace registry, the browser-streamed console, and single-team use — is part of the Apache-2.0 `@ever-zero/plugin-ui` plugin and works locally with no account. See [Repositories and Licences](./open-core.md).

## Learn More

- [Part XVIII · Workspace & Dashboard](../design/18-ever-zero-as-a-product.md) — §67 (`0 ui` dashboard), §68 (hosted platform detail), §69 (what runs where)
