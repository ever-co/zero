# @ever-zero/export-github

OPT-IN export adapter for **GitHub Models** (spec `046-export-adapters`). One of the eight
`@ever-zero/export-*` plugins. It registers a deterministic **037 `MaterializationTarget`** for GitHub Models and
DELEGATES the entire generation engine — generate, eval-gate, cache, commit, provenance — to
`@ever-zero/runtime`'s `materialize` driver via the shared `@ever-zero/export-core` toolkit. The adapter owns
no cache/gate/commit; output is born `Untrusted` and is cleared only by the policy gate.

- **Shape:** `prose`
- **Selection:** `0 export github` (or `ever.yml` `export.target: github`). Export is **one-way, opt-in,
  never a default** — with no target named this plugin is dormant and 037's engine is never entered.
- **Fidelity:** honest per-element grade over the ten agent elements (`instructions`, `tools`,
  `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`, `sandbox`, `model`); every lossy
  element carries a truthful note. See `src/fidelity.ts`.
- **Least privilege:** `package.json` `ever.needs` declares the output dir only; `network`/`secrets`
  are empty (`0 export` is creds-free; any key is for the opt-in publish leg only).

> Additive only. This package modifies neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor
> `apps/cli`. The framework name "GitHub Models" appears only inside this package (integration phrasing).

## Public exports

```ts
import plugin, {
  githubAdapter,            // the ExportAdapter (a 037 MaterializationTarget)
  githubInfo,               // the static spec sheet (label, shape, emits, fidelity)
  githubFidelity,           // the honest AdapterFidelity (ten elements)
  githubRegistry,           // the single-adapter ExportAdapterRegistry (ever.export)
  declareGithubManifest,    // (ctx) -> the 037 required-artifacts manifest (PURE, present-only facts)
  githubValidate,           // the optional L2 own-validator hook (absent — L1 + policy gate apply)
  GITHUB_PROMPT_PATH,       // "agent.prompt.yml" — the dominant deterministic framework-prompt
  GITHUB_INSTRUCTIONS_PATH, // "AGENTS.md"        — the assembled deterministic instructions file
  GITHUB_MODELS_TOKEN_NAME, // "GITHUB_TOKEN"     — the endpoint token NAME (by name, never a value)
  githubObserve,             // (sink) -> a named {name,emit} ObservabilityPoint contribution
  reportGithubFidelity,    // (observe) -> emit export/element/fidelity events (absent-safe)
} from "@ever-zero/export-github";
```

## Manifest (037 step 1)

One dominant `framework-prompt` (`agent.prompt.yml`) and the assembled `instructions` file
(`AGENTS.md`), both **deterministic 1:1** from the instructions fact (no model call), sourced
**present-only** (empty `sourceFacts` when the concept is absent — honest). The adapter sets the
a-priori `generatorHint` (`deterministic`) and **delegates** generation, eval-gate, cache, commit and
provenance to 037 — it ships no template/render engine of its own (anti-"two-engines"). Every artifact
(including the deterministic templates — no exemption) is born `Untrusted` and cleared only by the
policy gate.

## Secrets by name (key-bearing target)

GitHub Models is key-bearing: the emitted prompt/config and the **opt-in publish leg** reference the
endpoint token **by name** (`GITHUB_TOKEN`), never inlined and never echoed. `0 export` itself stays
**creds-free** (`ever.needs.secrets` is empty); the token NAME is reserved under `ever.publish.secrets`
for the opt-in publish leg only. The export-core embed guard refuses an artifact that inlines a secret
value and treats a blank/whitespace key as absent.

## Eval-gate floor (L2)

GitHub Models ships no public machine validator Ever Zero may invoke, so the L2 own-validator hook is
**honestly absent** (`githubValidate === undefined`); the floor reduces to **L1/schema-only** (the
policy gate). The adapter never fabricates an always-ok stub that masquerades as a real validator.

## Honest fidelity (per element)

What a GitHub Models export can express, graded `full` / `partial` / `absent` — each lossy element
carries a required, truthful note (the honesty contract; never silently dropped). Authoritative
source: `src/fidelity.ts`. The grades project into the real `@ever-zero/core` `FidelityMap`.

| Element | Level | Note |
| --- | --- | --- |
| `instructions` | full | — |
| `tools` | partial | tools map to function declarations in the prompt config; tool bodies are not exported. |
| `skills` | absent | GitHub Models has no Agent-Skills equivalent. |
| `subagents` | absent | the GitHub Models prompt artifact has no native sub-agent model. |
| `memory` | absent | a GitHub Models prompt config has no persistent memory model. |
| `hooks` | absent | Ever Zero lifecycle hooks have no GitHub Models equivalent. |
| `workflows` | absent | a GitHub Models prompt config has no native step/workflow engine. |
| `channels` | absent | the prompt config is not a runtime. |
| `sandbox` | absent | the execution environment is host-defined. |
| `model` | full | — |

- **Eval-gate floor:** L2 absent — L1/schema-only (offline; the GitHub surface is the L2 path). See `src/validator.ts` and `test/validator-floor.test.ts` /
  `test/live-validator.test.ts` (the cred-gated live suite skips cleanly offline).
- **Secrets (by name):** `GITHUB_TOKEN` by name — opt-in publish leg only (empty for `0 export`). `0 export` is creds-free; any key is reserved under
  `ever.publish.secrets` for the opt-in publish leg only and is referenced **by name**, never inlined.
- **Opt-in / not a default:** one-way export; with no target named this plugin is dormant and 037's
  engine is never entered. Output is born `Untrusted` and clears both the eval gate and the policy gate.

## Spec

See `docs/specs/046-export-adapters/` (spec.md, plan.md, data-model.md, contracts/). The family
overview lives in `@ever-zero/export-adapters` (`packages/plugins/export-adapters/README.md`).
