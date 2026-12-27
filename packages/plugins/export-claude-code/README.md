# @ever-zero/export-claude-code

OPT-IN export adapter for **Claude Code** (spec `046-export-adapters`). One of the eight
`@ever-zero/export-*` plugins. It registers a deterministic **037 `MaterializationTarget`** for Claude Code and
DELEGATES the entire generation engine — generate, eval-gate, cache, commit, provenance — to
`@ever-zero/runtime`'s `materialize` driver via the shared `@ever-zero/export-core` toolkit. The adapter owns
no cache/gate/commit; output is born `Untrusted` and is cleared only by the policy gate.

- **Shape:** `skills` — the reference adapter the other seven follow.
- **Selection:** `0 export claude-code` (or `ever.yml` `export.target: claude-code`). Export is **one-way, opt-in,
  never a default** — with no target named this plugin is dormant and 037's engine is never entered.
- **Manifest (037 step 1):** one dominant `framework-prompt` (`CLAUDE.md`) and the assembled
  `instructions` file (`AGENTS.md`), both **deterministic 1:1** from the instructions fact (no model
  call), plus one **verbatim `skill-copy`** per recognized Agent-Skill. The adapter sets the a-priori
  `generatorHint` (`deterministic` / `copy`) and **delegates** the actual generation, eval-gate, cache,
  commit and provenance to 037 — it ships no template/render engine of its own (anti-"two-engines").
- **Skills, verbatim:** Claude Code shares Ever Zero's Agent-Skills `SKILL.md` format, so every skill is
  declared `generatorHint: 'copy'` and 037's `copySkill` ships it **byte-for-byte** (never AI-touched).
- **Fidelity:** honest per-element grade over the ten agent elements (`instructions`, `tools`,
  `skills`, `subagents`, `memory`, `hooks`, `workflows`, `channels`, `sandbox`, `model`). Claude Code is
  the closest-to-full target: `instructions`/`skills` are `full`; `subagents`/`hooks` are the
  commonly-lossy elements and each lossy element carries a truthful note. See `src/fidelity.ts`.
- **Untrusted by birth:** every artifact (including the deterministic templates and the verbatim
  skill copies — no template exemption) is born `Untrusted` and cleared only by 037's policy gate.
- **Least privilege:** `package.json` `ever.needs` declares the output dir only; `network`/`secrets`
  are empty (`0 export` is creds-free; any key is for the opt-in publish leg only).

> Additive only. This package modifies neither `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime` nor
> `apps/cli`. The framework name "Claude Code" appears only inside this package (integration phrasing).

## Public exports

```ts
import plugin, {
  claudeCodeAdapter,         // the ExportAdapter (a 037 MaterializationTarget)
  claudeCodeInfo,            // the static spec sheet (label, shape, emits, fidelity)
  claudeCodeFidelity,        // the honest AdapterFidelity (ten elements)
  claudeCodeRegistry,        // the single-adapter ExportAdapterRegistry (ever.export)
  declareClaudeCodeManifest, // (ctx[, skillKeys]) -> the 037 required-artifacts manifest (PURE)
  skillCopyDescriptors,      // (ctx[, skillKeys]) -> verbatim skill-copy descriptors (hint 'copy')
  claudeSkillPath,           // (skillId) -> "skills/<id>/SKILL.md" (target-relative, outside .ever/)
  claudeCodeValidate,        // the optional L2 own-validator hook (absent — L1 + policy gate apply)
  CLAUDE_PROMPT_PATH,        // "CLAUDE.md"   — the dominant deterministic framework-prompt
  CLAUDE_INSTRUCTIONS_PATH,  // "AGENTS.md"   — the assembled deterministic instructions file
  claudeCodeObserve,         // (sink) -> a named {name,emit} ObservabilityPoint contribution
  reportClaudeCodeFidelity,  // (observe) -> emit export/element/fidelity events (absent-safe)
} from "@ever-zero/export-claude-code";
```

## Honest fidelity (per element)

What a Claude Code export can express, graded `full` / `partial` / `absent` — each lossy element
carries a required, truthful note (the honesty contract; never silently dropped). Authoritative
source: `src/fidelity.ts`. The grades project into the real `@ever-zero/core` `FidelityMap`.

| Element | Level | Note |
| --- | --- | --- |
| `instructions` | full | — |
| `tools` | full | — |
| `skills` | full | — |
| `subagents` | partial | sub-agents map to Task subagents; nested tool/skill scoping is flattened. |
| `memory` | full | — |
| `hooks` | partial | lifecycle hooks map to settings hooks; non-shell hook bodies are not portable. |
| `workflows` | partial | declarative workflows are emitted as instructions; there is no native step engine. |
| `channels` | absent | inbound messaging is a runtime concern; an exported project is not a runtime. |
| `sandbox` | partial | sandbox selection is recorded as guidance; the exact environment is host-defined. |
| `model` | full | — |

- **Eval-gate floor:** L2 absent — L1/schema-only (no public machine validator; the policy gate is the floor). See `src/validator.ts` and `test/validator-floor.test.ts` /
  `test/live-validator.test.ts` (the cred-gated live suite skips cleanly offline).
- **Secrets (by name):** none (creds-free export; no key reserved). `0 export` is creds-free; any key is reserved under
  `ever.publish.secrets` for the opt-in publish leg only and is referenced **by name**, never inlined.
- **Opt-in / not a default:** one-way export; with no target named this plugin is dormant and 037's
  engine is never entered. Output is born `Untrusted` and clears both the eval gate and the policy gate.

## Spec

See `docs/specs/046-export-adapters/` (spec.md, plan.md, data-model.md, contracts/). The family
overview lives in `@ever-zero/export-adapters` (`packages/plugins/export-adapters/README.md`).
