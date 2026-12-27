# Quickstart: exercising the Agent / Grounding / Decode contracts

**Spec**: ./spec.md · **Plan**: ./plan.md · **Repo**: ever

How a framework engineer verifies this feature once `@ever-zero/core` exposes the three seam contracts.
The point of the exercise: prove the runtime can serve a request by talking **only** to these interfaces,
and that any backend swaps in by configuration alone — the Agent (not the model) being the handler, and
grounding/decode staying separate seams. Everything below uses **fakes**; no real model or GPU is needed.

> Prereqs: the feature 001 kernel (typed token resolution) and Node ≥ 24 + Vitest (Appendix L.1).
>
> **Shipped layout note.** `@ever-zero/core` runs its suite with **Vitest** (`pnpm --filter @ever-zero/core test`,
> i.e. `vitest run`). The parameterised conformance runners live in `packages/core/test/conformance.ts`
> (`runAgentConformance` / `runGroundingConformance` / `runDecodeConformance`), the in-memory fakes in
> `packages/core/test/fakes.ts`, and the assertions run from `contracts.test.ts` / `swappability.test.ts` /
> `untrusted.test.ts` / `data-repo.test.ts` / `agentic.test.ts` (+ `placement.test.ts` / `primitives.test.ts`
> / `edge-and-boundary.test.ts` / `improvements.test.ts`). The `bun run test --filter … <name>` lines below
> are illustrative of WHICH assertion group to run; the shipped equivalent is
> `pnpm --filter @ever-zero/core test <file-or-pattern>`.

---

## 1. Implement a trivial fake `AgentProvider`

```ts
import type { AgentProvider, Output, Delta, StandardSchema } from "@ever-zero/core";
import { makeOutput, partial, final } from "@ever-zero/core"; // shipped constructors (FR-019)

// A trivial always-valid StandardSchema (vendor "fake") — no validator library imported (FR-020).
const fakeSchema: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "fake", validate: (value) => ({ value }) },
};

const fakeAgent: AgentProvider = {
  async generate(): Promise<Output> {
    return makeOutput({ plan: { type: "JobsBoard", props: { jobs: [] } }, schema: fakeSchema });
  },
  async *stream(): AsyncIterable<Delta> {
    yield partial({ jobs: [] });
    yield final(await fakeAgent.generate("" as never));
  },
};
```

> The shipped fakes (`packages/core/test/fakes.ts`) use exactly these helpers — `makeOutput` brands the
> payload `Untrusted<>` (FR-019), and `partial`/`final` build the `Delta` union. A pure render passes NO
> agentic `GenOpts` fields; an Agent that opts into the loop reads `o.tools`/`o.skills`/`o.memory`/`o.stopWhen`
> (all optional, FR-018/FR-022) and still returns the SAME structured `Output`.

**Verify (Conformance A1–A2):**
- `generate()` returns one `Output` whose `plan` is a structured node — never a markup string. (FR-002/FR-004)
- `stream()` ends in exactly one `{kind:"final"}` whose `output` matches `generate()` in kind. (FR-003)

```bash
# shipped: the AgentProvider conformance assertions (A1–A6) run from contracts.test.ts via runAgentConformance
pnpm --filter @ever-zero/core test contracts
```

---

## 2. Prove the model is just a field (Agent-not-Model)

Call `generate(prompt, { model: "openai/gpt-x" })` and again with `{ model: "anthropic/claude-y" }`.

**Verify (A3, FR-001/FR-005):** the returned *shape* and the contract are identical; only content may
differ. Swapping the model never touches the `AgentProvider` contract — the Agent is the handler, the
model is one config field. (§34/§72.2)

---

## 3. Implement a fake `GroundingProvider` and prove the seam is separate

```ts
import type { GroundingProvider, SourceRef } from "@ever-zero/core";

const fakeGrounding: GroundingProvider = {
  async retrieve(query) {
    if (query === "no-match") return []; // well-formed EMPTY result, not a fabricated fact
    return [{ id: "job-1", uri: "content/jobs/robotics.md", dataVersion: "abc123" } as SourceRef];
  },
  // note: NO `embed` — a non-embedding backend is still valid
};
```

**Verify (B1–B5):**
- `retrieve("no-match")` returns `[]`, never an invented `SourceRef`. (Edge case; Principle 5)
- The adapter conforms **with `embed` absent**. (FR-007 optional)
- No retrieval method leaked onto `AgentProvider` — grep the Agent surface: only `generate`/`stream`. (FR-008)
- The built-in data-repo retriever variant conforms with **no external backend** wired. (FR-009)

```bash
# shipped: the GroundingProvider conformance assertions (B1–B5) run from contracts.test.ts via runGroundingConformance
pnpm --filter @ever-zero/core test contracts
```

---

## 4. Swap the Agent and prove orchestration is byte-identical

Register a **second** fake Agent (hosted-style → local-style) behind the same `AgentProvider` token; let
the kernel resolve one winner.

