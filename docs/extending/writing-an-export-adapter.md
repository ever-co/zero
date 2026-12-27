---
title: "Writing an export adapter"
sidebar_position: 51
description: "How to implement an export adapter — a deterministic materialization target that projects an Ever Zero agent's facts into an external framework's artifact, with honest published fidelity."
---

# Writing an export adapter

An **export adapter** materializes an Ever Zero agent for an external framework. Given the same
facts that render your agent's HTML for people and Markdown/JSON for agents, an adapter
projects those facts into **one external framework's own artifact** — a single instruction
or config file, a typed tool module, an agent scaffold — so you can take an Ever Zero-defined
agent into a tool you already use. It is a **one-way export**, never a runtime and never a
round-trip importer.

This page is the how-to for implementing one. The authoritative contracts and acceptance
criteria live in the spec dir `docs/specs/046-export-adapters/`; the engine an adapter
plugs into is specified in `docs/specs/037-generation-layer/`; the author-facing verb is
specified in `docs/specs/042-cli-agent-verbs/`.

:::note Status
The export-adapter family, the materialization seam it registers against, and the
`0 export` verb are **shipped** — spec `046-export-adapters` is marked **Implemented** in
`docs/specs/README.md`. Eight adapters ship under `packages/plugins/export-*`
(`export-claude-code`, `export-codex`, `export-copilot`, `export-crewai`, `export-cursor`,
`export-gemini`, `export-github`, `export-openai`), alongside the `export-core` toolkit
(which mints the accumulating `ExportAdapterRef` registry) and the `export-adapters`
overview package. The `0 export <target>` verb is an implemented oclif command
(`apps/cli/src/commands/export.ts`). The framing rule still holds: an exported artifact is
a build artifact, never a fact, and code is never required.
:::

## The one idea: an adapter is the deterministic special case of materialization

An export adapter is **not a new subsystem**. It is the **deterministic special case of the
materialization layer** (`MaterializationProviderRef`, spec `037`): the one native engine
that compiles a code-free repo of facts into whatever a selected target requires, reusing
Ever Zero's web-render discipline — gather → generate → eval-gate → cache → materialize.

An adapter therefore **owns very little**. The engine owns the pipeline, the cache, the
eval-gate, the commit policy, and the provenance record. An adapter contributes only:

- its target's **required-artifacts manifest** (which files the target needs, and the
  default strategy for each);
- the **deterministic templates** for the elements that map 1:1 from a fact;
- the **constrained shape/prompt** for the elements the engine must AI-generate;
- its **target validator wiring** (how the engine runs the target's own validator, or an
  honest declaration that the target has none);
- its **honest fidelity map**.

CALLOUT[key] One engine, many targets :: You do not write a code generator, a cache, or a
gate. You declare a manifest, supply templates, name a validator, and publish honest
fidelity — and `037` runs everything else. The biggest mistake an adapter author can make
is re-implementing the engine inside the adapter ("the two-engines trap"). Delegate.

## Where it fits

```text
0 export <target>            # the author-facing verb (042)
   └─ resolve the adapter    # one registered MaterializationProvider per target name
        └─ 037 pipeline:     select → gather → generate → eval-gate → cache → materialize
             ▲ the adapter contributes: manifest · templates · constrained shape ·
               validator wiring · fidelity   (everything else is the engine's)
```

The adapter implements a `MaterializationTarget` (037) and registers it as a provider; the
`0 export <target>` verb (042) resolves a target name to the registered adapter and drives
the engine. An adapter adds **no CLI surface** and **no engine of its own**.

## The contract you implement

An export adapter is a `MaterializationTarget` with a small number of export-specific
additions. The shapes below are **illustrative** — the authoritative versions live in
`docs/specs/046-export-adapters/contracts/export-adapters.ts` (which references, but does
not redefine, the `037` types `MaterializationTarget`, `ArtifactManifest`, `FidelityMap`,
`Untrusted<T>`, and friends).

