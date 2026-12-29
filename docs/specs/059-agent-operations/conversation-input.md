# Private session input and inspection

## Contract for FR-001, FR-002 and FR-005

A host binds a conversation to the authenticated application, tenant and principal. Files and inspection are separate optional capabilities. The host checks both before rendering their controls. Choosing a runtime must never silently discard an attachment or send it to a different runtime.

| Boundary | Required behavior |
|---|---|
| Input | The caller passes a message and one to eight inline files. Copy before queuing. Reject empty, oversized and duplicate files, paths, active markup and unsupported media before submitting work. Never follow a URL or accept a local path. |
| Admission | Record the delivery receipt using the same acceptance callback as a plain turn. A native idempotency key binds the ordered file names, media types and content as well as the message. An approval applies to the submitted payload only. |
| Interpretation | Attachments are untrusted evidence. The native text path uses bounded UTF-8 data for the current turn. A binary-capable service owns its sandbox, storage, parsing and file lifetime. A declared media type is not proof of safe contents. |
| Inspection | Read through the current session binding. Return private turn IDs, receipt IDs, user text, committed assistant text, file descriptors, outstanding interaction IDs and optional aggregate usage. Return no raw file bodies, remote links, path references, principal details, reasoning, credentials, tool output or interaction answers as separate fields. Message and reply text can itself contain sensitive content. |
| Recovery | Inspection never submits work. Distinguish an in-progress turn from a completed one, including an outstanding request for input. A handled receipt may recover a final answer. A delivery that only paused the turn cannot. |
| Retention | A native conversation drops the decoded input after completion, cancellation or failure. Clear also removes the descriptors. Managed retention follows the project's own policy. A local clear is never a guarantee of upstream deletion. |

## Acceptance

1. Attach a document to a native turn. Change the caller's buffer before admission. Only the original document may be used. Retry with different bytes under the same key and expect a conflict.
2. Submit an inline file through an installed service client. Inspect a paused turn, answer it, reconnect and inspect the completed result. Include a real service round trip with token accounting.
3. Reject unsupported media, malformed UTF-8, path-like names and excessive data before any provider call. Refuse reads under a different owner or after closing the handle.
4. Keep file input out of public routes, caches and telemetry. A host must authorize the upload, check its content and apply its own retention policy before using this API.

[Session requirements](./spec.md) · [Recovery](./recovery.md)

## Requiring an account or a token allowance

A native policy can require a named connection or request a bounded output-token allowance before the next inference. Give the policy a versioned ID. Only a trusted host can configure its decision callbacks. Use `optionId: "continue"` to ask the host to verify the prerequisite or `optionId: "deny"` to cancel. A browser answer cannot establish either prerequisite. No credentials, amounts or redirect destinations are accepted in the answer.

1. Authenticate the user separately. Resolve the connection name to an application-owned route and finish any account linking privately. The server verifies that the active owner holds the named grant. For an allowance, verify a host-held reservation bound to this turn, scope, policy and token count. Read-only validation can run concurrently.
2. Missing verification fails closed. Authenticate again after the asynchronous check. Reject a changed policy, expired request or stale version before generation. A denial must work even when the external service is offline.
3. Only the successful reservation of the session version can start inference. Cap the requested token count at the session limit. Keep the reservation until completion or reconciliation. A token hint to a model is not a financial guarantee. Use an enforcing model gateway or host meter for hard spending limits.
4. Never interpolate a connection name, token balance or callback into the model prompt. The external service adapter continues to own its own interactive prompts and callbacks. Do not send a native option ID to a different provider.

## Restore open questions

059 FR-002, C02. An authenticated host may use `inspect()` after a refresh or a restart. Each visible turn still carries its pending IDs. If supported, `prompts` contains bounded, plain-text descriptions of active questions, approvals and prerequisites. A description includes the interaction ID, kind, prompt, available options and whether a free-text answer is accepted. Render text with escaping. No option is preselected.

Never send a raw provider request to the browser. Exclude authorization URLs, codes, callback addresses, caller identity, provider metadata, tool arguments and delegated origins. A sign-in description uses a generic prompt. Send the user through the host's authenticated connection flow separately. Keep unsupported kinds and malformed descriptions out of the list. An ID without a displayable prompt requires a separate host interface.

An advertised choice confers no authority. Resolve the caller and session again before answering. Use the ID from the current view and exactly one of `optionId` or `text`. The current approval policy must still allow the action, and a connection or spending requirement still needs independent verification. Never store these responses in public output or telemetry.

The [Rust attachment host](../062-rust-agent/attachments.md) and native TypeScript runtime execute the same 26 admission cases. Both support [versioned input decisions](../062-rust-agent/continuations.md).
