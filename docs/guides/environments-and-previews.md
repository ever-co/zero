---
title: Environments & Previews
sidebar_position: 11
description: "Production, preview and development environments, instant promote and rollback, and a safe review gate for the self-improvement loop."
---

# Environments & Previews

Ever Zero runs several environments of the same site at once, because self-improvement (§14) *needs* it: every improvement is a PR you can **preview** before it goes live.

## Three environments

Ever Zero defines exactly three environments:

- **production** — the live alias, served from an immutable rendered artifact under `ever.output/`.
- **preview** — every data-repo branch and every self-improvement PR gets its own immutable deployment at a unique URL. Env vars — *and the Agent/model itself* — scope per environment (a cheap local model in preview, a hosted model in production).
- **development** — `0 dev`; local Vite + Nitro, Agent renders on demand.

:::info Why previews are the safety mechanism
Environments + per-PR previews are not a nicety — they are the mechanism that lets an autonomous self-improvement loop (§14) propose changes a human or agent reviews before promotion.
:::

## The `0` CLI: deployment verbs

The deployment verbs work over the three environments. The immutable artifact is rendered output, never source — the data repo stays code-free (§45).

| Command | Purpose |
|---|---|
| `0 deploy [--prod]` | Preview by default; `--prod` to production; `--prebuilt` redeploys an existing render; `--target` selects a custom environment |
| `0 dev` | Local Vite + Nitro; Agent renders on demand |
| `0 build` | Emit immutable `ever.output/` (never committed to the repo) |
| `0 env …` | Three-target scoping + per-branch overrides |
| `0 link` / `0 pull` | Bind the data repo + cache config |
| `0 promote <id>` / `0 promote status` | Instant alias re-point, no re-render; `status` reports the pending operation |
| `0 rollback` / `0 rollback status` | Instant revert, no re-render; `status` reports the pending operation |
| `0 domains` / `0 alias` | Custom-domain management + preview / custom URLs |
| `0 logs` / `0 inspect` | Request + Agent-render traces (model / version / seed / cache-hit per §15.2); `0 logs --follow` streams runtime; `0 inspect --logs` shows render logs |
| `ever.yml` | Declarative config — YAML, not code (§45) |

*Table 33 — the deployment verbs.*

## How previews work

**Previews are how self-improvement is reviewed.** A proposed improvement (§14) renders into its own preview environment; you open it as a **link — never an iframe** (§9.4), diff it (humans read HTML, agents diff the Markdown/JSON), and only then `0 promote` it.

**Promote and rollback are instant** — they re-point an alias at an existing immutable rendered artifact (`ever.output/`, the Build-Output-API analog), so there is no rebuild; a bad release is a one-command revert.

## Local preview vs. watched remote

`0 dev` is local preview only. A deployed target re-renders by **watching the data repo** — a `push` webhook triggers on-demand revalidation, or a Deploy Hook for structural changes (§15.4). It does not re-run `0 dev` remotely.

Locally, `0 watch` re-renders the site as the repo (or a connected source) changes — it is a local
re-render file watcher (`--once` / `--json`), not a webhook provisioner. `0 link` binds the local repo
to a hosted project (`--project` / `--target`). The `push`-webhook + revalidation-route wiring that makes
a deployed target watch the data repo is provisioned by the selected deploy target on the hosting side,
not by a CLI flag.

## Declarative config: `ever.yml`

The runtime equivalent of `vercel.ts` is `ever.yml` — a YAML file, not code. Capabilities like `auth`, `analytics`, and routing are declared as intent; the Agent wires them at build time. See §45 for the full constraint that generated artifacts are cached outside the repo and never committed.

```yaml
# ever.yml - a line of intent, not code
auth:
  provider: betterauth      # or clerk | authjs
  twoFactor: true
analytics: [posthog, sentry]
```

*Listing 24 — declare the capability; the Agent builds it.*

## Out-of-scope verbs (managed platform only)

The open-source `0` CLI deliberately does **not** include platform or billing verbs:

- Domain commerce (`buy`, `domains buy/price/check`)
- `blob`, `certs`, `dns`, `firewall`, `cache purge`
- `metrics` / `traces` / `usage`
- `rolling-release`, `microfrontends`, `webhooks`
- `teams` / `project`

These belong to the managed `ever.co` host (§37) and are adopted as that platform matures, not on day 0.

## Learn more

- [Part XVI — Platform & Ecosystem](../design/16-platform-and-ecosystem.md) — full design deep-dive covering §62 (Environments, previews & the ops CLI), §63 (one-line integrations), and §64 (Ever Zero inside Claude Code & Codex).
