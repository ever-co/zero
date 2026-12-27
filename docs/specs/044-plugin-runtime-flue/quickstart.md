# Quickstart: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`)

**Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/ · **Repo**: ever

> A short, **creds-free** walkthrough of integrating **Flue** — the Astro team's open-source,
> **Apache-2.0** agent-harness framework (`withastro/flue`, `@flue/runtime`, built on `pi-ai`)
> — as an Ever Zero runtime. A Flue agent is a TypeScript module (`createAgent`), so the integration
> is **data → Flue-code transpile** via the generation layer (feature 037): deterministic for
> the agent/skills/model/MCP/sandbox, AI-codegen for tool *bodies*, skills (`SKILL.md`) copied
> verbatim. The materialized agent runs **in-process** via `@flue/runtime` by default. This is
> a dedicated integration plugin, so Flue is named here; Flue is consumed only through its
> **published packages** and is **opt-in** — a plain Ever Zero project never pulls it. Everything
> below runs without credentials (the generation AI path uses Ever Zero's deterministic offline
> decode; the live model/deploy legs are env-gated and clearly marked).

## 0. The one idea

You write **facts** (`ever.yml`, `tools/*.yaml`, `SKILL.md`). When you select the Flue runtime,
Ever Zero **materializes** a Flue project from those facts — `agents/*.ts` + `tools/*.ts`, with your
skills copied verbatim — eval-gates it with Flue's own `flue build`, caches it, and runs it
in-process. You never hand-write or edit the generated Flue code; you edit facts and let Ever Zero
regenerate. Select native (the default) and none of this happens.

DIAGRAM: facts => providers.agent: flue => materialize (det/ai/copy) => flue build gate => cache => run in-process

## 1. Install the plugin (opt-in) and confirm the native default still wins

A fresh Ever Zero project runs on the **native** runtime with no Flue dependency. Adding the plugin
does nothing until you select it.

```bash
0 add @ever-zero/plugin-runtime-flue     # installs the plugin under least privilege (P9)
0 providers list                    # native runtime is still the active agent runtime
```

CALLOUT[key] Selection, not installation, engages Flue :: Installing the package only makes the
`flue` token *available*. The Flue runtime binds **only** when `providers.agent: flue` is set
**and** the plugin is present — exactly one runtime wins per environment, resolved once at boot.
Omit the selection and the project is the OSS-default, code-free native path.

## 2. A code-free data repo

The repo holds **facts only** — no `.ts`, no `package.json`. One declarative tool fact and one
portable skill:

```
acme-support/
  ever.yml                       # selection + options (below)
  tools/
    search.yaml                  # a declarative tool fact (schema, NO implementation)
  .ever/
    instructions.md              # identity / standing guidance (a fact)
    skills/
      triage/SKILL.md            # a portable skill (Agent-Skills format — same as Flue's)
```

```yaml
# tools/search.yaml — a fact: the tool's contract, not its code.
name: search
description: Search the support knowledge base for an answer.
input:
  query: { type: string, description: the user question }
output:
  hits: { type: array, items: { type: string } }
```

## 3. Select the Flue runtime in `ever.yml`

One switch turns on the integration. Every other key is optional with a sane default; the model
credential is referenced **by name** (Principle 9).

```yaml
# ever.yml — opt in to the Flue runtime. OSS defaults; secrets by name.
providers:
  agent: flue                    # ← the only required line to engage Flue

runtime:
  flue:
    mode: in-process             # in-process (DEFAULT) | deploy | sdk
    sandbox: ever                # ever (DEFAULT, node:vm) | runtime (Flue's local())
    commit_generated: false      # cache-only by default; nothing enters git
  codegen:
    outDir: .ever-build          # gitignored build-cache dir for generated Flue .ts

materialize:
  seed: 7                        # pin for reproducible AI tool-body generation

secrets:
  model: ANTHROPIC_API_KEY       # by NAME only; never the value (pi-ai routes via this)
```

## 4. Materialize the Flue project from facts

`0 build` runs the generation pipeline for the `runtime:flue` target. The trace shows the
per-artifact dispatch — most artifacts are deterministic or copied; only the tool *body* takes
the AI path (creds-free here via offline decode):

```bash
0 build
```

```text
[flue] target=runtime:flue artifacts=3   mode=in-process  sandbox=ever
[flue] agents/support.ts        -> deterministic (createAgent template)     bytes-stable
[flue] tools/search.ts          -> ai (AgentProviderRef.generate, offline)  seed=7
[flue]   ground=tools/search.yaml(schema)+instructions  constrain=typed-tool  Output=Untrusted
[flue] skills/triage/SKILL.md   -> copy (Agent-Skills, verbatim)            zero-translation
[flue] eval-gate: typecheck ok · flue build ok                              status=Trusted
[flue] cache put (runtime:flue, dataVersion d41…, seed 7)
[flue] -> wrote 3 artifacts to .ever-build/flue/ (gitignored build cache)
```

The generated Flue agent module is exactly what you would have hand-written — produced from
facts:

```ts
// .ever-build/flue/agents/support.ts  — GENERATED build artifact (do not edit; edit facts)
import { createAgent, type AgentRouteHandler } from '@flue/runtime';
import { local } from '@flue/runtime/node';
import triage from '../skills/triage/SKILL.md' with { type: 'skill' };
import * as searchTools from '../tools/search.ts';

const instructions = `…assembled from .ever/instructions.md…`;

export default createAgent(() => ({
  model: 'anthropic/claude-sonnet-4-6',   // from ever.yml agent.model (deterministic)
  tools: [...searchTools],                 // from tools/search.yaml (signature det; body ai)
  skills: [triage],                        // copied verbatim from .ever/skills/triage/SKILL.md
  sandbox: local(),                        // sandbox: ever bridges to node:vm; here Flue's local()
  instructions,
}));
```

