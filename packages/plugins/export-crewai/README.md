# @ever-zero/export-crewai

OPT-IN export adapter for **CrewAI** (spec `046-export-adapters`). One of the eight
`@ever-zero/export-*` plugins. It registers a deterministic **037 `MaterializationTarget`** for CrewAI and
DELEGATES the entire generation engine — generate, eval-gate, cache, commit, provenance — to
`@ever-zero/runtime`'s `materialize` driver via the shared `@ever-zero/export-core` toolkit. The adapter owns
no cache/gate/commit; output is born `Untrusted` and is cleared only by the policy gate.

- **Shape:** `code`
- **Selection:** `0 export crewai` (or `ever.yml` `export.target: crewai`). Export is **one-way, opt-in,
  never a default** — with no target named this plugin is dormant and 037's engine is never entered.
- **Fidelity:** honest per-element grade over the ten agent elements (`instructions`, `tools`,
  `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`, `sandbox`, `model`); every lossy
  element carries a truthful note. See `src/fidelity.ts`.
- **Least privilege:** `package.json` `ever.needs` declares the output dir only; `network`/`secrets`
  are empty (`0 export` is creds-free; any key is for the opt-in publish leg only).

> Additive only. This package modifies neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor
> `apps/cli`. The framework name "CrewAI" appears only inside this package (integration phrasing).

## Public exports

```ts
import plugin, {
  crewaiAdapter,          // the ExportAdapter (a 037 MaterializationTarget)
  crewaiInfo,             // the static spec sheet (label, shape, emits, fidelity)
  crewaiFidelity,         // the honest AdapterFidelity (ten elements)
  crewaiRegistry,         // the single-adapter ExportAdapterRegistry (ever.export)
  declareCrewaiManifest,  // (ctx[, toolKeys]) -> the 037 required-artifacts manifest (PURE)
  toolAiDescriptors,      // (ctx[, toolKeys]) -> per-tool tool-module descriptors (hint 'ai')
  crewaiToolPath,         // (toolId) -> "tools/<id>.py" (target-relative, outside .ever/)
  crewaiValidate,         // the optional L2 own-validator hook (absent — L1 + policy gate apply)
  CREWAI_PROMPT_PATH,     // "agents.yaml" — the dominant deterministic framework-prompt
  CREWAI_AGENT_ENTRY_PATH,// "crew.py"     — the deterministic 1:1 crew/agent Python scaffold
  crewaiObserve,             // (sink) -> a named {name,emit} ObservabilityPoint contribution
  reportCrewaiFidelity,    // (observe) -> emit export/element/fidelity events (absent-safe)
} from "@ever-zero/export-crewai";
```

## Shape: `code`

CrewAI is a **code** target. The 1:1 elements (the `agents.yaml` config + the `crew.py` scaffold) are
**deterministic 1:1** from the instructions fact (no model call); each recognized **non-1:1 tool** is a
`tool-module` (`tools/<id>.py`) routed through **037's constrained AI path** — the same `AgentProvider`
the web render uses (no second codegen engine). The adapter supplies only the constrained shape; 037
produces the bytes (born `Untrusted`). CrewAI is multi-agent-native, so `subagents` fidelity is honestly
`full`; `hooks` is the commonly-dropped element. Every artifact (deterministic AND AI bodies — no
exemption) is born `Untrusted` and cleared only by the policy gate after the eval gate.

## Eval-gate floor (L2)

CrewAI ships no public machine validator Ever Zero may invoke, so the L2 own-validator hook is **honestly
absent** (`crewaiValidate === undefined`); the floor reduces to **L1** (the policy gate + a code
typecheck where the artifact is Python). The adapter never fabricates an always-ok stub.

## Honest fidelity (per element)

What a CrewAI export can express, graded `full` / `partial` / `absent` — each lossy element
carries a required, truthful note (the honesty contract; never silently dropped). Authoritative
source: `src/fidelity.ts`. The grades project into the real `@ever-zero/core` `FidelityMap`.

| Element | Level | Note |
| --- | --- | --- |
| `instructions` | full | — |
| `tools` | partial | tool contracts map to CrewAI tools; non-1:1 bodies via the AI path. |
| `skills` | absent | CrewAI has no Agent-Skills equivalent. |
| `subagents` | full | — |
| `memory` | partial | memory maps to CrewAI memory settings; no portable persistent store. |
| `hooks` | absent | Ever Zero lifecycle hooks have no CrewAI equivalent. |
| `workflows` | full | — |
| `channels` | absent | an exported crew is not a runtime. |
| `sandbox` | absent | the execution environment is host-defined. |
| `model` | full | — |

- **Eval-gate floor:** L2 absent — L1/schema-only (offline; CrewAI's own Python toolchain is the L2 surface). See `src/validator.ts` and `test/validator-floor.test.ts` /
  `test/live-validator.test.ts` (the cred-gated live suite skips cleanly offline).
- **Secrets (by name):** none (creds-free export; no key reserved). `0 export` is creds-free; any key is reserved under
  `ever.publish.secrets` for the opt-in publish leg only and is referenced **by name**, never inlined.
- **Opt-in / not a default:** one-way export; with no target named this plugin is dormant and 037's
  engine is never entered. Output is born `Untrusted` and clears both the eval gate and the policy gate.

## Spec

See `docs/specs/046-export-adapters/` (spec.md, plan.md, data-model.md, contracts/). The family
overview lives in `@ever-zero/export-adapters` (`packages/plugins/export-adapters/README.md`).