```ts
// Illustrative — see docs/specs/046-export-adapters/contracts/export-adapters.ts
interface ExportAdapter extends MaterializationTarget {
  readonly id: ExportTarget;          // the target name; also the 0-export <target> arg
  readonly info: ExportAdapterInfo;   // label, license, shape, declared fidelity

  // STEP 1 (037) — PURE over the read-only TargetContext: declare WHICH artifacts the
  // target needs and the a-priori strategy per artifact. Reads recognized-concept
  // presence/shape only — never fact bytes. Every path lands OUTSIDE the data repo.
  declareManifest(ctx: TargetContext): ArtifactManifest;

  // STEP 4 (037, L2) — OPTIONAL: run the target's OWN validator via its PUBLIC surface
  // only. Absent => the engine falls back to L1 typecheck/schema-validate + policy gate.
  validate?(built: readonly BuiltArtifact[], ctx: TargetContext): Promise<ValidationReport>;

  // The HONEST per-run fidelity for THIS agent's elements; becomes the report's FidelityMap.
  fidelityFor(ctx: TargetContext): FidelityMap;
}
```

The adapter has **no** `generate`, `cache`, `gate`, or `commit` method — those are the
engine's. It declares what is needed, optionally validates with the target's own tooling,
and tells the truth about fidelity.

### Per-artifact strategy

For each artifact in the manifest, the adapter picks one of three strategies. This is the
keystone split of the materialization layer; the adapter only *chooses* per artifact and
supplies the template or the constrained shape — the engine *executes* the choice.

| Strategy | Use when | Model call? | Determinism |
|---|---|---|---|
| `deterministic` | a 1:1 fact→artifact map exists (identity/instructions, model selection, sandbox choice, a tool that already carries a concrete implementation, a scaffold) | no | byte-for-byte by construction |
| `ai` | no 1:1 map — a declarative `tools/*.yaml` or a tool **learned in the `0` CLI chat** that the target needs as a typed/code module | yes | pinned by `(target, dataVersion, seed)`, eval-gated |
| `copy` | an Agent-Skills `SKILL.md` and the target uses the same format | no | byte-for-byte, zero translation |

CALLOUT[pro] Prefer deterministic; AI is the exception :: Reach for `deterministic`
wherever a clean mapping exists — it is reproducible and needs no credentials. Use `ai`
only for the genuine gaps (the canonical case is a tool expressed as data becoming a typed
module). Copy Agent-Skills verbatim; never AI-touch or reshape a skill the target can carry
as-is — that is the single largest free interop win.

## Honest fidelity is the keystone obligation

Complete interop between agent frameworks is impossible, so **honesty about loss is the
contract**. Every adapter publishes a **fidelity map** over a fixed ten-element catalog, and
every export emits a **per-run fidelity report** that names what was carried, downgraded, or
dropped — and why.

The fixed elements (`AGENT_ELEMENTS`, spec `046`) are:

| Element | Typical fidelity notes |
|---|---|
| identity / instructions | almost always expressible somewhere |
| tools | full where the target has tools; the body may need the `ai` path |
| skills | `full` by **copy** where the target shares the Agent-Skills format |
| sub-agents | **commonly lossy** — frequently `partial` or `absent` |
| memory | depends on whether the target has a persistent-state convention |
| hooks | **commonly lossy** — frequently `absent` (the most-dropped element) |
| workflows | depends on whether the target expresses declarative steps |
| channels | usually `absent` — an export is not a runtime |
| sandbox | depends on whether the target selects an execution environment |
| model | model selection / constraints |

Each element is graded **`full` / `partial` / `absent`**, and a one-line truthful reason is
**required** for every `partial` and `absent`. The published `info.fidelity` is the
adapter's static declaration; `fidelityFor(ctx)` may **sharpen** a grade (e.g. downgrade
`full` to `partial`/`absent`) for an element this specific agent actually uses that the
target cannot carry. The two must stay consistent.

CALLOUT[risk] Never fake a capability :: An unexpressible element MUST be reported as such —
never silently dropped, never silently approximated as if lossless, never invented as a
construct the target lacks (Principle 5). Sub-agents and hooks are the two you will most
often have to grade down; grade them honestly and the report will say so out loud.

## The rules every adapter must hold

These follow from the Constitution and the standing engineering rules. They are not optional
polish — they are what makes an export safe and reviewable.

- **Opt-in, never a default (Principle 8 / OSS-only).** Installing an export package changes
  nothing about the native path. With no target named, no adapter loads and the engine is
  never entered. The native runtime stays the default.
