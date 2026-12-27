# @ever-zero/plugin-runtime-flue

> Status: implemented + guarded (spec 044-plugin-runtime-flue, Phases C–E) — deterministic
> transpile, verbatim copy, constrained AI codegen, the layered eval gate, the in-process
> request-path facet, the cache key + commit marking, the opt-in selection + manifest, the
> `definePlugin` shell, the boot-time `render:setup` stage+validate, the opt-in deploy escalation,
> the reachable-when-enabled channels stub, plus the native-default / sandboxed-build /
> regeneration-cost / no-vendor-leak guards. The host recognizes the `ever.yml` Flue selection
> additively (`apps/cli/src/config/runtime.ts`). The materialization seam is **bound end-to-end**
> (CL-1 resolved): the plugin `provides` a self-contained `MaterializationProviderRef`, so a
> `runtime: flue` boot binds `booted.materialize`; `requestFacet` is lazy so boot never throws
> without an injected engine. How-to docs: `docs/extending/runtime-flue.md` (opt in) and
> `docs/integrations/runtime-flue.md` (reference); quickstart at
> `docs/specs/044-plugin-runtime-flue/quickstart.md`.

**Opt-in integration plugin.** Runs a code-free Ever Zero data repo on
[**Flue**](https://github.com/withastro/flue) — the Astro team's open-source, Apache-2.0
agent-harness framework (`@flue/runtime`, built on `pi-ai`). Ever Zero **integrates** Flue through
its **published packages only** (`@flue/runtime` (+`/node`), the `flue` CLI, optionally
`@flue/sdk`); it never vendors, forks, or imports a Flue internal, and Flue is **never a
default** — the native Ever Zero runtime stays the OSS default (omit `providers.agent: flue`).

A Flue agent IS a TypeScript module, so the integration is **data → Flue-code transpile** via
the 037 generation layer:

- a `MaterializationTarget` (`runtime:flue`) declares the required artifacts
  (`agents/*.ts`, `tools/*.ts`, copied `skills/*/SKILL.md`);
- deterministic templating renders the agent scaffold / model / instructions / sandbox / MCP;
- constrained AI codegen (via the SAME consumed `AgentProvider`) fills declarative tool BODIES;
- skills and user-authored TS tools are copied **verbatim**.

The runtime is provided behind `@ever-zero/core`'s real `AgentRuntimeRef` (035), and the materialization
provider behind the real `MaterializationProviderRef` (037) — it mints **no new token** — and runs
the materialized agent **in-process** via `@flue/runtime` by default (`deploy`/`sdk` opt-in).
Generated TS is born `Untrusted`, cleared only by the eval gate
(typecheck → real `flue build` → golden-before-commit) **then** the policy gate, and cached on
`(target, dataVersion, seed)` in the gitignored `ever.output/flue/**` build cache.

## Selection (`ever.yml`)

```yaml
providers:
  agent: flue
runtime:
  flue:
    mode: in-process # default; deploy | sdk are opt-in
    sandbox: ever # default (node:vm); runtime = Flue's local()
    mcp: ever # default (@ever-zero/plugin-proto-mcp); runtime = Flue's MCP sdk
    commit_generated: false # default cache-only
secrets:
  model: ANTHROPIC_API_KEY # by NAME only
```

The host (`apps/cli`) parses this block into the kernel `DeclarativeSelection` — the kernel never
opens `ever.yml` (Principle 1). `providers.agent: flue` and the top-level `runtime: flue` sugar are
both canonicalized into the kernel's `runtime:` selection layer (CL-4); the recognizer is
additive (`apps/cli/src/config/runtime.ts`) — a config without a Flue selection is unaffected.

## Run modes & boot

- **in-process** (default): the materialized agent runs inside the Node process via `@flue/runtime`.
  At boot, the `render:setup` hook stages the transpiled module set into `ever.output/flue/**` and
  validates it (L1 typecheck + L2 `flue build`) **before serve**, so the request-path facet always
  imports a **gated** entry — a failed build fails closed (`stageAndValidateFlue`).
- **deploy** (opt-in): set `mode: deploy` + a `deployTarget`; the scaffold emits `export const route`
  (Flue's Hono handler) and `escalateToDeploy` reports **honest** provisioning — a missing credential
  (by name) yields a typed `pending` that names the missing key, never a fabricated URL (P11).
- **channels**: Flue Channels (Slack/Teams/Discord/GitHub) are **reachable-when-enabled** — the
  bridge contributes no active channel until the `ChannelProviderRef` seam lands (CL-5).

## Regeneration economics

Generate **once per `dataVersion`, serve forever** (Principle 4). A cosmetic fact edit that does
not change an artifact's content hash is a cache **HIT** — zero model calls, zero re-transpile.
Editing one of N declarative tools bumps only that tool's `dataVersion`, so **exactly one** tool
body regenerates through the AI path; every other artifact stays cache-hot. The deterministic
`createAgent` scaffold never calls a model. (Guarded by `test/regenerate-cost.test.ts`.)

## Boundaries — what this plugin does NOT own

It **consumes** Ever Zero's seams; it never reimplements them:

- **the runtime seam (035)** — `@ever-zero/core` mints `AgentRuntimeRef` (id `@ever-zero/core:agent-runtime`);
  this plugin merely *provides* against it, exactly as `@ever-zero/runtime-native` does. It mints **no
  new token**.
- **the generation / materialization engine (037)** — the plugin `provides` a **self-contained**
  `MaterializationProviderRef` (the deterministic-materialize-provider precedent) supplying the Flue *specifics*
  (the deterministic renderer, the field maps, the AI codegen tool, verbatim copy); the eval gate,
  policy gate, and cache wrap **around** it (render:setup / the engine), never reimplemented here.
  The kernel threads the resolved default `AgentProvider` onto the provider factory ctx for the AI path.
- **layout recognition (036)** — fact locations come from the resolved layout; the plugin never
  re-resolves layout.
- **the policy gate (016)** — only the policy gate clears the `Untrusted` brand; the eval gate
  mints **no** trust. The plugin introduces no trust-minting path.
- **native channels** — Flue Channels are *reachable-when-enabled* only; no active channel until
  the `ChannelProviderRef` seam lands (CL-5).

The **native runtime is the default**; selecting Flue requires no edit to any `@ever-zero/*` package
(the host's additive `runtime.flue` recognizer aside). With no Flue token selected, the plugin
contributes nothing and no `@flue/*` package is pulled (guarded by `test/native-default.test.ts`
and `test/no-vendor-leak.test.ts`).

## Docs

- **Opt in (how-to):** `docs/extending/runtime-flue.md`
- **Integration reference:** `docs/integrations/runtime-flue.md`
- **Quickstart:** `docs/specs/044-plugin-runtime-flue/quickstart.md`
- **Spec:** `docs/specs/044-plugin-runtime-flue/`