`git status` shows **nothing new** — the data repo is untouched; the Flue code lives in the
gitignored `.ever-build/`.

## 5. Run the agent in-process

The default `in-process` mode loads the materialized module via `@flue/runtime` and answers
through the same request path the native runtime uses. Output is born `Untrusted` and clears the
policy gate before it is projected.

```bash
0 dev
0 why /support                  # explains the rendered response (the existing branch)
```

```text
[flue] runtime=in-process  handle.kind=in-process   (no foreign service to supervise)
[flue] run -> Output(Untrusted) -> policy gate -> projected
```

CALLOUT[pro] Generate once per dataVersion, serve forever :: Re-run `0 build` with no fact
change and every artifact is a cache **HIT** — no `flue build`, no model call. AI tool-body
codegen is paid **once** per `(runtime:flue, dataVersion, seed)`, identical economics to a page
rendered once and cached (Principle 4).

## 6. Edit one fact — regenerate exactly one module

Add an input to the tool fact; only `tools/search.ts`'s `dataVersion` moves, so only it
regenerates. The `createAgent` entry and the copied skill stay cache-hot.

```yaml
# tools/search.yaml
input:
  query: { type: string, description: the user question }
  limit: { type: number, description: max results }   # changed
```

```bash
0 build
```

```text
[flue] agents/support.ts        -> cache HIT   (unaffected)
[flue] tools/search.ts          -> MISS → ai regenerate  seed=7  (its dataVersion moved)
[flue]   eval-gate: typecheck ok · flue build ok          status=Trusted
[flue] skills/triage/SKILL.md   -> cache HIT   (unaffected)
[flue] -> 1 regenerated, 2 served from cache
```

## 7. Bring your own Flue code — it is never overwritten

If you drop a real `tools/search.ts` into the materialized tree's source slot, Ever Zero uses
**yours** and generates nothing for it. The manifest is a **gap list, not a clobber list**:

```text
[flue] tools/search.ts          -> user-authored (no @ever-generated banner) → used as-is
[flue] -> generation fills only gaps; your file is off-limits
```

## 8. Honest seams — what is creds-free vs env-gated

| Leg | Creds-free? | Behavior without creds |
|---|---|---|
| materialize (gather → deterministic generate → copy skills → typecheck) | **yes** | runs fully |
| AI tool-body generation | **yes** (offline decode) | deterministic offline plan; honors the typed `outputSchema` boundary |
| `flue build` eval-gate (L2) | **yes** | Flue's own validator runs locally |
| in-process run (`mode: in-process`) | **yes** | runs via `@flue/runtime` with offline decode |
| live model calls / real AI codegen | no | needs `secrets.model`; until then the offline path answers |
| `mode: deploy` | no | returns `provisioning: { status: "pending", reason: "creds-missing", missing: [...] }` — **never a fabricated URL** |
| `mode: sdk` | no | `pending` until a real deployed base URL is provided |

CALLOUT[con] No fabricated URLs or results :: A `provisioned` deploy URL is reported **only**
from a real post-deploy value; an unprovisioned `deploy`/`sdk` call reports a typed `pending`
status naming the missing key. This is the same honesty discipline as `@ever-zero/deploy-vercel`
(Principle 11).

## 9. (Optional) commit the generated Flue project for review

`commit_generated: true` writes the Flue `.ts` into the tree as a **clearly-marked generated
artifact**, reviewable in a PR like a lockfile — and earns the stronger gate (a golden eval on
top of typecheck + `flue build`). It is never the source of truth; the next fact change
regenerates it.

```yaml
# ever.yml
runtime:
  flue:
    commit_generated: true       # now requires golden eval before the commit lands
```

```ts
// .ever-build/flue/tools/search.ts → committed with a provenance banner:
// @ever-generated target=runtime:flue artifact=tools/search.ts
// @ever-provenance dataVersion=d41… seed=7 path=ai generator=model:…  status=Trusted
// @ever-source tools/search.yaml, .ever/instructions.md
// DO NOT EDIT — regenerated from facts on dataVersion change (0 why tools/search.ts).
```

## 10. Verify it (creds-free)

```bash
pnpm --filter @ever-zero/plugin-runtime-flue build
pnpm --filter @ever-zero/plugin-runtime-flue typecheck
pnpm --filter @ever-zero/plugin-runtime-flue test     # gather → materialize (offline) → flue build → cache → in-process run
```

A passing run proves the integration operationally with **no credentials**: a code-free repo
materialized a valid Flue project (it passed Flue's own `flue build`), ran it in-process,
regenerated exactly one module on a fact edit, left a user-authored file untouched, and entered
git not at all (cache-only default). The live model and `deploy`/`sdk` legs are `skipIf`-gated
and skip cleanly on a fresh checkout.

## 11. What you needed and did not need

| You needed | You did NOT need |
|---|---|
| `providers.agent: flue` + optional `runtime.flue` block | any `.ts` in the data repo (code is never required) |
| declarative facts (`tools/*.yaml`, instructions, `SKILL.md`) | a model key for the test path (creds-free offline decode) |
| `0 add` / `0 build` / `0 dev` / `0 why` | to hand-write or edit any generated Flue file |
| (optional) `secrets.model` for live runs | to commit anything (cache-only by default) |
| (optional) deploy creds for `mode: deploy` | to run or supervise a foreign Flue HTTP service (in-process by default) |
