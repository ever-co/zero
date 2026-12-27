# @ever-zero/export-cursor

OPT-IN export adapter for **Cursor** (spec `046-export-adapters`). One of the eight
`@ever-zero/export-*` plugins. It registers a deterministic **037 `MaterializationTarget`** for Cursor and
DELEGATES the entire generation engine — generate, eval-gate, cache, commit, provenance — to
`@ever-zero/runtime`'s `materialize` driver via the shared `@ever-zero/export-core` toolkit. The adapter owns
no cache/gate/commit; output is born `Untrusted` and is cleared only by the policy gate.

- **Shape:** `prose`
- **Selection:** `0 export cursor` (or `ever.yml` `export.target: cursor`). Export is **one-way, opt-in,
  never a default** — with no target named this plugin is dormant and 037's engine is never entered.
- **Fidelity:** honest per-element grade over the ten agent elements (`instructions`, `tools`,
  `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`, `sandbox`, `model`); every lossy
  element carries a truthful note. See `src/fidelity.ts`.
- **Least privilege:** `package.json` `ever.needs` declares the output dir only; `network`/`secrets`
  are empty (`0 export` is creds-free; any key is for the opt-in publish leg only).

> Additive only. This package modifies neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor
> `apps/cli`. The framework name "Cursor" appears only inside this package (integration phrasing).

## Public exports

```ts
import plugin, {
  cursorAdapter,            // the ExportAdapter (a 037 MaterializationTarget)
  cursorInfo,               // the static spec sheet (label, shape, emits, fidelity)
  cursorFidelity,           // the honest AdapterFidelity (ten elements)
  cursorRegistry,           // the single-adapter ExportAdapterRegistry (ever.export)
  declareCursorManifest,    // (ctx) -> the 037 required-artifacts manifest (PURE, present-only facts)
  cursorValidate,           // the optional L2 own-validator hook (absent — L1 + policy gate apply)
  CURSOR_PROMPT_PATH,       // ".cursor/rules/agent.mdc" — the dominant deterministic framework-prompt
  CURSOR_INSTRUCTIONS_PATH, // "AGENTS.md"               — the assembled deterministic instructions file
  cursorObserve,             // (sink) -> a named {name,emit} ObservabilityPoint contribution
  reportCursorFidelity,    // (observe) -> emit export/element/fidelity events (absent-safe)
} from "@ever-zero/export-cursor";
```

## Manifest (037 step 1)

One dominant `framework-prompt` (`.cursor/rules/agent.mdc`) and the assembled `instructions` file
(`AGENTS.md`), both **deterministic 1:1** from the instructions fact (no model call), sourced
**present-only** (empty `sourceFacts` when the concept is absent — honest). The adapter sets the
a-priori `generatorHint` (`deterministic`) and **delegates** generation, eval-gate, cache, commit and
provenance to 037 — it ships no template/render engine of its own (anti-"two-engines"). Every artifact
(including the deterministic templates — no exemption) is born `Untrusted` and cleared only by the
policy gate. Cursor selects its model in-editor, so `model` fidelity is honestly `partial`.

## Eval-gate floor (L2)

Cursor ships no public machine validator Ever Zero may invoke, so the L2 own-validator hook is **honestly
absent** (`cursorValidate === undefined`); the floor reduces to **L1/schema-only** (the policy gate).
The adapter never fabricates an always-ok stub that masquerades as a real validator.

## Honest fidelity (per element)

What a Cursor export can express, graded `full` / `partial` / `absent` — each lossy element
carries a required, truthful note (the honesty contract; never silently dropped). Authoritative
source: `src/fidelity.ts`. The grades project into the real `@ever-zero/core` `FidelityMap`.

| Element | Level | Note |
| --- | --- | --- |
| `instructions` | full | — |
| `tools` | partial | tools map to MCP server references in the rules; tool bodies are not exported. |
| `skills` | partial | skills are inlined into the rules text; the portable SKILL.md packaging is flattened. |
| `subagents` | absent | Cursor rules have no native sub-agent model. |
| `memory` | partial | memory maps to rules conventions; no portable persistent store. |
| `hooks` | absent | Ever Zero lifecycle hooks have no Cursor-rules equivalent. |
| `workflows` | absent | Cursor rules have no native step/workflow engine. |
| `channels` | absent | exported rules are not a runtime. |
| `sandbox` | absent | the execution environment is host-defined. |
| `model` | partial | model preference is recorded as guidance; Cursor selects the model in-editor. |

- **Eval-gate floor:** L2 absent — L1/schema-only (Cursor rules are config files with no public machine validator). See `src/validator.ts` and `test/validator-floor.test.ts` /
  `test/live-validator.test.ts` (the cred-gated live suite skips cleanly offline).
- **Secrets (by name):** none (creds-free export; no key reserved). `0 export` is creds-free; any key is reserved under
  `ever.publish.secrets` for the opt-in publish leg only and is referenced **by name**, never inlined.
- **Opt-in / not a default:** one-way export; with no target named this plugin is dormant and 037's
  engine is never entered. Output is born `Untrusted` and clears both the eval gate and the policy gate.

## Spec

See `docs/specs/046-export-adapters/` (spec.md, plan.md, data-model.md, contracts/). The family
overview lives in `@ever-zero/export-adapters` (`packages/plugins/export-adapters/README.md`).