- **One-way only (FR-004).** An adapter materializes Ever Zero facts *into* a target's artifact.
  It never reads a foreign artifact back into the repo — importing is a separate concern
  (layout recognition / migration, spec `036`).
- **Born `Untrusted`, two gates, no shortcut (Principle 6).** Every artifact — deterministic,
  AI, or copied — rides out `Untrusted` and clears the engine's **eval-gate** (L1 typecheck
  / schema-validate always; **L2 the target's own validator where one exists**, else
  L1/schema-only, reported honestly; L3 golden eval before a commit) **and** the **policy
  gate** before it is written, committed, or run. There is no "trusted because it was a
  deterministic template" exemption.
- **Output is a build artifact, never a fact (Principle 1).** Materialized artifacts go to
  the engine's gitignored build cache by default, or — with `commit: true` — a clearly
  marked, regenerable generated file (reviewable like a lockfile, never the source of truth).
  An adapter **must never** write into `.ever/`.
- **Secrets by name only (Principle 9).** A credential a target's artifact references is
  named, never inlined into the exported artifact; a blank/whitespace secret is treated as
  **absent** (reported), never written as an empty value. A pure local export needs no
  credentials.
- **Public surface only; no fork (modularity-first).** Integrate the target through its
  **public, documented conventions or official tooling** — its file layout, manifest schema,
  prompt/skill format, or published CLI/SDK. Never vendor, fork, copy, or derive from the
  framework's source. **No external-framework type may cross `@ever-zero/core`'s seams** — keep
  every target specific inside your own package.
- **Additive (Workspace RULES).** Adding (or removing) an adapter must never require touching
  `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or another plugin.

## Implementing one, step by step

The recommended shape mirrors the planned package layout in
`docs/specs/046-export-adapters/plan.md`. A shared toolkit (`@ever-zero/export-core`, proposed)
holds the cross-adapter helpers — the fidelity types + reporter, the manifest/artifact
builders, the secrets-by-name embed guard, and a base skeleton that delegates to `037` — so
each adapter stays thin.

1. **Scaffold the package.** Create `packages/plugins/export-<target>/` as an opt-in plugin
   beside the existing plugins. Depend on `@ever-zero/core`, `@ever-zero/plugin`, `@ever-zero/runtime` (the
   engine surface), `@ever-zero/export-core` (the shared toolkit), and **your target's public
   tooling/schemas only** — never on another export package, never on the core being aware of
   you. Publish `restricted`.

2. **Declare the manifest.** Implement `declareManifest(ctx)` as a **pure** function over the
   read-only `TargetContext`: list the artifacts the target needs (most adapters are
   dominated by one framework-prompt file, plus a `skill-copy` per portable skill and, for a
   code target, tool/agent modules), and the a-priori strategy per artifact. Every path is
   target-relative and lands **outside** the data repo.

3. **Supply templates and constrained shapes.** Write deterministic templates for the 1:1
   elements; supply the constrained prompt/shape for the non-1:1 elements that `037` will
   AI-generate; mark Agent-Skills entries `copy`. Decide per artifact — do not generate what
   you can template, and do not template what genuinely needs the `ai` path.

4. **Wire the validator (or declare its absence).** If the target ships a validator/build/lint
   command, implement `validate(built, ctx)` to invoke it through the target's **public
   surface** so the engine's L2 layer can run it. If the target is a prose/config-only target
   with no machine validator, **declare your eval-gate floor as L1/schema-only** and say so —
   never claim an L2 validator you do not have.

5. **Publish honest fidelity.** Fill `info.fidelity` with a grade and a reason for every one
   of the ten elements, and implement `fidelityFor(ctx)` to sharpen grades for the current
   agent. Use `@ever-zero/export-core`'s reporter so the per-run report is consistent across
   adapters.

6. **Register the plugin.** Register your single-adapter registry against the accumulating
   `ExportAdapterRef` (minted in `@ever-zero/export-core`) — export adapters *accumulate* into the
   shared `ever.export` registry, distinct from the kernel's single-winner
   `MaterializationProviderRef`. Declare your least-privilege `needs` manifest in the
   package's `package.json` `ever` block (the output dir you write, and — only for an opt-in
   publish leg — any by-name secret or network host); `needs` is manifest data, not a
   `definePlugin` field.

   ```ts
   // Register against the accumulating ExportAdapterRef; selected by target name (042).
   import { definePlugin } from "@ever-zero/plugin";
   import { ExportAdapterRef } from "@ever-zero/export-core";

   export default definePlugin({
     name: "@ever-zero/export-<target>",
     provides: [{ ref: ExportAdapterRef, impl: myExportRegistry }],
   });
   ```

   ```jsonc
   // package.json — the least-privilege needs manifest lives here, not in definePlugin.
   {
     "ever": {
       "needs": { "filesystem": ["./build"] } // network/secrets only for an opt-in publish leg
     }
   }
   ```

7. **Test it for real.** A **creds-free** path must exercise a real deterministic export of a
   fixture agent, validated against the target's public schema/format (and the target's own
   validator where it runs offline), plus the emitted fidelity report — all green with no
   credentials. The `ai` path is exercised with a scripted **offline `AgentProvider`** (no
   model key). A **cred-gated** suite may drive a live validator/tooling when discoverable and
   must skip cleanly otherwise. REAL-tested, not mock-only.

## Selecting and configuring it in `ever.yml`

Selection is **declarative** and optional. `0 export <target>` works from an installed
adapter with zero config; an optional `export:` block tunes it. Secrets are **names** only.

```yaml
# proposed — illustrative. Export adapters are OPT-IN; omitting `export:` changes
# nothing about the default code-free path.
export:
  default: <target>          # optional default for a bare `0 export`
  <target>:
    outDir: "ever.output/export"   # ALWAYS outside .ever/; a path under .ever/ is rejected
    commit: false                  # cache-only by default; true -> a marked generated artifact
    seed: 7                        # part of the cache key (target, dataVersion, seed)
    # publish: true                # opt-in leg only; `0 export` itself never publishes
    secrets:                       # NAMES only, used only by the opt-in publish leg
      apiKey: PROVIDER_API_KEY
