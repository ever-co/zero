---
title: "Opting in to the Flue runtime"
sidebar_position: 54
description: "How to switch a code-free Ever Zero data repo onto the opt-in @ever-zero/plugin-runtime-flue integration — the runtime.flue block, in-process vs deploy, sandbox/MCP choices, and the code-free / build-artifact posture."
---

# Opting in to the Flue runtime

This is the **task-oriented how-to** for switching a project onto the **Flue** runtime via the
opt-in [`@ever-zero/plugin-runtime-flue`](../integrations/runtime-flue.md) integration. It is the
companion to two reference pages — read them alongside:

- the **integration reference**, `docs/integrations/runtime-flue.md` (what the integration is,
  the data → Flue-code transpile model, the boundaries it respects);
- the **generic how-to**, `docs/extending/writing-a-runtime-provider.md` (how *any* runtime is
  packaged behind `AgentRuntimeRef`).

**Flue** is the Astro team's open-source, **Apache-2.0** agent-harness framework
([`withastro/flue`](https://github.com/withastro/flue), `@flue/runtime`, built on `pi-ai`). Ever Zero
**integrates** it through its **published packages only** and it is **never a default** — a fresh
code-free project runs on the **native** Ever Zero runtime with no Flue dependency. Everything below is
**opt-in** and engages **only** when you select it in `ever.yml`.

## Before you start

You do **not** need Flue to build an Ever Zero project. The native runtime renders web responses and
runs agents from the same code-free data repo, with zero configuration. Reach for the Flue
integration only when you specifically want to run your facts on Flue's `createAgent` harness —
for example to reuse Flue Channels or its `flue build` validator, or to deploy a Flue agent.

## 1. Install the plugin (installing alone does nothing)

```bash
0 add @ever-zero/plugin-runtime-flue   # installs under least privilege (Principle 9)
0 providers list                  # the native runtime is STILL the active agent runtime
```

Installing the package only makes the `flue` token *available*. **Selection** — not installation
— engages Flue: the runtime binds only when `providers.agent: flue` is set **and** the plugin is
present. Omit the selection and you are on the OSS-default native path.

## 2. Select Flue in `ever.yml`

One switch turns on the integration; every other key is optional with a sane default, and the
model credential is referenced **by name** (Principle 9):

```yaml
providers:
  agent: flue          # ← the only required line to engage Flue

runtime:
  flue:
    mode: in-process   # in-process (DEFAULT) | deploy | sdk
    sandbox: ever      # ever (DEFAULT, node:vm) | runtime (Flue's local())
    mcp: ever          # ever (DEFAULT, @ever-zero/proto-mcp) | runtime (Flue's MCP sdk)
    commit_generated: false   # cache-only default — nothing enters git
  codegen:
    outDir: ever.output/flue  # gitignored build-cache dir for generated Flue .ts (the default)

secrets:
  model: ANTHROPIC_API_KEY    # by NAME only; pi-ai routes via this
```

The host (`apps/cli`) parses this block into the kernel's `DeclarativeSelection`; the kernel never
opens `ever.yml` (Principle 1). Both `providers.agent: flue` and the top-level `runtime: flue`
sugar canonicalize into the kernel's `runtime:` selection layer — the recognizer is **additive**
(`apps/cli/src/config/runtime.ts`), so a project without a Flue selection is unaffected.

## 3. In-process (default) vs deploy (opt-in)

| Mode | When | Behavior |
|---|---|---|
| **`in-process`** (default) | local/dev and most production | The materialized agent runs inside the Node process via `@flue/runtime`. At boot, the `render:setup` hook stages the transpiled module set into the gitignored build cache and **validates it before serve** (L1 typecheck + L2 `flue build`), so the request-path facet always imports a **gated** entry. A failed build **fails closed**. |
| **`deploy`** (opt-in) | running the agent as a service | Set `mode: deploy` and a `deployTarget`. The generated scaffold emits Flue's `export const route` handler; provisioning is **honest** — a missing credential (by name) yields a typed `pending` that *names the missing key*, never a fabricated URL (Principle 11). |
| **`sdk`** (opt-in) | consuming an already-deployed Flue agent | Talks to a deployed agent through `@flue/sdk`. |

`in-process` needs no credentials to develop against: the AI tool-body codegen uses Ever Zero's
deterministic **offline decode** until you provide `secrets.model`.

## 4. Sandbox and MCP choices

Both default to **Ever Zero's** own implementations; Flue's are an explicit opt-in and are **never
silently switched**:

- **`sandbox: ever`** (default) → Ever Zero's `node:vm` ServerSandbox, `egress:deny` — *even the build
  steps* (typecheck + `flue build`) run behind it. `sandbox: runtime` → Flue's `local()` from
  `@flue/runtime/node`.
- **`mcp: ever`** (default) → Ever Zero's `@ever-zero/proto-mcp`. `mcp: runtime` → Flue's
  `@modelcontextprotocol/sdk`.

## 5. The code-free / build-artifact posture

You keep writing **facts** — `ever.yml`, `tools/*.yaml`, `.ever/instructions.md`,
`skills/*/SKILL.md`. When Flue is selected, Ever Zero **materializes** a Flue project from those facts
(via the [generation layer](../specs/037-generation-layer/spec.md), feature 037):

- **deterministic** templating renders the `createAgent` scaffold, model, instructions, sandbox,
  and MCP wiring (byte-stable, no model call);
- **constrained AI codegen** (through the *same* `AgentProvider`) fills declarative tool
  **bodies** — seed-pinned and reproducible;
- **skills (`SKILL.md`) and your own `tools/*.ts` are copied verbatim** and are never overwritten.

The generated Flue `.ts` is born `Untrusted`, cleared only by the eval gate (typecheck → real
`flue build` → golden-before-commit) **then** the policy gate, and cached on
`(target, dataVersion, seed)`:

- **cache-only default** (`commit_generated: false`) writes to the gitignored `codegen.outDir` —
  `git status` shows nothing new;
- **`commit_generated: true`** writes a clearly-marked artifact (an `@ever-generated` banner +
  `linguist-generated` + a dataVersion/seed drift line) — reviewable and reversible like a
  lockfile, **never** the source of truth.

A cosmetic fact edit costs **zero** model calls (same `dataVersion` ⇒ cache hit); editing one of N
tools regenerates **only that one** ("generate once per dataVersion, serve forever", Principle 4).
You never hand-edit generated Flue code — you edit facts and let Ever Zero regenerate.

## 6. Switch back

Remove the `providers.agent: flue` selection (and the `runtime.flue` block). The project returns
to the native runtime with no further changes; the gitignored build cache can be deleted at will.

## What this integration does *not* own

The plugin **consumes** Ever Zero's seams, it does not reimplement them: the runtime seam (035), the
generation/materialization engine (037), layout recognition (036), and the policy gate (016) all
live in `@ever-zero/*`. The native runtime stays the default; selecting Flue requires no edit to any
`@ever-zero/*` package.
