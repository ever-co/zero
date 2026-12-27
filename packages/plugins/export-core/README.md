# @ever-zero/export-core

Shared toolkit for the **`@ever-zero/export-*`** adapter family (spec **046-export-adapters**). It holds
the pieces every concrete adapter (`@ever-zero/export-claude-code`, `@ever-zero/export-openai`, …) reuses so
each adapter stays thin: the honest fidelity grade + reporter, the required-artifacts manifest and
artifact builders, the secrets-by-name embed guard, the base `MaterializationTarget` skeleton that
**delegates the engine to feature 037**, and the export-target identifier.

> Opt-in, one-way (export only), **never a default**. This package — and the whole family — adds
> packages only. It does **not** modify `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or `apps/cli`.
> The materialization seam is 037's; the `0 export <target>` verb is 042's.

## What an export adapter is

An export adapter is **037's deterministic special case**. It registers a `MaterializationTarget`
against the already-landed `MaterializationProviderRef` seam and supplies:

- a **required-artifacts manifest** (one `framework-prompt` per target, plus `skill-copy` for portable
  Agent-Skills and, for code targets, `tool-module` / `agent-entry`);
- the **a-priori per-element strategy** via each descriptor's `generatorHint` — `deterministic` for
  1:1 elements, `copy` for verbatim skills (037's `copySkill`, never AI-touched), `ai` for genuine
  code bodies (037's `AgentProvider` path);
- an **honest per-element `FidelityMap`** over the ten agent elements;
- optional **L2 validator** wiring (the framework's own validator via its public surface).

It **delegates** generate / eval-gate / cache / commit / provenance entirely to 037's `materialize`
driver in `@ever-zero/runtime`. It owns no engine. Every artifact is **born `Untrusted`** and is cleared
only by the policy gate (016).

## Surface

| Module | Exports |
| --- | --- |
| `contracts.ts` | vendored spec types: `ExportTargetId`, `EXPORT_TARGETS`, `AgentElement`, `AGENT_ELEMENTS`, `ElementFidelity`, `AdapterFidelity`, `ExportAdapter`, `ExportAdapterInfo`, `ExportAdapterNeeds`, `ExportAdapterRegistry`, `ExportAdapterReport`, `ExportArtifactKind`, `ExportShape`, `ExportEverConfig`, `ExportTargetConfig`, `ExportTarget` |
| `export-report.ts` | local 042 `ExportReport` placeholder (additive-later) |
| `fidelity.ts` | `buildAdapterFidelity`, `gradeElements`, `isValidElementFidelity`, `ELEMENT_LEVELS` |
| `fidelity-report.ts` | `buildFidelityReport`, `renderFidelityReportHuman`, `renderFidelityReportMachine`, `FidelityReport`, `BuildFidelityReportInput`; observability: `emitExportObservability`, `exportReporter`, `makeExportEmit`, `ExportObserver`; bi-modal outcome: `buildExportOutcome`, `renderExportOutcomeHuman`, `renderExportOutcomeMachine`, `ExportOutcome`, `OutcomeArtifact`, `BuildExportOutcomeInput` |
| `manifest.ts` | `declareManifest`, `frameworkPrompt`, `instructionsArtifact`, `skillCopy`, `toolModule`, `agentEntry`, `artifactDescriptor`, `assertExportDescriptor`, `DescriptorOptions` |
| `artifact.ts` | `buildMaterializedArtifact`, `brandArtifacts`, `guardNoInlinedSecret`, `classifySecretValue`, `SecretEmbedError`, `BuildArtifactInput` |
| `base-adapter.ts` | `createBaseAdapter`, `runViaEngine`, `fidelityMapOf`, `BaseAdapterConfig` |
| `target.ts` | `isExportTargetId`, `matchTargetToken`, `ExportAdapterRef` (`ever.export`), `TargetMatch`, `TargetMatchOk`, `TargetMatchUnrecognized` |

## Fidelity grading vocabulary

The grade is **`'full' | 'partial' | 'absent'`** — the vendored contract and the landed core
`FidelityMap` are authoritative (the spec prose's `fully | partial | none` is reconciled to this).
A non-`full` element **requires a note** (the honesty contract): a lossy element is always reported,
never silently dropped, faked, or upgraded. `subagents` and `hooks` are the commonly-lossy elements.

## Secrets by name

`guardNoInlinedSecret` refuses any artifact whose bytes inline a secret **value**; reference secrets
**by name** (e.g. `${env:OPENAI_API_KEY}`). A blank/whitespace secret value is treated as **absent**
(reported), never an empty inlined value. `0 export` itself is creds-free with an empty network and
secret footprint; secrets and network are populated only by an opt-in `publish` leg.

## Observability & the bi-modal outcome

Each adapter wires per-export + per-element + fidelity-summary observability through `exportReporter`
(an `ObservabilityPoint`-shaped `{ name, emit }`) and `emitExportObservability` (one `export` step
event, one `element` event per graded element, one `fidelity` summary event). The seam is
**absent-safe** (no sink → nothing fires, the export runs unchanged) and **contained** (a throwing
sink never fails an export — an observability side effect is never a gate). It speaks the same
`@ever-zero/core` `Event` vocabulary as the 037 `materialize` engine's `observe.ts`.

`buildExportOutcome` produces the **single** bi-modal export outcome — the produced-artifact list
(path + strategy), the gate verdict, and the embedded `FidelityReport`. `renderExportOutcomeHuman`
and `renderExportOutcomeMachine` are two projections of that **same** record (no export-only second
representation); `ExportOutcome.toReport()` projects it into the 042-shaped `ExportReport`.

## Vendored contract

`src/contracts.ts` is copied verbatim from
`docs/specs/046-export-adapters/contracts/export-adapters.ts` (the spec copy is **authoritative**;
both move together). The only deviations are import rewiring: the illustrative `generation-layer.js`
(037) imports point at the real `@ever-zero/core` seam types, and the illustrative `cli-agent-verbs.js`
(042) `ExportReport` import points at the local placeholder in `export-report.ts` (042 is not yet
landed — additive-later).

## Family guardrails (load-bearing invariants)

This package also hosts the **family-wide guardrails** that hold across all eight adapters (the
per-adapter `no-vendor` tests check one package each; these sweep the whole family):

- `test/no-vendor-family.test.ts` — nothing under `packages/plugins/export-*/src/` imports another
  export package, a guest-runtime package, or a deep `@ever-zero/core` module (only the public seam +
  `@ever-zero/export-core` + `./contracts.js` + the target's own tooling); the native packages depend on
  and import **no** export package (CON-001, NFR-005).
- `test/fidelity-completeness.test.ts` — every shipped adapter grades **all ten** elements (no
  dupes/missing), a non-`full` element carries a required note, the per-run report partition is
  exhaustive, and **no** export reports an `absent` element as carried (FR-009/FR-010, Principle 5).
- `test/real-test-coverage.test.ts` — every adapter ships a creds-free deterministic suite **and** a
  cred-gated `live-validator.test.ts` that **skips cleanly** offline (NFR-010).
- `test/native-default.test.ts` — with no target named, no adapter loads and 037's engine is never
  entered; the default build pulls in no export package (FR-003, NFR-001, acceptance #2).

The family overview lives in [`@ever-zero/export-adapters`](../export-adapters/README.md).

## Build & test

```sh
pnpm --filter @ever-zero/export-core build      # build deps first if needed: pnpm --filter @ever-zero/export-core... build
pnpm --filter @ever-zero/export-core test
pnpm --filter @ever-zero/export-core typecheck
```

Tests are creds-free and offline-deterministic — they drive scripted seam fakes
(`test/fixtures/export-fakes.ts`) and a code-free fixture agent (`test/fixtures/agent/`).

> The `fidelity-completeness` / `native-default` guardrails dynamic-import each adapter's **built
> dist** (this package must not depend on the adapter packages — the family is leaf-only), so build
> the family before running them: `pnpm --filter "@ever-zero/export-*" build`.
