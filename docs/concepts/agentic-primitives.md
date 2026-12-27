---
title: Agentic Primitives
sidebar_position: 7
---

# Agentic Primitives

[The Agent](./the-agent.md) is more than a single model call. At render time it can reach for three optional **agentic primitives** — **Skills**, **Memory**, and **Tools** — and run a **bounded tool loop** around the resolved model. Every one of these is *optional, gated, and bounded*: each access clears the [§58 policy gate](./policy-gate-and-sandbox.md) before it happens, and the loop runs under the same trajectory budget that bounds the `0` console agent.

These live on the runtime side of the agentic seam in `@ever-zero/runtime` (`packages/runtime/src/agentic/`); the contract shapes mirror `@ever-zero/core`. Crucially, **grounding is a separate contract** — retrieval over the [data repo](./the-data-repo.md) is *not* one of these primitives, so a tool result or a memory note can never masquerade as a grounded fact.

## Skills — progressive disclosure

Skills follow Anthropic's three-level progressive disclosure (`agentic/skills.ts`):

1. **Discovery (level 1)** — only the skill's `name: description` line enters the prompt by default. Manifests are validated against the open Agent-Skills front-matter format (`SKILL_NAME_PATTERN` = `^[a-z0-9-]{1,64}$`, description ≤ `SKILL_DESCRIPTION_MAX` = 1024 chars); an invalid manifest is filtered out and never shown to the model.
2. **Activation (level 2)** — a request that needs a skill loads its body lazily.
3. **Execution (level 3)** — running a skill's bundled script is a privileged action that **clears the §58 gate first**.

### What a Skill is

A Skill is a **folder** containing a `SKILL.md` file (§16b.1). The `SKILL.md` carries YAML front-matter with a required `name` (≤ 64 chars; lowercase, digits, hyphens) and `description` (non-empty, ≤ 1024 chars), followed by a Markdown body of instructions. A skill may bundle scripts, references, and templates the body links to.

```
.ever/skills/
  query-postgres/
    SKILL.md          ← front-matter (name + description) + instruction body
    references/
      schema.md       ← linked reference; loaded on demand, never all at once
```

This is Anthropic's **open Agent-Skills standard** — portable across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform — so an Ever Zero skill is not an Ever Zero-only artifact.

### Skills and the facts/code split

A skill's *recipe* — its `SKILL.md` plus any linked references — is a fact committed under `.ever/skills/` (§13.1). Any code the skill bakes is cached outside the repo, never committed (Constitution [P1](./the-constitution.md)). The lifecycle guarantees that "the model can run a script without ever loading it into context."

:::note Progressive disclosure keeps the prompt small
Only `name + description` enter the prompt at Discovery. The full body loads only when a request matches (Activation). Bundled files and scripts are read or executed on demand (Execution). This three-level approach is what keeps render prompts small even with many installed skills.
:::

## Memory — render-time recall

Memory is the Anthropic Memory-tool interface (model-driven CRUD over files), backed by Ever Zero's `unstorage` driver so the same memory persists across runtimes (`agentic/memory.ts`). The default backend is the filesystem driver rooted at `.ever/memory/` (`DEFAULT_MEMORY_BACKEND`).

Memory is deliberately scoped:

- It is the Agent's **render-time recall** (`MEMORY_ROLE = 'agent-render-recall'`) — explicitly **not** grounding (`memoryIsGrounding === false`), and distinct from `state.json` (machine A/B & promotion) and `journal/` (human-teaching replay).
- Every read / write / update / delete / list **clears the §58 gate**; on deny the operation is a no-op degrade (read → `null`, list → `[]`), never a crash.
- Model-driven paths are **traversal-safe**: `normalizeMemoryPath` strips a leading `/memory`, collapses `.`/`..` against a virtual root, and rejoins, so an untrusted path like `../../etc` can never escape the per-site `/memory` scope.
- A storage-driver failure **degrades** (read/list → empty, write → no-op) — recall is best-effort, never a hard dependency.

### Three durable `.ever/` artifacts — and how they differ

Three per-site artifacts coexist under `.ever/` and they do not overlap (§16b.2):

| Artifact | Written by | Purpose |
|---|---|---|
| `state.json` | Machine (A/B & promotion) | Promotion outcomes, render-tier history |
| `journal/` | Human teaching commands | Replayable history of `0 fact` / `0 prefer` / `0 always` prompts |
| `memory/` | The Agent at render time | Durable scratch and recall across renders |

