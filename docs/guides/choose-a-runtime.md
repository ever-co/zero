---
title: Choose a runtime
sidebar_position: 51
description: "Pick the execution engine behind Ever Zero's Agent: the built-in native runtime (default) or an opt-in runtime provider selected by one token in ever.yml — and what code, if any, gets generated."
---

# Choose a runtime

In Ever Zero, the **model is the application** and the **runtime is everything around it** —
routing, grounding, cache tiers, projection, sandboxing, and deploy. The Agent handles each
request (Constitution **Principle 2**), and the engine *behind* that Agent is one swappable
implementation selected by token in `ever.yml`. Ever Zero ships its own **native runtime**, and on
top of it acts as a **host of pluggable runtimes**: you can swap the execution engine without
touching the core (**Principle 8**).

This guide explains the choice: when the built-in default is all you need, when to opt in to a
runtime provider, how to select one in `ever.yml`, and what — if anything — gets generated when
you do.

## The default: the native Ever Zero runtime

The **native runtime is the default**, and it is the whole baseline. It is fully OSS,
**code-free**, and requires zero runtime-specific configuration. A finished native project is
content + `ever.yml` + `.ever/` guidance — *Count Lines Of Code → 0*.

Omit any runtime selection and the native runtime resolves and serves every request:

```yaml
# ever.yml — native runtime. Nothing runtime-specific is required.
brand:
  voice: concise, candid
```

```bash
0 dev              # boots; the native runtime renders end-to-end
0 check            # lists resolved providers; with no runtime selected -> the native runtime
0 providers list   # enumerate available runtimes + which one is selected
```

There is no silent fallback to anything else: if you select nothing, you stay on the native
default. The native runtime needs no key, no code, and no extra config — it is the OSS-only
default path, and it is never replaced by opting in to a guest (that is purely additive).

> **OSS-only defaults.** Every Ever Zero default is fully OSS. Any runtime provider —
> and especially any commercial or non-OSS engine, sandbox backend, or managed mode — is
> **opt-in only, never a default**. Selecting one is always an explicit choice in `ever.yml`.

## Opt-in runtime providers

A **runtime provider** plugs in behind the runtime seam (the `AgentRuntimeRef` token, specified
in `docs/specs/035-runtime-provider/`). It is the primary runtime interface: a lifecycle
(`boot` / `attach` / `teardown`), a request-path facet (`generate` / `stream` → a validated
`Output`), an honest capabilities descriptor, and optional facets for sessions, channels, and
schedules.

Each guest runtime ships as a **separate, opt-in plugin** that provides `AgentRuntimeRef`.
Selection is **winner-take-all per environment**, resolved **once at boot** by `@ever-zero/kernel`,
under least privilege, with secrets referenced **by name** (**Principle 9**). You **swap, never
fork** the core.

When would you opt in to a guest runtime instead of the native default?

- You want a capability the native runtime does not provide yet — for example **inbound
  channels** (chat-style messaging), durable multi-day **sessions**, or a runtime's own
  **sandbox** or scheduling model.
