# 075 · Model context windows

## Outcome

Switching to a smaller model must never send an over-budget prompt or change the reader's stored history. A host selects a local counter suitable for the receiving model. A private application may reserve separate space for the reply, fixed instructions and provider framing.

## Requirements

- **FR-001.** Make the profile optional. Validate positive window and output sizes, nonnegative overhead and a positive remaining input allowance. Reject missing, invalid or failed counts. Treat the configured reply size as reserved space. Provider output enforcement and accounting remain independent.
- **FR-002.** Start with the byte-limited, permission-filtered exchanges and optional [summary](../063-turn-composition/recap.md). Count the entire candidate after each change. If it does not fit, omit the summary first, then the oldest remaining complete exchange. Never keep a fragment, skip a newer exchange to recover older text, truncate the current request or send an extra model call for measurement. If the current request alone does not fit, settle the turn without inference. Do not retry an effect to save tokens.
- **FR-003.** Count current input, attachments, decisions and relevant host instructions. Counters are private, trusted, synchronous local functions. They must not receive session IDs, receipt IDs, credentials or grants from the host. A measurement cannot change the active request. Settlement, expiry, cancellation and authorization remain in force. Re-evaluate corrections, model changes and continuations. Replaying a receipt makes no selection, measurement or inference call.
- **FR-004.** Let each Rust provider supply a window after routing. Preserve progress, file capability, recap support, token ceilings and cooperative interruption. A rejected route cannot redirect input to an unapproved provider.
- **FR-005.** Guard the actual TypeScript inference call on the receiving route, including tool steps, streaming and repair. Count prompt data, tool definitions and output shape separately from provider transport metadata. Enforce the lesser of the request and configured output caps. Reject an unknown profile. Do not use a failover route to bypass a local refusal.
- **FR-006.** Keep the four lifetimes distinct. Context selection affects only the next call. Compaction may summarize retained content. Forgetting follows the storage policy. Recorded usage comes from the provider. A local count alone cannot establish billing.

- **FR-007.** Offer separately installed local tokenizers for the same two public vocabularies in TypeScript and Rust. Measure ordinary text, even when it contains a special marker. Keep tokenizer dependencies and vocabulary loading off the default path. Compare counts for matching UTF-8 input across both languages. These checks cover text tokenization only.

## Acceptance

Use [shared cases](./cases-v1.json) with deterministic local counters, then inspect the actual payloads at the provider boundary. Verify cached replies after shrinking the model view. Exercise streamed and corrected turns. Keep provider-specific encoders in host bindings. See the [host guide](./guide.md) and [delivery tasks](./tasks.md).
