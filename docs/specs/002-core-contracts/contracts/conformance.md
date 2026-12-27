# Conformance assertions — the spec any adapter MUST satisfy

**Feature 002 · `packages/core/test/*.contract.test.ts` (target)**

§16: "A small, stable protocol **plus a conformance suite** is what keeps the TypeScript, Python,
and Rust implementations equivalent." (**FR-017**.) This file is the *spec of the suite* — the assertions
every `AgentProvider` / `GroundingProvider` / `DecodeBackend` adapter must pass. Authoring the executable
suite is a separate task; this fixes WHAT it checks. Each assertion cites its spec anchor.

A conformance run takes a candidate adapter (or a trio) plus a fixed `(intent, grounding, seed)` and
asserts the items below. Adapters are the parameter; the assertions are invariant.

---

## A. AgentProvider conformance

| # | Assertion | Anchor |
|---|---|---|
| A1 | `generate(prompt, opts)` resolves to a single `Output` whose `plan` is a structured IR node (has `type`/`props`), **never** a raw string of markup or prose. | FR-002, FR-004; Acceptance #1 |
| A2 | `stream(prompt, opts)` yields ≥0 `{kind:"partial"}` deltas and **terminates** in exactly one `{kind:"final", output}` whose `output` is equivalent in kind to `generate`'s result for the same input. | FR-003; Acceptance #2 |
| A3 | Changing `opts.model` (the `ModelRef`) does not change the *shape* of the contract or the *kind* of result — only the content may differ. The model is a field, not the handler. | FR-001, FR-005 |
| A4 | The same adapter shape is satisfiable for a hosted, a local, and an in-browser backend (proven with three fakes); the suite asserts the **interface**, not the location. | FR-006; §12 |
| A5 | No retrieval/RAG method exists on the `AgentProvider` surface (it is `generate`/`stream` only). | FR-008; D5 |
| A6 (open) | On `opts.signal` abort mid-stream, the stream does **not** emit a `{kind:"final"}`; it surfaces termination distinctly from completion. *Exact behaviour is `[NEEDS CLARIFICATION] C1` — the suite pins whatever Governance decides.* Shipped as `test.todo` in `test/conformance.ts`. | Edge case; C1 |
| A7 (shipped) | Passing OPTIONAL agentic `GenOpts` fields (`tools`/`skills`/`memory`/`stopWhen`) does NOT add a method to the surface (A5 still holds) and the result is STILL a single structured `Output` (A1) — the bounded loop is adapter-executed. A render passing none behaves identically (pure-render path). | FR-018, FR-022; resolves C4 |

## B. GroundingProvider conformance

| # | Assertion | Anchor |
|---|---|---|
| B1 | `retrieve(query, filters?)` resolves to a `SourceRef[]`; each ref carries an `id` (and may carry `uri`/`dataVersion`/`snippet`/`score`). | FR-007 |
| B2 | When nothing matches, `retrieve` returns a **well-formed empty array**, not a fabricated `SourceRef`. | Edge case; Principle 5 |
| B3 | An adapter **without** `embed` is still a conformant `GroundingProvider`; the suite must pass with `embed` absent. | FR-007; Edge case |
| B4 | The built-in data-repo retriever conforms with **no external backend** configured. | FR-009; §75.3 |
| B5 | Returned `SourceRef`s are typed `Untrusted<>`; the suite asserts no API path lets the runtime treat them as trusted/executable. | NFR-007; Appendix F |

## C. DecodeBackend conformance (only when present)

| # | Assertion | Anchor |
|---|---|---|
| C1d | When a `DecodeBackend` is resolved, `constrain(prompt, grammar)` yields a token stream whose concatenation is **structurally valid against the grammar by construction** (validity is never achieved only by post-hoc validation). | FR-011; Principle 3 |
| C2d | With **no** `DecodeBackend` resolved, the trio still satisfies the structured-output guarantee via the adapter's provider-mode — and the `AgentProvider` contract is byte-identical to the with-Decode case. | FR-012; Acceptance #7 |
| C3d (open) | A backend asked to `constrain` against a grammar it cannot guarantee does **not** silently return unconstrained output as if constrained. *Handling is `[NEEDS CLARIFICATION] C2`.* Shipped as `test.todo` in `test/conformance.ts`; the type-level separation of `complete`/`constrain` already prevents conflation. | Edge case; C2 |