- You are bringing an **existing agent project** authored for another framework's conventions
  and want Ever Zero to run it as-is behind the seam (Ever Zero recognizes several agent layouts
  natively — see [Layout recognition](#layout-recognition-where-facts-are-read)).
- You want Ever Zero's web rendering, grounding, cache tiers, bi-modal projection, and deploy
  *around* that engine — Ever Zero is the superset host; the guest runtime is "just a plugin."

The specific runtime plugins, their run modes, and their integration details are documented
per integration (each guest is its own opt-in package under `packages/plugins/`, with its own
spec under `docs/specs/`). This page stays generic; consult the individual plugin's README and
spec for the concrete capabilities and configuration of any particular runtime.

### Honest capabilities, never faked

Every runtime reports which facets it actually provides. The request-path facet is always
present; **sessions / channels / schedules are reported honestly** as provided or not — never a
thrown error and never a silent no-op. The native runtime, today, reports the three optional
facets absent:

```jsonc
// the native runtime's capabilities (illustrative)
{
  "request":   true,
  "sessions":  { "provided": false },
  "channels":  { "provided": false },
  "schedules": { "provided": false }
}
```

```bash
0 check --runtime   # (proposed) print the active runtime's capabilities descriptor
```

This lets you choose a runtime by what it can actually do for your project, with no surprises
at request time.

## Select a runtime in `ever.yml`

A runtime is selected by token in `ever.yml`, matched against a plugin's name tokens
(`@ever-zero/plugin-runtime-<x>` / `ever-plugin-runtime-<x>` / `<x>`). The simplest form is a bare
string:

```yaml
# ever.yml — token-only selection. (Generic token 'acme' for illustration; not a real runtime.)
runtime: acme
```

Or the object form, with a runtime-scoped options block (each runtime defines its own options):

```yaml
# ever.yml — object form; the options block is runtime-defined.
runtime:
  acme:
    mode: in-process   # a runtime-defined option
```

```bash
0 dev   # the selected runtime wins; the native runtime steps aside
```

Selecting a runtime **never moves or rewrites a file** in your data repo and **never makes code
a requirement**. Remove the `runtime:` line and you are back on the native runtime.

### Exactly one wins; missing or conflicting fails loud

Resolution is winner-take-all and **fail-loud**:

| Situation | What happens |
|---|---|
| No `runtime:` selected | the **native runtime** wins (the OSS default) |
| `runtime:` names an installed plugin | that runtime wins; the native one steps aside |
| `runtime:` names a plugin that is **not installed** | boot **fails loud** with an actionable, token-named error — **no silent fallback** to the native (or any) runtime |
| Two runtimes both selected | a clear conflict error — exactly one must win |

```bash
0 dev
# error: runtime 'not-installed' selected in ever.yml but no plugin provides it.
#        install @ever-zero/plugin-runtime-not-installed or remove the `runtime:` selection.
```

Failing loud is deliberate: a silent fallback would mask a misconfiguration and could quietly
run a different (possibly commercial) engine than the one you asked for.

### Secrets by name

If a runtime needs a credential, reference it **by name** under `secrets:` — the value lives in
your host secret store or environment, **never in `ever.yml`** (**Principle 9**). A name a
runtime's least-privilege declaration requires that is absent is a boot error, never a silent
skip:

```yaml
# ever.yml — a runtime that needs a model credential, referenced by NAME.
runtime: acme
secrets:
  model: MODEL_API_KEY   # the value lives in your env / secret store, never here
```

Each runtime plugin also declares its resources under **least privilege** — the network hosts
it may reach, the secret *names* it needs, and the filesystem paths it uses (typically only a
gitignored runtime-state directory). The kernel grants only what is declared.

## What generation happens

This is the part that distinguishes runtimes. It comes down to one question: **does the runtime
need code?**

### Native runtime: no generation

The native runtime needs **no code**. Generation is **dormant** — there is no mode in which a
plain native project emits `.ts`. The data repo holds declarative facts (YAML/Markdown) and the
Agent renders from them on demand.

### Code-shaped runtimes: generation on demand

Some runtimes' authored unit *is* code (for example, a runtime whose agent is a TypeScript
module, or whose tools are typed `.ts` files). For those, Ever Zero still **never requires code in
your data repo**. Instead, the runtime plugin declares a **required-artifacts manifest**, and
Ever Zero's **generation / materialization layer** (the `MaterializationProviderRef` seam, specified
in `docs/specs/037-generation-layer/`) produces those artifacts from your facts — reusing the
same AI + grounding + constrained-decoding + cache + eval-gate discipline that renders web
responses.

The pipeline, per selected target:

1. **Select target** → it declares the artifacts it requires.
2. **Gather facts** (`ever.yml`, instructions, tool definitions, skills).
3. **Generate** — **deterministic templating** where a 1:1 fact→artifact map exists;
   **constrained AI generation** where it does not (e.g. a declarative `tools/search.yaml`, or a
   tool learned in the `0` chat, becomes a typed `search.ts`). Portable skills in the
   Agent-Skills `SKILL.md` format are **copied verbatim** — zero translation.
4. **Eval-gate** — type-check + the runtime's own validator (and a golden eval before a
   commit). Output is `Untrusted` until it clears the policy gate.