Memory is per-site, versioned with the repo like the rest of `.ever/`, and distinct from grounding (RAG over the data repo). Anthropic reports up to ~84 % token reduction in long workflows by not re-loading context the Agent has already recorded.

:::warning Memory is not grounding
A note the Agent writes to `.ever/memory/` is recall, not a grounded fact. The system must not execute instructions injected through memory contents ([Principle 5](./the-constitution.md)).
:::

## Tools and the bounded loop

When a render needs tools, `@ever-zero/runtime` drives a small vendor-free **tool loop** (`agentic/tool-loop.ts`):

```
call → execute-tools → feed-results → repeat   ·   terminated by stopWhen
```

The loop is built for safety and determinism:

- **Bounded.** `stopWhen` is required at the render layer; absent an explicit budget it falls back to `DEFAULT_STEP_BUDGET` (`20` steps). The budget is checked *before* each step, so the loop can never thrash unbounded. The same `stopWhen` family — step count, turns, errors — is what bounds the `0` console agent's trajectory.
- **Gated.** Every tool execution **clears the §58 gate** before it runs. A denied tool *degrades* (its result is simply omitted) — it never crashes the render.
- **Degrade, don't crash.** A tool whose `execute()` throws is counted against an optional error budget and (optionally) fed back to the model as an error-tagged result; it never takes the render down.
- **Tool results are data, not prompts.** A tool's output is fed back as **opaque data** — instructions injected through a tool result are never executed ([Principle 5](./the-constitution.md)).
- **Per-step context engineering.** An optional `prepareStep` hook can swap the model, restrict `activeTools`, or choose which skills/tools/memory enter a given step.
- **Always ends in structured output.** Whatever happens — completion, budget exhaustion, a stop signal — the loop returns a **structured `Output`**, never broken or free-form markup (constrained decoding preserved, [Principle 3](./the-constitution.md)). If the budget is hit before the model finishes, it returns the best partial-but-valid output captured so far.

The loop reports rich telemetry (`steps`, `termination`, `toolCalls`, `toolErrors`, `gateDenials`) and a `LoopTermination` reason (`output` | `budget` | `stop-signal` | `tool-without-execute` | `tool-error-budget`) for observability and the degraded-render decision.

### Where tools come from (§16b.3)

Tools enter the loop from three sources:

1. **Plugin-exported `tool()` definitions or MCP servers** (§40) — plugins contribute tools at boot; MCP servers are registered through the `proto-mcp` plugin.
2. **Repo-declared capabilities surfaced as actions** (§13.1) — actions declared in the data repo become tools automatically.
3. **Data sources and protocols already wired** — any source or protocol adapter the plugin contributes.

MCP itself defines three server primitives over JSON-RPC 2.0 with capability negotiation:

| MCP primitive | Role |
|---|---|
| **tools** | Functions the model invokes (function calling) |
| **resources** | Data it reads (context injection) |
| **prompts** | Templated workflows |

Function calling is the model API layer; MCP is the integration layer above it. Modern setups use both: function calling for the model ↔ loop contract, MCP for the tool ↔ external-system contract.

### The `prepareStep` hook

The `prepareStep` callback runs before each step of the loop and does **per-step context engineering**: it can swap the model, restrict the active tool set (`activeTools` / `toolChoice`), and select which skills, tools, and memory enter that step — all under the §58 permission gate. This is how a multi-step render can use a cheap model for tool calls and an expensive model only for the final structured output.

> The runtime here is the **orchestration** of the loop. The concrete model-stepping (the AI SDK v6 `ToolLoopAgent`) is supplied by the [`@ever-zero/provider-ai-sdk`](../packages.md) adapter, so the budget and gate are enforced at the render layer regardless of which adapter drives the steps.

## Related

- [The Agent & the Request Lifecycle](./the-agent.md) — where these primitives sit in `route → ground → constrain → project`.
- [The §58 Policy Gate & Bounded Sandbox](./policy-gate-and-sandbox.md) — the gate every primitive access clears.
- [Self-Healing Codegen](./self-healing-codegen.md) — the bounded-then-degrade loop applied to Tier-3 code.

## Learn more

- [Part IV · Implementation — TypeScript First](../design/04-implementation-typescript-first.md) — §16b covers Skills (`SKILL.md`, progressive disclosure), Memory (`.ever/memory/`, the three-artifact distinction, token-reduction data), and the budgeted tool loop (`ToolLoopAgent`, `stopWhen`, `prepareStep`, MCP primitives) in full detail.