## D. Seam-resolution & swappability conformance

| # | Assertion | Anchor |
|---|---|---|
| D1s | Given the three tokens, the kernel resolves **exactly one** `AgentProvider`, **exactly one** `GroundingProvider`, and **at most one** `DecodeBackend` per environment. | FR-014; §75.3 |
| D2s | Two different fake `AgentProvider`s (e.g. a hosted-style and a local-style) both pass A1–A5, and the surrounding orchestration (resolve → ground → cache → generate → validate → project) is **behaviourally identical** across the swap — only the resolved token differs. | FR-015; Acceptance #3; §42/§75.3 |
| D3s | The runtime references each seam by **typed token**, never by vendor identity (no vendor string is read on the request path). | FR-014; §75.3 |
| D4s | No `@ever-zero/core` source file imports a concrete model SDK, agent framework, retrieval engine, or decode engine (enforced by a dependency-boundary assertion). The only non-`@ever-zero/*` runtime entry is the types-only `@standard-schema/spec` (the vendor-neutral schema interface, not a validator — FR-020). | FR-016; §30 invariant |

## E. Shipped additive seams (FR-018…FR-023) — additive assertions

> These cover the OPTIONAL seams hardening added without changing the Agent/Grounding/Decode trio. They
> are ADDITIVE: §A–§D above are unchanged. Shipped across `test/agentic.test.ts`, `test/data-repo.test.ts`,
> `test/untrusted.test.ts`, `test/contracts.test.ts`, and the edge/boundary suites.

| # | Assertion | Anchor |
|---|---|---|
| E1 | The shipped constructor/guard helpers build and runtime-check contract values without importing a validator: `makeOutput`/`partial`/`final`/`is*` (Output/Delta), `makeSourceRef`/`isVector`/`canEmbed` (grounding), `grammarFromSchema` (decode), `parseModelRef`/`isModelRef` (model), `brandUntrusted`/`unwrap`/`mapUntrusted` (untrusted). | FR-019 |
| E2 | The Standard-Schema surface is the full `~standard` shape (`isStandardSchema`/`validate`/`validateSync`/`getSchemaVendor`/`Infer*`); the core imports no Zod/Valibot/ArkType (only `@standard-schema/spec` types). | FR-013, FR-020 |
| E3 | Data-repo conventions round-trip: `dataRepoUri`↔`parseDataRepoUri`, `isDataRepoUri`, and `normalizeRepoPath` strips leading `./`/`/`/`../` (traversal hardening); `dataRepoProvenance` builds `{ uri, dataVersion }`. | FR-021 |
| E4 | The agentic primitives are surfaced ONLY on `GenOpts` (no new method): `stopWhen` defaults to `stepCountIs(20)` via `resolveStopCondition(undefined)`; `isStopTool`/`isExecutableTool` distinguish a stop signal; `validateSkillManifest` rejects an invalid `name`/`description`; `MEMORY_ROLE.memoryIsGrounding === false`; the `PolicyGateHook.check` deny path degrades attributably (`deny(reason)`). | FR-022 |
| E5 | The three token refs (`AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef`) are exported from `@ever-zero/core` (defined in `src/tokens.ts` via `defineToken`) and are distinct branded refs. | FR-023; §75.3 |

---

## How the suite is parameterised (illustrative)

```ts
// packages/core/test/agent-provider.contract.test.ts (target)
export function runAgentConformance(make: () => AgentProvider) {
  // A1..A6 against the adapter `make()` returns — same assertions for hosted, local, in-browser fakes.
}
// Python/Rust runtimes later run the SAME assertion list over their native adapters (§16, NFR-006)
// so the three implementations stay equivalent without forking the contract.
```
