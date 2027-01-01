# Native continuations

062 FR-009 · [Caller and receipt requirements](./spec.md) · [Conversation input](../059-agent-operations/conversation-input.md)

A Rust application may configure a versioned policy on the runtime. Evaluate the policy before reserving a new text delivery. A request pauses before inference. The private journal keeps the generated interaction ID, receipt, deadline, policy version and bounded prompt. Hosts derive scope on every operation. They do not accept a version, principal, deadline or approval grant from the client.

- Restore only a pending request matching the current policy and identity. Check expiry on read and again after validation. The owner can cancel an exact active receipt. Withdrawing one prompt requires its interaction ID.
- Accept one typed answer. Approval uses approve or deny. A question accepts bounded text or a listed choice. Pass the answer to generation as separate untrusted data. Sign-in and budget requests require an independent, live host check. A continue button by itself grants nothing. A declined request must never invoke the provider.
- Verify with read-only checks. Reserve the transition to running by conditional write before generation. Two workers may validate concurrently. Only one can dispatch. Keep an answer fingerprint for idempotent retries, excluding response text from stored history. Reject changed, expired, withdrawn and foreign answers. Erase the prompt and answer fingerprint on clear.
- After a crash consult the receipt. An active reservation does not entitle another worker to regenerate. Cancellation fences late writes. A host must still stop external work and reconcile effects separately.
- Exercise the same policy decisions using memory and SQLite on both language paths. Preserve existing providers and leave control ownership with the host.

## Host sequence

Configure `runtime.with_interactions("library-v1", 60_000, policy)` for a 60-second lifetime. A policy implements `InteractionPolicy::request` and `validate`. Its default `verify_prerequisite` refuses both account and allowance checks. Only opt into `AgentProvider::enforces_token_limit` when the provider enforces `turn.continuation.max_tokens`. Read question answers as untrusted data from `turn.continuation`. Do not place account grants or verification results into model context.

Use `pending(&scope, session)` on a fresh handle after `Status::AwaitingInput`. Post `Answer::Option("approve")`, `Answer::Option("deny")`, a listed choice, or `Answer::Text(value)` to `respond` with the exact ID. Prerequisite requests use `continue` or `deny`. A changed policy version hides an older prompt. The owner can still call `cancel` on its exact receipt.

Run [the shared decisions](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/062-rust-agent/continuations-v1.json) on memory and SQLite with the native TypeScript tests and the Rust `continuations` test. Each case starts with a new session. Check zero model calls on invalid, rejected, stale, withdrawn, foreign and cancelled answers. Completed answers and identical replays share one receipt and one provider call.