```

```bash
# Run an export (one-way), driven through the engine.
0 export <target>            # deterministic where possible; AI only where needed
0 export <unknown-target>    # -> a typed, actionable unrecognized-target error
```

An unrecognized or out-of-scope target fails with a **clear, typed error** that names the
available targets — never a silent substitution or a fallback to a commercial dependency.

## What an adapter deliberately does *not* do

These are boundaries by design, not gaps. Each is owned elsewhere:

| Concern | Owned by |
|---|---|
| The generation engine, cache, eval-gate, commit policy, provenance | the materialization layer (`docs/specs/037-generation-layer/`) |
| The `0 export <target>` verb and its human + machine-readable reporting | the CLI agent verbs (`docs/specs/042-cli-agent-verbs/`) |
| **Importing** an external definition *into* Ever Zero (round-trip) | layout recognition / migration (`docs/specs/036-agent-layout-recognition/`) |
| **Running** an agent on a guest runtime | the runtime-provider plugins (`docs/specs/043-plugin-runtime-eve/`, and the in-process harness runtime) |
| The policy gate and sandbox internals | the policy gate / sandbox features |

An export produces a one-way artifact and stops — it does not run, plan, or orchestrate the
agent (Principle 12). A runtime *runs* an agent; an export *materializes* a portable copy.

## Shipped export adapters

The framework ships a family of opt-in `@ever-zero/export-*` packages — these are **integration
plugins**, so their package names, docs, and READMEs name the external frameworks they export
to (the same precedent as the deploy integrations). Browse the family overview and the
per-target READMEs under `packages/plugins/export-adapters/` and the sibling
`packages/plugins/export-*` packages; the contract and the in-scope target set are specified
in `docs/specs/046-export-adapters/`.

Each shipped adapter is the same thing this page describes: an opt-in, one-way
`MaterializationProvider` for exactly one external framework, deterministic where a 1:1 map
exists and AI-assisted only where it does not, with a published honest fidelity map. Niche and
commercial-only targets are deliberately not shipped — the mechanism stays extensible (a new
target is a new package), but requesting an unshipped target is a typed error, never a
half-faked stub.
