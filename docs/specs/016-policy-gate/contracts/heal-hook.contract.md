# Contract: Self-healing compile-loop hook — the gate is the failure signal (v2)

**Feature** 016-policy-gate (owns the gate-side hook: the reject signal + same-gate-on-retry +
fallback-on-exhaustion) · **Orchestrated by** `029-self-healing-codegen` (owns the loop controller,
re-prompt/escalation policy, retry-budget N≈3, and the `CompileError` type). **Design** §9.3
("re-prompt with the exact error … bounded retry, N≈3"), §9 ("Validate, then repair, then fall
back"), §58. FR-025–027, NFR-010. Constitution P6.

**The invariant.** When a Tier-3 generation fails a checked stage (transpile / validate / sandbox-load),
the failure is exposed to the heal loop as a **typed, re-promptable signal carrying the exact error
detail** — never a bare boolean. Every retry re-enters the **same** gate under the **same** profile
(healing changes WHICH code is produced, never WHAT is permitted — FR-026, NFR-010). On exhaustion
(N attempts OR the per-request budget) the loop degrades to the gate's existing **safe fallback**
(constrained DSL / Tier-2 template) — the same fallback served on a hard reject (FR-027).

## Shipped shape (as-built — additive alignment)

The exact-error detail is the heal loop's typed **`CompileError`** value, NOT a `detail` field added to
`GateReject`. A validate-stage `GateReject` is **mapped into** a `CompileError` (carrying the gate's
`reason` → `rejectReason` and `ruleId`) so the model repairs against the actual §58 constraint. The
gate's own `GateReject` stays `{ ok:false, reason, ruleId? }`. Shipped in
`packages/runtime/src/tiers/synthesis/{contracts,feedback,heal-loop,attempt,fallback}.ts` and
`packages/plugins/kit-html/src/engine/heal.ts` (`CompileError`, `buildValidateError`/`validateError`,
`isRepromptable`). The `CompileError` type is owned by feature 029.

```ts
type FailureStage = "transpile" | "validate" | "sandbox-load";   // §9.3 — all three feed the same loop
interface Position { line: number; column: number; }              // 1-based
interface SourceSpan { start: Position; end: Position; }

interface CompileError {                 // the exact feedback fed back to the model on a retry (FR-025)
  stage: FailureStage;
  message: string;                       // exact diagnostic — re-promptable iff non-empty + specific
  location?: Position;
  span?: SourceSpan;                     // the offending source span the model repairs (§9.3)
  ruleId?: string;                       // only when stage === "validate": the §58 rule that tripped
  rejectReason?: PolicyRejectReason;     // the gate's reason, carried through (FR-025)
  raw?: unknown;                         // raw diagnostic for observability
}

// The gate seam the loop CONSUMES (it reacts to a reject; it NEVER disables/widens the gate).
interface PolicyGateSeam { gate(js: string, profile: SafetyProfileRef): Promise<GateOutcome>; }
type GateOutcome =
  | { ok: true; manifest?: SriManifest }
  | { ok: false; error: CompileError /* stage: "validate", carries ruleId */ };
```

## Invariants (asserted by the heal-hook harness)

1. **Typed, re-promptable signal** — a validate-stage reject yields a `CompileError` whose `message`
   is a non-empty, specific string (`isRepromptable`), carrying `ruleId`/`rejectReason` for a policy
   reject (FR-025). A bare boolean is insufficient.
2. **Same gate on retry** — every regenerated artifact re-enters the **same** `PolicyGate` under the
   **same** profile; a retry MUST NOT widen what the gate permits nor open a path around it
   (FR-026, NFR-010). The profile is IMMUTABLE across attempts.
3. **Fallback on exhaustion** — on N-attempts-exhausted OR budget-exhausted, the loop returns the
   safe fallback (constrained DSL / Tier-2 template) — never broken code, never the last failing
   artifact (FR-027).
4. **Gate never bypassed** — the loop reacts to a `GateReject` as a failure stage; it never disables,
   widens, or skips the gate (NFR-010).

## Boundary with feature `029-self-healing-codegen`

This feature (016) owns the **gate-side hook**: the gate's `GateReject` *is* the validate-stage failure
the loop reacts to, the requirement that every retry re-passes the same gate, and the gate's safe
fallback as the loop's exhaustion path. Feature `029` owns the **loop controller** (`createHealController`),
the re-prompt / error-feedback templating, the temperature/model escalation policy, the retry-budget
bound (N≈3), and the `CompileError` type + the `GateReject → CompileError` mapping. `029` *orchestrates*
this hook (its CON-001); it never re-implements the gate. The attempt pipeline is
`regenerate → transpile → policyGate.gate → sandbox-load` (`runtime/src/tiers/synthesis/attempt.ts`).

> [NEEDS CLARIFICATION: the minimum reject detail required for a re-promptable heal signal vs. a
> span-less reject (e.g. an internal validator crash) — coordinated with `029`; today a non-empty,
> specific `message` is sufficient to re-prompt (`isRepromptable`). Routed to Governance.]