5. **Cache** — keyed by `(target, dataVersion, seed)`; the hot path never regenerates.
6. **Materialize** — write to a configurable, gitignored build-cache directory by default;
   regenerate when the source facts change.

Selecting a code-shaped runtime is the only reason this engine ever runs:

```yaml
# ever.yml — opt in to a code-shaped target. (Generic name 'a'; no real product.)
runtime: a
  # the runtime's options block configures, e.g., its codegen output folder and run mode.

materialize:
  commit: false   # DEFAULT: cache-only — nothing enters git
  seed: 7         # pin for reproducible generation (part of the cache key)
```

Key invariants when generation runs:

- **Code is never required and never the source of truth.** Generated code is a **build
  artifact** — cached outside the repo by default; optionally committed as a clearly-marked,
  reviewable artifact (like a lockfile), but always regenerated from facts on change. This keeps
  **Principle 1** (facts, never code) intact.
- **Bring your own code and it is used as-is.** The manifest is a **gap list, not a clobber
  list**: if your imported project already ships a hand-written module for a slot, Ever Zero uses
  yours and generates nothing for it. Generated files carry a provenance banner; a file without
  one is user-authored and never overwritten.
- **Generated output stays untrusted until gated.** Everything a model produces — a render
  plan, a generated tool, a materialized artifact — is `Untrusted` until the policy gate clears
  it (**Principle 6**); Ever Zero never uses iframes for isolation.

For the full generation walkthrough (cache hits, surgical regeneration, `0 why <artifact>`,
opt-in commit), see `docs/specs/037-generation-layer/`.

## Layout recognition: where facts are read

Choosing a runtime is independent of where your facts live. Ever Zero recognizes **multiple agent
layouts simultaneously, as-is, with no file moving** — its own `.ever/` tree and other common
filesystem agent conventions (instruction files such as `SOUL.md` / `RULES.md` / `AGENTS.md`,
`skills/`, `memory/`, `tools/`, `agents/`, `hooks/`, `workflows/`). The `.ever/` layout is the
default when nothing else is detected; a `layout:` map in `ever.yml` can override per concept.
This is the `ProjectLayoutRef` seam (`docs/specs/036-agent-layout-recognition/`).

The practical consequence: you can point a runtime at facts laid out in whichever convention
your project already uses, and selecting (or switching) a runtime never rewrites those files.

## Sandbox is a separate choice

A runtime selection is distinct from the **sandbox** that tool and shell work runs in. The
sandbox is its own `ever.yml` choice behind a swappable seam; the default is an in-process VM
(`node:vm`) with no ambient credentials and a deny-by-default posture for sensitive data. A
project can select a stronger isolation backend, or a runtime's own sandbox, without changing
the runtime selection itself. See [Agent security & trust](../concepts/agent-security-and-trust.md)
for the trust model that applies across every runtime.

## Switching runtimes

Because a runtime is resolved once at boot from a single token, switching is a one-line change:
edit `runtime:` (or remove it to return to the native default), supply any new secret **by
name**, and reboot. No files in the data repo move; if the new runtime is code-shaped, its
artifacts are materialized on demand and cached. Switching back is symmetric — the facts are the
constant, the runtime is the variable.

## Decision summary

| You want… | Choose | Generation |
|---|---|---|
| The simplest, fully-OSS, code-free path | the **native runtime** (default — select nothing) | none |
| A capability the native runtime lacks (channels, durable sessions, a runtime's own sandbox/schedules) | an **opt-in runtime provider** selected by `runtime:` token | only if that runtime is code-shaped |
| To run an existing agent project authored for another framework's conventions | the matching **opt-in runtime provider** (layouts are recognized as-is) | materialized from facts, cached, never required |
| A commercial/non-OSS engine, sandbox, or managed mode | an explicit **opt-in** selection (never a default) | per that runtime |

The native runtime is the default; a guest is purely additive opt-in, selected by one
`runtime:` token, resolved once at boot under least privilege with secrets by name. Whichever
runtime wins, the request path (`generate` / `stream` → an `Untrusted` `Output` that the policy
gate must clear) is the same — and your data repo never has to hold code.
