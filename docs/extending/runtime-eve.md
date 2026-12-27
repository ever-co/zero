---
title: "Integrating the Eve runtime"
sidebar_position: 54
description: "How to opt into the Eve runtime via @ever-zero/plugin-runtime-eve — the ever.yml token + eve: block, the three run modes, materialization-from-facts, and secrets by name. An external Apache-2.0 OSS project Ever Zero integrates through its public surface only."
---

# Integrating the Eve runtime

This page is the how-to for running an Ever Zero data repo on **Eve** — Vercel's open-source,
Apache-2.0 durable-agent framework — through the opt-in plugin `@ever-zero/plugin-runtime-eve`.

> **This is an integration, not a fork.** Eve is an external OSS project. Ever Zero **integrates** it
> through Eve's **public surface only** — the `eve` / `eve/client` package and the stable `/eve/v1`
> HTTP protocol. Ever Zero **never vendors, forks, copies, or imports Eve internals**, and no Eve type
> ever crosses `@ever-zero/core`. This is the same posture as `@ever-zero/deploy-vercel` and
> `@ever-zero/plugin-sandbox-vercel`: an external product is named only inside its own integration
> package, framed strictly as an integration.

It is the integration-specific companion to the generic reference
[Writing a runtime provider](./writing-a-runtime-provider.md), which describes the
`AgentRuntimeRef` seam itself (native and product-neutral). Read that first if you want to
understand the seam; read this if you want to switch a project onto Eve.

## When (and whether) to use it

The **native Ever Zero runtime** (`@ever-zero/runtime-native`) is the **zero-config default** — fully OSS,
code-free, creds-free. Because Eve is a Vercel-ecosystem framework it can only ever be an
**opt-in**, never a default (the OSS-only-defaults rule). Reach for the Eve runtime only when you
specifically want Eve's durable agent engine — its durable session→turn→step conversations, its
eight inbound channels, and its scheduler — behind Ever Zero's seams. Otherwise stay on the native
runtime; it hosts a plain `AgentProvider` unchanged and is less to operate.

## Step 1 — opt in with one `ever.yml` token

The entire user-facing switch is a single line in `providers.agent`. The token is matched in three
equivalent forms (`@ever-zero/plugin-runtime-eve` / `ever-plugin-runtime-eve` / `eve`).

```yaml
# ever.yml — select the Eve runtime. Remove this line and the native runtime resolves again.
providers:
  agent: eve

runtime:
  eve:
    mode: subprocess        # subprocess (default) | attach | remote
    sandbox: just-bash      # OSS default; docker / microsandbox opt-in; vercel opt-in-within-opt-in
    commit_generated: false # the materialized agent/ tree stays in the gitignored build cache (P1)
    eveVersion: "<pinned>"  # pin Eve (pre-1.0) — never float
    codegen:
      outDir: .ever-build/eve   # gitignored build dir — NEVER under .ever/
```

Selecting Eve **replaces** the native runtime behind the same `AgentRuntimeRef` token — one runtime
wins per environment, resolved **once at boot**, with **no edit** to `@ever-zero/core` / `@ever-zero/kernel`
/ any other plugin (Constitution Principle 8: swap, never fork the core). Removing the token
restores the native default; selecting Eve never moves or rewrites a file in your data repo.

## Step 2 — choose a run mode

The run mode is resolved once at boot from `runtime.eve.mode`; the request path is identical across
all three.

| Mode | What it does | Readiness | Spawns |
|---|---|---|---|
| `subprocess` (default) | the plugin runs `eve build` + `eve start` and **supervises** the child Eve service | gated on the real `/eve/v1` health route | a supervised child, reaped on teardown |
| `attach` | connects `eve/client` to an already-running Eve at `EVE_BASE_URL` (by name) | probes `/eve/v1` health | nothing |
| `remote` | an explicit alias of `attach` for a hosted/shared Eve | probes `/eve/v1` health | nothing |

Under `attach`/`remote`, an **absent base-URL secret** or an **unreachable service fails loud** — no
URL is ever fabricated (honest seams). In development, the supervisor can run `eve dev` (watch)
instead of `eve build` + `eve start`.

## Step 3 — author facts, not code (materialization)

Your data repo stays **code-free facts**. The plugin registers an Eve materialization target and
**declares** the required-artifacts manifest; the generation layer (037) compiles your facts into
exactly the `agent/` slots Eve's compiler expects. The plugin **generates nothing and commits
nothing** itself.

```
my-site/
  ever.yml
  .ever/
    instructions.md           # -> agent/instructions.md         (deterministic)
    skills/triage/SKILL.md    # -> agent/skills/triage/SKILL.md  (copied VERBATIM)
  tools/search.yaml           # -> agent/tools/search.ts         (AI-codegen to typed TS)
```

The materialized `agent/` tree is a **build artifact** that lands in the gitignored
`runtime.eve.codegen.outDir` — **never under `.ever/`**, never committed unless you set
`commit_generated: true`. If you bring your own `agent/tools/search.ts`, Ever Zero uses it as-is and
generates only the gap. Generated output is born **`Untrusted`** and is eval-gated (typecheck +
`eve info`) before it can back a render.

## Step 4 — reference secrets by name

Secrets are referenced **by name** in `ever.yml` — a credential value never appears there (P9). The
plugin forwards the named secrets into the supervised child's environment (subprocess) or presents
them as headers (attach/remote); it never logs or inlines a value, and a blank/whitespace value is
treated as **absent**.

```yaml
secrets:
  model: AI_GATEWAY_API_KEY        # the model credential (forwarded to the Eve child)
  routeAuth: EVE_ROUTE_AUTH_TOKEN  # the /eve/v1 route bearer
  baseUrl: EVE_BASE_URL            # attach/remote target (absent ⇒ fail loud, no fabricated URL)
```

## What is owned where (boundaries)

The plugin only **provides** the runtime and **integrates** Eve behind it. Owned elsewhere: the
runtime seam itself (035), the generation engine (037 — this plugin declares the manifest + reload
wiring only), the project-layout seam (036), the channels seam (038), and the policy gate (016)
that clears the `Untrusted` output downstream. Every Eve-specific detail is confined to
`@ever-zero/plugin-runtime-eve`.

## Honesty guarantees

The integration never fabricates a base URL or a "ready" state, and never fakes a capability: an
unreachable service **fails loud**, an unsupported / mode-limited capability surfaces as a **typed**
descriptor (for example, schedules under `attach`/`remote` are reported present-but-host-fired, never
silently dropped), and a missing materialized artifact surfaces as **typed pending** with the exact
gap. These are pinned by standing guards in the package's test suite, which runs **creds-free +
offline** (a cred-gated live leg drives a real `eve start` only when a model credential is
discoverable).
