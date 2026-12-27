# Quickstart: Runtime provider — Eve (`@ever-zero/plugin-runtime-eve`)

**Spec**: ./spec.md · **Contracts**: ./contracts/ · **Repo**: ever

> A short, mostly **creds-free** walkthrough of running a code-free Ever Zero data repo on **Eve**
> (Vercel's open-source, Apache-2.0 durable-agent framework) via the OPT-IN plugin
> `@ever-zero/plugin-runtime-eve`. You will (1) confirm the native runtime is the default, (2) opt
> into Eve with one `ever.yml` token, (3) see how Ever Zero *materializes* Eve's `agent/` tree from
> your facts (no code committed) and *drives a running Eve service* through Eve's public
> `eve/client` surface, and (4) inspect the build output offline. Only the final "actually serve
> a turn" step needs a model credential, and it is clearly marked optional. Ever Zero INTEGRATES Eve
> via its public surface only (`eve` / `eve/client` + `/eve/v1`); it never vendors or forks Eve.

---

## 0. Prerequisites

- An Ever Zero project (or scaffold one: `0 init`). Node >= 24, pnpm.
- For the creds-free steps (1–4): nothing else. The native runtime needs no key and no code.
- For the optional serve step (6): the Eve plugin installed, plus a model credential by name.

---

## 1. The native runtime is the default (Eve is never assumed)

With no `providers.agent`, the native Ever Zero runtime resolves — fully OSS, code-free, creds-free.
Installing the Eve plugin later does **not** change this; Eve only engages when you select it.

```yaml
# ever.yml — native runtime; nothing Eve-specific is required.
brand:
  voice: concise, candid
```

```bash
0 check            # lists resolved providers; with no providers.agent -> the native runtime
0 providers list   # (proposed verb) shows available runtimes + which is selected
```

> **OSS-only default.** Eve is a Vercel-ecosystem framework, so it can only ever be an opt-in —
> never a default. Omit the token and you stay on the native OSS runtime.

---

## 2. Opt into Eve with one token (the entire user-facing switch)

Add the Eve runtime token to `providers.agent`. The token is matched in three forms
(`@ever-zero/plugin-runtime-eve` / `ever-plugin-runtime-eve` / `eve`). Your data repo stays
**code-free facts** — Eve's `agent/*.ts` is generated as a build artifact, never committed unless
you opt in.

```yaml
# ever.yml — opt into the Eve runtime (native remains the default otherwise).
providers:
  agent: "@ever-zero/plugin-runtime-eve"   # or "ever-plugin-runtime-eve" / "eve"
runtime:
  eve:
    mode: subprocess        # DEFAULT: the plugin runs `eve build` + `eve start` and supervises it
    sandbox: just-bash      # OSS default; docker/microsandbox opt-in; vercel opt-in only
    commit_generated: false # the agent/ tree stays in the gitignored build cache (P1)
```

Changing the one `providers.agent` line is the whole switch. Remove it and you are back on the
native runtime. Selecting Eve never moves or rewrites a file in your data repo.

> **`subprocess` vs `attach`.** Leave `mode: subprocess` for a self-contained local run. To drive
> an already-running (hosted/shared) Eve instead, set the `EVE_BASE_URL` secret — attach mode is
> then selected implicitly (step 6).

---

## 3. The facts that get materialized into Eve's `agent/` tree

You author **facts**, not code. The plugin registers an Eve materialization target; the
generation layer (037) compiles those facts into exactly the `agent/` slots Eve's compiler
expects. A minimal code-free repo:

```
my-site/
  ever.yml
  .ever/
    instructions.md           # -> agent/instructions.md   (deterministic)
    skills/
      triage/SKILL.md         # -> agent/skills/triage/SKILL.md (copied VERBATIM)
  tools/
    search.yaml               # -> agent/tools/search.ts   (AI-codegen to typed TS)
```

```yaml
# tools/search.yaml — a declarative tool fact (no TypeScript).
name: search
description: Search the product catalog and return matching items.
input:
  query: { type: string, description: What to search for }
output:
  items: { type: array, description: Matching catalog items }
```

What Ever Zero generates from this (build artifacts only, cached outside `.ever/`):

| Your fact | Materialized Eve artifact | How |
|---|---|---|
| `.ever/instructions.md` (+ recognized `SOUL.md`/`RULES.md`) | `agent/instructions.md` | deterministic |
| `ever.yml` model/runtime | `agent/agent.ts` (`defineAgent`) | deterministic |
| `tools/search.yaml` | `agent/tools/search.ts` (`defineTool`) | AI-codegen → typed TS |
| `.ever/skills/triage/SKILL.md` | `agent/skills/triage/SKILL.md` | **verbatim copy** (zero-translation) |

> **The HARD RULE holds.** Code is never *required*: the generated `agent/` tree is a build
> artifact (P1), born `Untrusted`, eval-gated by **typecheck + `eve info`**, and cached by
> `(target, dataVersion, seed)`. If you bring your own `agent/tools/search.ts`, Ever Zero uses yours
> and generates only what is missing.

---

## 4. Build + validate offline (no service started, no creds)

Materialize and eval-gate the Eve tree without standing up any service or touching a credential.
This runs the generation pipeline and Eve's own validator over the generated tree.

```bash
0 build            # materializes the agent/ tree, runs typecheck + `eve info`, caches the result
0 why agent/tools/search.ts   # (proposed) provenance: target, strategy (ai), seed, gate verdict
```

What this proves, all offline:

- the `agent/` tree is generated into the gitignored build cache (never `.ever/`, never the repo);
- `agent/tools/search.ts` passes **typecheck + `eve info`** (the eval gate) before any run;
- `agent/skills/triage/SKILL.md` is byte-for-byte your `SKILL.md` (no translation);
- the result is born `Untrusted` and would have to clear the policy gate before backing a render;
- with the Eve token removed, none of this runs — the native path is unchanged.

> Re-run `0 build` after editing a fact: only the artifact whose facts changed is regenerated
> (cache keyed per artifact by `dataVersion`); everything else stays a cache hit.

---

## 5. How a request is served (the shape, for understanding)

On a cache **miss**, the plugin opens a `ClientSession` against the running Eve service and drives
**one Eve turn** over `/eve/v1`, mapping Eve's NDJSON event stream to Ever Zero `Delta`s and the final
plan to an `Untrusted<Output>` that the policy gate must clear. The hot path is cache-first, so
most renders never start a turn.

```ts
// Illustrative — the v1 provider drives a RUNNING Eve service via the official eve/client.
import { Client } from "eve/client";   // Eve's PUBLIC client — never a hand-rolled HTTP call

// (inside createEveAgentProvider, simplified)
const client = new Client({ baseUrl: svc.baseUrl, headers: svc.authHeaders() });
const session = await client.createSession({ message: intent, context: grounding });
for await (const event of session.stream({ signal })) {
  // map Eve events -> Ever Zero Delta (partial | tool-call | final); brand the final Untrusted<>
}
```

One Ever Zero render request → one Eve turn (cache-first). Durable sessions, multi-turn, and parked
work (HITL, interactive OAuth) are reserved for the channel + schedule paths, not the render path.

---

## 6. (Optional, creds-touching) Actually serve — supervise or attach

This is the only step that needs a credential. Reference every secret **by name**; the value
lives in your env / host secret store, never in `ever.yml`.

### 6a. Subprocess (default, self-host)

Use the `@ever-zero/plugin-runtime-eve` package in the source workspace. Build the workspace
from its root with `pnpm install` and `pnpm build` before configuring the local runtime.

```yaml
# ever.yml
providers:
  agent: "@ever-zero/plugin-runtime-eve"
runtime:
  eve: { mode: subprocess, sandbox: just-bash }
secrets:
  model: AI_GATEWAY_API_KEY          # NAME only; value in your env
  route_auth: EVE_ROUTE_AUTH_TOKEN   # the /eve/v1 route-auth bearer, by name
```

```bash
export AI_GATEWAY_API_KEY=...        # or your host's secret store
export EVE_ROUTE_AUTH_TOKEN=...
0 dev                                # materializes, runs `eve build` + `eve start`, health-checks
                                     # /eve/v1, then serves cache-first; provisions .workflow-data
```

The plugin provisions the self-host substrate: a durable workflow store (`.workflow-data`), the
OSS `just-bash` sandbox, the model credential (by name), and route-auth (by name). The model
never sees secrets.

### 6b. Attach to a running/hosted Eve (opt-in)

Set `EVE_BASE_URL` and the plugin attaches instead of spawning — same `run` path, no supervision.

```yaml
# ever.yml
providers:
  agent: "eve"
runtime:
  eve: { mode: attach }
secrets:
  eve_base_url: EVE_BASE_URL         # the remote /eve/v1 origin, by name
  model: AI_GATEWAY_API_KEY
```

```bash
export EVE_BASE_URL=https://eve.internal.example.com
export AI_GATEWAY_API_KEY=...
0 dev                                # connects eve/client to EVE_BASE_URL; supervises nothing
```

> If you select the Eve token but the plugin is not installed, resolution fails with a clear
> error — never a silent fallback to a different (possibly commercial) engine.

---

## 7. What you proved

| Step | Demonstrated | Invariant |
|---|---|---|
| 1 | the native runtime is the default; Eve is never assumed | INV-5, OSS-only default |
| 2 | one `ever.yml` token opts into Eve; the data repo stays code-free | FR-001, FR-013 |
| 3 | facts → Eve's `agent/` tree; `SKILL.md` verbatim; YAML tool → typed TS | FR-005, FR-006 |
| 4 | the tree is a build artifact, eval-gated by typecheck + `eve info`, cached per artifact | INV-1, INV-3, INV-9 |
| 5 | one render request → one Eve turn over `eve/client`; final is `Untrusted` until gated | INV-2, INV-4 |
| 6 | serving is one install + one token + named secrets; subprocess or attach | FR-002, P9 |

Eve is an external OSS framework Ever Zero **integrates** as one opt-in runtime — driven only through
its public `eve/client` surface, materialized from facts, never vendored, never a default.
