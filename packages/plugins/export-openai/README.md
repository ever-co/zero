# @ever-zero/export-openai

OPT-IN export adapter for **OpenAI Agents SDK** (spec `046-export-adapters`). One of the eight
`@ever-zero/export-*` plugins. It registers a deterministic **037 `MaterializationTarget`** for OpenAI Agents SDK and
DELEGATES the entire generation engine — generate, eval-gate, cache, commit, provenance — to
`@ever-zero/runtime`'s `materialize` driver via the shared `@ever-zero/export-core` toolkit. The adapter owns
no cache/gate/commit; output is born `Untrusted` and is cleared only by the policy gate.

- **Shape:** `code` — the exported artifact is a **Python** Agents-SDK program (agent + typed tools).
  The adapter itself stays TypeScript; only the materialized artifact LANGUAGE is Python.
- **Selection:** `0 export openai` (or `ever.yml` `export.target: openai`). Export is **one-way, opt-in,
  never a default** — with no target named this plugin is dormant and 037's engine is never entered.
- **Manifest (037 step 1):** one dominant `framework-prompt` (`instructions.md`) and the `agent-entry`
  Python scaffold (`agent.py`, identity/instructions/model wiring), both **deterministic 1:1** from the
  instructions fact (no model call, byte-stable); plus one `tool-module` (`tools/<id>.py`) per
  recognized **non-1:1 tool**, routed through 037's **constrained AI path**. The adapter sets the
  a-priori `generatorHint` (`deterministic` / `ai`) and **delegates** the actual generation, eval-gate,
  cache, commit and provenance to 037 — it ships no template/render engine of its own
  (anti-"two-engines"). The deterministic Python template-of-record lives in `src/templates/`.
- **Tools, via the AI path:** a tool with no 1:1 framework map (e.g. `tools/search.yaml`) is generated
  to the typed `@function_tool` Python form through the **same `AgentProvider`** the web render uses;
  the body is pinned reproducible by `(target, dataVersion, seed)`. The adapter supplies only the
  constrained shape/prompt (`src/tools-ai.ts`).
- **Fidelity:** honest per-element grade over the ten agent elements (`instructions`, `tools`,
  `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`, `sandbox`, `model`).
  `instructions`/`model` are `full`; `tools` are `partial` (typed bodies via the AI path);
  `skills`/`hooks`/`channels`/`sandbox` are `absent` — every lossy element carries a truthful note.
  See `src/fidelity.ts`.
- **Untrusted by birth:** every artifact — the deterministic Python templates AND the AI-path tool
  bodies, no exemption — is born `Untrusted` and cleared only by 037's policy gate.
- **Secrets by name:** the provider key (`OPENAI_API_KEY`) is referenced **by name**, never inlined.
  `0 export` itself is creds-free (`ever.needs.secrets` is empty); the key is reserved **by name** for
  the opt-in `publish` leg only (`ever.publish.secrets`).
- **Least privilege:** `package.json` `ever.needs` declares the output dir only; `network`/`secrets`
  are empty.

> Additive only. This package modifies neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor
> `apps/cli`. The framework name "OpenAI Agents SDK" appears only inside this package (integration phrasing).

## Public exports

```ts
import plugin, {
  openaiAdapter,           // the ExportAdapter (a 037 MaterializationTarget)
  openaiInfo,              // the static spec sheet (label, shape, emits, fidelity)
  openaiFidelity,          // the honest AdapterFidelity (ten elements)
  openaiRegistry,          // the single-adapter ExportAdapterRegistry (ever.export)
  declareOpenaiManifest,   // (ctx[, toolKeys]) -> the 037 required-artifacts manifest (PURE)
  toolAiDescriptors,       // (ctx[, toolKeys]) -> tool-module descriptors (hint 'ai', constrained shape)
  openaiToolPath,          // (toolId) -> "tools/<id>.py" (target-relative, outside .ever/)
  renderAgentEntry,        // the deterministic Agents-SDK entry Python template (byte-stable)
  openaiValidate,          // the optional L2 own-validator hook (absent — L1 + policy gate apply)
  OPENAI_PROMPT_PATH,      // "instructions.md" — the dominant deterministic framework-prompt
  OPENAI_AGENT_ENTRY_PATH, // "agent.py"        — the deterministic agent scaffold (Python)
  OPENAI_API_KEY_NAME,     // "OPENAI_API_KEY"  — the provider key NAME (by name, never a value)
  openaiObserve,             // (sink) -> a named {name,emit} ObservabilityPoint contribution
  reportOpenaiFidelity,    // (observe) -> emit export/element/fidelity events (absent-safe)
} from "@ever-zero/export-openai";
// type AgentEntryTemplateInput is also exported.
```

## Honest fidelity (per element)

What a OpenAI Agents SDK export can express, graded `full` / `partial` / `absent` — each lossy element
carries a required, truthful note (the honesty contract; never silently dropped). Authoritative
source: `src/fidelity.ts`. The grades project into the real `@ever-zero/core` `FidelityMap`.

| Element | Level | Note |
| --- | --- | --- |
| `instructions` | full | — |
| `tools` | partial | tool contracts map to typed function tools; non-1:1 bodies via the AI path. |
| `skills` | absent | the Agents SDK has no Agent-Skills equivalent. |
| `subagents` | partial | sub-agents map to handoffs; nested scoping is flattened. |
| `memory` | partial | memory maps to session-state conventions; no portable persistent store. |
| `hooks` | absent | Ever Zero lifecycle hooks have no Agents-SDK equivalent. |
| `workflows` | partial | declarative workflows are emitted as orchestration code, not a native step engine. |
| `channels` | absent | an exported program is not a runtime. |
| `sandbox` | absent | the execution environment is host-defined. |
| `model` | full | — |

- **Eval-gate floor:** L2 absent — L1/schema-only (offline; the framework's own toolchain is the L2 surface). See `src/validator.ts` and `test/validator-floor.test.ts` /
  `test/live-validator.test.ts` (the cred-gated live suite skips cleanly offline).
- **Secrets (by name):** `OPENAI_API_KEY` by name — opt-in publish leg only (empty for `0 export`). `0 export` is creds-free; any key is reserved under
  `ever.publish.secrets` for the opt-in publish leg only and is referenced **by name**, never inlined.
- **Opt-in / not a default:** one-way export; with no target named this plugin is dormant and 037's
  engine is never entered. Output is born `Untrusted` and clears both the eval gate and the policy gate.

## Spec

See `docs/specs/046-export-adapters/` (spec.md, plan.md, data-model.md, contracts/). The family
overview lives in `@ever-zero/export-adapters` (`packages/plugins/export-adapters/README.md`).