**Verify (D1s/D2s, FR-014/FR-015; Acceptance #3):**
- Exactly **one** `AgentProvider` wins per environment.
- Run the same `(intent, grounding, seed)` through both: the surrounding orchestration
  (resolve → ground → cache → generate → validate → project) is behaviourally identical — only the
  resolved token differs. (§42/§75.3)

```bash
# shipped: the §D seam-resolution & swap-equivalence assertions run from swappability.test.ts
pnpm --filter @ever-zero/core test swappability
```

---

## 5. (Optional) Wire a fake `DecodeBackend` — both structured-output routes

```ts
import type { DecodeBackend, Token } from "@ever-zero/core";

const fakeDecode: DecodeBackend = {
  async complete() { return "raw text"; },
  async *constrain(_p, _grammar) {
    // every emitted token keeps the partial structurally valid against the grammar BY CONSTRUCTION
    yield { id: 1, text: "{" } as Token;
    yield { id: 2, text: '"type":"JobsBoard"}' } as Token;
  },
};
```

**Verify (C1d–C2d, FR-011/FR-012; Acceptance #6/#7):**
- **Route A (local):** a local Agent wrapping `fakeDecode.constrain` yields output structurally valid by
  construction.
- **Route B (hosted):** with **no** `DecodeBackend` resolved, the structured-output guarantee is still met
  via the adapter's provider-mode — and the `AgentProvider` contract is **identical** to Route A.
- The Decode seam is optional: the trio passes with `DecodeBackend` absent. (FR-012)

```bash
# shipped: the DecodeBackend conformance assertions (C1d–C3d) run from contracts.test.ts via runDecodeConformance
pnpm --filter @ever-zero/core test contracts
```

---

## 6. Prove the core imports no vendor (the modularity invariant)

```bash
# shipped: the no-vendor boundary (D4s) is asserted within the edge/boundary + improvements suites
pnpm --filter @ever-zero/core test edge-and-boundary
```

**Verify (D4s, FR-016; §30):** no `@ever-zero/core` source file imports a model SDK, agent framework,
retrieval engine, or decode engine. If any contract names a vendor, that is a defect (NFR-004). The core's
only non-`@ever-zero/*` runtime entry is `@standard-schema/spec` (the vendor-neutral schema *interface*, types
only — FR-020), which is NOT a validator and does not breach the boundary.

---

## 7. (Shipped, optional) Opt into the bounded agentic loop — surface stays two methods

The render Agent MAY run a bounded `call → execute-tools → feed-results → repeat` loop, driven ENTIRELY by
OPTIONAL `GenOpts` fields — no new `AgentProvider` method (FR-018/FR-022; resolves C4). A pure render passes
none of these.

```ts
import type { AgentProvider, ToolSet, StopCondition } from "@ever-zero/core";
import { stepCountIs, ALLOW_ALL_GATE } from "@ever-zero/core"; // default budget + a no-op gate (tests only)

// An Agent that reads the optional fields still returns the SAME structured Output (constrained decoding
// preserved). Every tool/skill/memory access clears the §58 gate; the loop is bounded by stopWhen.
await agent.generate(prompt, {
  tools: myTools as ToolSet,
  stopWhen: stepCountIs(20) as StopCondition, // default if omitted; the §9.1 trajectory budget
  // skills: [...], memory: store
});
```

**Verify (FR-022):**
- The `AgentProvider` surface is STILL `generate`/`stream` only (re-run A5) — the loop is adapter-executed.
- A render passing NO agentic fields behaves identically to before (pure-render path, FR-002).
- Tool/skill/memory outputs fold into the structured `Output` — never free-form markup (FR-004).
- The loop is bounded: `resolveStopCondition(undefined)` returns `stepCountIs(20)` (`DEFAULT_STEP_COUNT`).

```bash
pnpm --filter @ever-zero/core test agentic
```

## 8. (Shipped) Data-repo provenance conventions

```ts
import { dataRepoProvenance, dataRepoUri, normalizeRepoPath, makeSourceRef } from "@ever-zero/core";

const ref = makeSourceRef({
  id: "job-1",
  ...dataRepoProvenance({ path: "jobs/2026/ever.md", dataVersion: "abc123" }), // → datarepo:jobs/2026/ever.md@abc123
  snippet: "Robotics engineer…",
});
```

**Verify (FR-021):** `normalizeRepoPath("../../etc")` strips traversal segments; `dataRepoUri` round-trips
through `parseDataRepoUri`; the `dataVersion` ties the fact to a reproducible repo state (cache key, §75.3).

```bash
pnpm --filter @ever-zero/core test data-repo
```

## Definition of done (maps to the spec checklist)

- [ ] `generate`→`Output` and `stream`→ends-in-`Output` pass for ≥2 fake Agents (FR-002/FR-003).
- [ ] Model swap leaves the contract unchanged (FR-005).
- [ ] Grounding is a separate seam; empty retrieval is well-formed; `embed` optional (FR-007/FR-008/FR-009).
- [ ] One winner per seam; orchestration byte-identical across an Agent swap (FR-014/FR-015).
- [ ] Both structured-output routes satisfy the guarantee with `AgentProvider` identical (FR-011/FR-012).
- [ ] `@ever-zero/core` imports no concrete vendor (FR-016); its only non-`@ever-zero/*` runtime entry is the types-only `@standard-schema/spec` (FR-020).
- [ ] `Output`/`SourceRef` are `Untrusted<>` and described against Standard Schema (FR-013/NFR-007).
- [ ] C4 is RESOLVED additively (bounded loop via optional `GenOpts`, FR-022); C1/C2/C3 are accepted-open (`test.todo`/reserved fields).
- [ ] Optional agentic `GenOpts` fields leave the surface at two methods and fold into the structured `Output` (FR-018/FR-022).
- [ ] Constructor/guard helpers + full Standard-Schema surface ship and import no validator (FR-019/FR-020).
- [ ] Data-repo conventions (`datarepo:` URI, `normalizeRepoPath` traversal-hardening, `dataRepoProvenance`) work (FR-021).
- [ ] The three token refs are exported from `@ever-zero/core` (FR-023).

> Open items the suite cannot close alone (route to Governance): stream-abort behaviour (C1),
> constrained-generation-on-incapable-backend (C2), provenance-on-Output (C3). **C4 (tool-loop-on-surface)
> is RESOLVED additively** — carried as optional `GenOpts` fields, executed in the adapter, surface unchanged
> (FR-022).
