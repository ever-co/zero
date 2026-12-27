# Contract sketch: the structured `Output` against a swappable Standard-Schema

**Feature 002 · `packages/core/src/agent/output.ts` + `schema/standard-schema.ts` (target)**

Grounded in Appendix L.3 Table 36 — "json-render catalogs are Zod; **Standard Schema keeps the
validator swappable**" — and §16 / Table 18 ("the same field definitions feed REST, … MCP").
Constitution baseline: "Standard Schema (Zod)." (**FR-013**, Acceptance #8.)

The point of this sketch: the **same field definitions** describe the Agent's `Output` AND feed
validation — and the validator (Zod by default) is replaceable without changing the `AgentProvider`
contract. `@ever-zero/core` depends on the **Standard-Schema interface**, not on Zod (NFR-004).

---

## The description layer (validator-agnostic)

```ts
// packages/core/src/schema/standard-schema.ts
// The validator-agnostic interface the shapes are described against. Zod, Valibot, and ArkType
// all expose this shape; @ever-zero/core depends ONLY on the interface (FR-013, Appendix L.3).
export interface StandardSchema<T> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string; // e.g. "zod" — recorded, never imported by core
    validate(value: unknown):
      | { value: T }
      | { issues: ReadonlyArray<{ message: string; path?: PropertyKey[] }> };
  };
}
```

> **Shipped (FR-020).** `@ever-zero/core` ships the full `~standard`-compatible surface — `StandardSchema`
> with separate `Input`/`Output` generics, `StandardSchemaV1`/`StandardSchemaProps`/`StandardSchemaIssue`/
> `StandardSchemaResult`/`StandardSchemaSuccess`/`StandardSchemaFailure`, the `InferInput`/`InferOutput`
> helpers, the guards `isStandardSchema`/`isSchemaSuccess`/`isSchemaFailure`, the `getSchemaVendor` reader,
> and the `validate`/`validateSync` runners (which only call the schema's own `validate`). The core declares
> `@standard-schema/spec` as a TYPES-ONLY dependency and re-declares a structurally-compatible subset
> locally, so it carries zero runtime validator import.

## `Output` described against it

```ts
// packages/core/src/agent/output.ts
import type { StandardSchema } from "../schema/standard-schema";
import type { Untrusted } from "../untrusted";

// PlanNode is the abstract UI plan / IR node. The CONCRETE catalog (json-render) is feature 004
// behind the RenderEngine provider — NOT imported here, so the core stays catalog-agnostic
// (D4, FR-016, Appendix L.3/L.5: wrap pre-1.0 json-render behind an adapter).
export interface PlanNode {
  readonly type: string; // must resolve in the resolved component kit (feature 004)
  readonly props: unknown; // validated against the kit's schema for `type`
  readonly children?: readonly PlanNode[];
}

// Shipped: the inner shape is factored out as `OutputPayload`; `Output` is its Untrusted brand.
export interface OutputPayload {
  readonly plan: PlanNode; // the structured UI plan / IR (never free-form markup) — FR-004
  readonly schema: StandardSchema<unknown>; // the schema the plan was validated against — FR-013
  // readonly provenance?: readonly SourceRef[]; // OPEN: clarification C3 (reserved in output.ts)
}
export type Output = Untrusted<OutputPayload>;

export type Delta =
  | { readonly kind: "partial"; readonly patch: unknown } // increment toward the Output
  | { readonly kind: "final"; readonly output: Output }; // terminal: the complete Output

// Shipped helpers (FR-019), pure and validator-free:
//   makeOutput(payload) → Output     partial(patch) / final(output) → Delta
//   isFinal / isPartial / isDelta    isPlanNode / isOutputPayload (runtime "structured, not prose" guards)
```

---

## Default validator binding (lives in an ADAPTER, not in core)

The hosted default adapter (`provider-ai-sdk`, feature 007) supplies the Zod schema via AI SDK 6
`Output.object` (Appendix L.2). This is shown here only to demonstrate the swap point — it is **not**
part of `@ever-zero/core`:

```ts
// packages/plugins/provider-ai-sdk/... (NOT core) — Zod is the DEFAULT validator, swappable.
import { z } from "zod"; // allowed ONLY in the adapter (FR-016)
const JobsBoard = z.object({ type: z.literal("JobsBoard"), props: z.object({ jobs: z.array(/*…*/) }) });
// AI SDK 6: generate({ output: Output.object({ schema: JobsBoard }) }) → a structurally-valid Output.
// Swapping z for valibot/arktype changes ONLY this adapter; AgentProvider + Output are untouched.
```

For the **local** route, the same `StandardSchema` is lowered to a `Grammar` and fed to
`DecodeBackend.constrain` (XGrammar / llguidance) — same field definitions, different engine, identical
`AgentProvider` contract (D8; FR-011/FR-012; Acceptance #6/#7).

---

## Invariants this sketch encodes

- `Output.plan` is a structured IR, never free-form markup (**FR-004**, Principle 3).
- `Output.schema` is a `StandardSchema`, so the validator is swappable without touching the contract
  (**FR-013**, NFR-004).
- The concrete IR catalog (json-render) is **not** imported by `@ever-zero/core` (**FR-016**, D4).
- `Output` is `Untrusted<>` — validated and policy-gated before render (**NFR-007**, Appendix F).
- **Shipped (FR-019):** `makeOutput` brands the payload `Untrusted<>`; `isPlanNode`/`isOutputPayload` are the
  runtime guards the conformance suite uses to assert "structured, not prose" (FR-002/FR-004).
- **Shipped (FR-022):** when the Agent runs the optional bounded loop (driven by `GenOpts.tools`/`skills`/
  `memory`/`stopWhen`), tool/skill/memory outputs fold into THIS same `Output` — constrained decoding is
  preserved, so a tool-using render is no less structured than a pure one.
