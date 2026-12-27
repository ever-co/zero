---
title: "Framework and hosted service"
sidebar_position: 4
description: "Which parts of Ever Zero you can run locally and how the hosted dashboard uses them."
---

# Framework and hosted service

The Apache License, Version 2.0 covers the Ever Zero framework in `ever-co/zero`,
including the optional `@ever-zero/plugin-ui` dashboard. You can run both locally.
Third-party material retains its own terms, as recorded in `CREDITS.md`.

Ever One runs the hosted service at `one-app.ever.co`. Its source and service
terms are maintained separately. This repository's license applies to the
framework, and does not determine the terms of a hosted account.

## The dashboard plugin

The entire dashboard lives in `packages/plugins/ui` inside `ever-co/zero`:

- The **projects** view, the **create / import wizards**, and the **ever-workspace registry**
- The **browser-streamed Ink console** (streamed via wterm, §67)
- **Single-team use** — run `0 ui` locally and get the whole experience, free

Anyone can install it with `0 add ui` and self-host without ever touching one-app.ever.co.

## What the hosted platform adds

The hosted shell imports `@ever-zero/plugin-ui` and adds accounts and orgs, records for identities, team membership and
billing, durable server-side console jobs, and a managed **GitHub OAuth app** for repo creation / import — nothing the
local plugin needs.

## Auth architecture: one system per deployment

`@ever-zero/plugin-ui` never imports an auth vendor. It depends on a small `EverAuthAdapter` (who is
the user + get a GitHub token):

- **Locally** — the adapter is **Better Auth** (the framework default, §63): a mounted
  GitHub-OAuth handler and token store behind `0 login`.
- **Hosted** — `one-app.ever.co` injects its own adapter for identity, orgs and the GitHub token.

The two adapters never run together — one auth system per deployment, no `/api/auth`
collision.

## Where the data lives

:::info
Workspace and project data stay in the user's own **Git** repos. `one-app.ever.co` adds
multi-tenant orchestration *around* them, not a copy *of* them.

What the hosted platform keeps in its database is only what a hosted product must: identities,
team membership, and billing. Stop paying and all work is already in the user's GitHub account,
renderable by `0 ui` locally.
:::

## Learn more

- [Part XVIII · Workspace & Dashboard](../design/18-ever-zero-as-a-product.md) — §67 (workspace and
  `0 ui` dashboard), §68 (the hosted platform: `one-app.ever.co`), §69 (what runs where)
