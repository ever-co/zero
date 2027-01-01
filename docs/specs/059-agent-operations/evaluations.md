# Conversation evaluations

059 FR-006 · Portable case format v1

Run an ordered set of questions against a **fresh, isolated session per case**. A case describes what to ask and how to grade the answer. The host chooses the runtime, identities, models, stubs, storage, network policy and reporting destinations. A dataset cannot load code, grant tools, contact a URL or select a credential. Use synthetic data with no external effects. Existing render and migration evaluation commands retain their behavior.

## Case contract

1. Validate the entire dataset before opening any session. Accept 1–64 cases with 1–16 turns per case. Use strictly typed fields and reject unknown keys. Each turn needs a message of 1–8,192 UTF-8 bytes and at least one positive check, either `equals` or `includes`. Each list contains 1–16 distinct strings. Limit check strings to 1,024 UTF-8 bytes. Reject empty, ASCII-whitespace-only or ill-formed strings. All comparisons use exact, case-sensitive text with no Unicode normalization.
2. Require a completed text reply for every turn. `equals`, all `includes` and absence of every `excludes` are mandatory. Optional `signals` count literal matches separately. A high score cannot erase a failed gate. Optional `recover: true` also requires the same receipt, status and text after readback. Never resubmit the message to verify recovery. Stop the case on a failed turn, an unavailable required capability or an exception.
3. An optional `limits` object accepts whole nonnegative ceilings for `inputTokens`, `outputTokens` and `costMicros` in millionths of a US dollar. Read one cumulative observation for the isolated session. A missing, invalid or partial required observation cannot pass. Record only the final observation, never add overlapping snapshots. An evaluation ceiling detects overuse after a run. Keep enforcement of actual spending limits in the host.
4. Attempt cleanup even on error. Keep failures of open, execution, readback, usage inspection and cleanup distinct from a content mismatch. Do not retry an uncertain effect. Give the host control of cancellation and deadlines. A pending question or approval must never be auto-answered.
5. Produce versioned JSON and a JUnit projection indexed by case and turn position. Keep provider errors, identities, message text, answer text, file paths and receipts out of both. An observer receives results only. The optional service adapter may also translate supported cases to the provider's own authoring API. Reject unsupported fields explicitly. That provider's own artifacts have separate retention and access controls.

## Acceptance

- T011. Compare one passing case, one deliberate regression and one recovery check using TypeScript and Rust native sessions and a supervised loopback service. Verify exactly one delivery per turn and inspect the same redacted results. Compare the numeric summary, failure locations and JUnit verdicts.
- T012. Exercise malformed cases before opening a session, unknown usage, over-budget snapshots, observer failure, interrupted reads, cleanup failure and privacy of both output formats. Verify that optional service definitions invoke only the public evaluation API.
- T013. Exercise scoped preview deployments and consented live judges separately. Verify reporter permissions, retention, cost reconciliation and deletion before enabling remote reporting.

## Run the same case in each host

Start with public sample text. The case rows are ordered and reports identify them by position. Keep the case file and expected report together under version control. The bundled fixture contains one deliberately incorrect expectation for the garden closing time. Catching it demonstrates that the gate can fail even when the optional signal matches.

```json
[
  {
    "turns": [
      {
        "message": "When does the reading room open?",
        "includes": ["nine"],
        "excludes": ["sunset"],
        "signals": ["reading room", "morning"],
        "recover": true
      }
    ]
  }
]
```

### TypeScript sessions

Pass the runtime's session facet and a booted handle in a host-authenticated context. The same function exercises a native session and a bound service session. The host can also supply its own `EvaluationTarget`, which returns fresh controls and a close function. Keep one case isolated from all others.

```ts
import {
  evaluateConversations, sessionEvaluationTarget, publishConversationReport
} from "@ever-zero/runtime/evaluations"

const target = sessionEvaluationTarget(runtime.sessions, handle)
const report = await evaluateConversations(cases, target, AbortSignal.timeout(60_000))
const delivered = await publishConversationReport(report, [
  ({ junit }) => ci.writeResults(junit),
  ({ json }) => store.writeSummary(json)
])
if (report.failed || delivered.includes(false)) process.exitCode = 1
```

An abort stops further sends. A host whose provider ignores cancellation must also bound its worker lifetime. A timed-out delivery can still have effects. Give the worker a fixture backend, a test principal and an explicit budget. A reporter failure only affects its delivery flag. Store and retry the serialized artifact independently of the evaluated session.

### Rust sessions

```rust
use ever_zero_agent::evaluations::{Case, evaluate_native};

let cases: Vec<Case> = serde_json::from_slice(&input)?;
let report = evaluate_native(&cases, &runtime, &scope)
    .map_err(|_| "invalid cases")?;
let summary = serde_json::to_string(&report)?;
let junit = report.junit();
```

Use a dedicated runtime and test store with appropriate retention. Closing a session does not erase its durable history. Do not log parse errors with raw fixture text. The native adapter does not invent token counts or a price. Implement `evaluations::Session` with the provider's final `usage()` and call `evaluations::evaluate` to enforce ceilings on a metered backend. The cancellation predicate is checked between synchronous operations.

A case can include `"limits": { "inputTokens": 2000, "outputTokens": 500, "costMicros": 1200 }`. A fractional microdollar rounds up. Use a final session observation with a clearly defined billing scope. A missing required reading produces `usage` and an excess produces `budget`. Sessions that fail earlier do not issue an additional inspection. Use the billing provider for reconciliation of failed runs.

### Optional service definitions

The [Eve adapter](https://eve.dev/docs/evals) exports `defineServiceEvaluation(case, sessionOptions?)` from `@ever-zero/plugin-runtime-eve/evals`. Import this subpath only in a provider evaluation project. A host may supply [provider test doubles](https://eve.dev/docs/evals/tool-stubs) in the second argument. The adapter records delivery and content as gates, with signal coverage as a soft score. Cases with readback or cost checks require the session runner and are rejected by this entry point.

The local example uses a fresh service principal to read provider capabilities and refuses a remote target. Its CLI disables configured reporters. The provider can still record its own session events and artifacts. Keep those local and restrict access. Only the portable JSON and JUnit projections have the content exclusions above.

### Check the fixture

Run these commands from the workspace root. The final two commands start local providers one at a time. Neither invokes a hosted model.

```sh
pnpm --filter '@ever-zero-example/agent-loopback^...' build
pnpm --filter @ever-zero/runtime exec vitest run test/evaluations.test.ts
cargo test --locked --manifest-path rust/agent/Cargo.toml --test evaluations
pnpm --filter @ever-zero-example/agent-loopback start
pnpm --filter @ever-zero-example/agent-loopback run test:eval
```

The portable dataset and expected report are `conversation-cases-v1.json` and `conversation-report-v1.json` alongside this guide. The TypeScript and Rust runners compare the same three cases. The separate service definition runs the two-turn positive case through the provider CLI with four required checks and two soft scores.
