# Reviewed conversation handoff

A reader asks a private assistant about the library garden. They want a second assistant to draft a visit plan. They select “closes at sunset” from a completed answer, choose an authorized destination and approve the question and excerpt together. The destination receives one new question and one file called `evidence.txt`. A follow-up stays in that destination. The source remains available to its original owner.

## Contract

1. The authenticated server supplies the application, tenant, principal, idempotency key and two distinct binding IDs. Resolve one provider and session per binding on the server. Rotate IDs on reassignment. A new destination needs a reserved, private ID. For an existing thread check the full audience, including anyone with history access.
2. Check both permissions on every attempt. Recover exactly the named receipt from the authorized source. Accept only a completed text reply containing the exact nonblank excerpt. Reject missing, pending, cleared or unrelated receipts. Never fall back to the last answer or a stream preview.
3. Require a host decision about this exact source, receipt, destination, mode, question and excerpt. Both text fields allow at most 8,192 UTF-8 bytes each. A matching substring establishes provenance only. The reviewer must check for private data and agree to the receiving provider's retention and audience. Treat file contents as untrusted input.
4. Reserve the handoff in the action ledger before creating or attaching the destination. Check both grants again before opening and before dispatch. Require a fresh, empty destination in new mode. An existing thread keeps its own history. Queue the question with only the approved UTF-8 bytes as `text/plain`. Exclude the source prompt, remaining text, tool messages, attachments, session credentials, approval decisions and interaction state. The destination applies its own policy and may pause for input.
5. Persist the destination receipt in a private host journal at admission. Return a fixed status only. Keep both sessions and their retention decisions independent. A revoked reader cannot see a cached success. A pending result describes the first admission and is never a substitute for private progress reads.

## Replay across workers

Use one [action ledger](./portable-receipts.md) per trusted deployment. Encode each array as compact JSON in UTF-8 without Unicode normalization. The scope tuple is `["transfer:v1",application,tenant,principal,idempotencyKey]`. Hash `[source,destination,mode,receipt,question,excerpt]` with SHA-256 for the fingerprint. The delivery key is SHA-256 of `[serializedScope,fingerprint]`, with both values strings and hashes in lowercase hex. The shared SQLite adapter hashes scope and fingerprint again at rest. The action body contains only a status word.

A changed question, binding or excerpt under the same key conflicts. A concurrent caller can see a pending reservation. A failed journal write or ambiguous delivery requires reconciliation. Never allocate a replacement thread on a timeout. Keep the reservation and private journal at least as long as retries are possible. The host owns cleanup of an unused reserved session. A durable status does not make an external side effect atomic.

## Acceptance

- Exercise a new destination, an existing thread, a refused membership and a duplicate through both host languages.
- Check exact bytes including Unicode, rejection of a partial or missing source, destination policy and loss of permission during review or attachment.
- Cross the native and service provider boundary with a real, local service. Verify the destination descriptor, receipt and turn count.
- Exchange replay records between TypeScript and Rust using the private ledger. Refuse a changed destination under the same key.

## Bind the operation

In TypeScript, import `transferConversation` and `TransferHost` from `@ever-zero/runtime`. Provide `authorizeSource`, `authorizeDestination`, `source`, `destination`, `review`, `accepted` and an action ledger. Each callback receives the same frozen request. The source must recover by receipt. The destination needs inspection, queue delivery and plain text attachments. Use a reserved binding even when a service creates the physical session on demand.

```ts
const status = await transferConversation({
  application, tenant, principal, idempotencyKey,
  source: originalBinding, destination: reservedBinding, mode: "new",
  receipt, question: "Draft a visit plan.", excerpt: "closes at sunset",
}, host);
```

With the Rust web crate's optional `transfer` feature, call `Transfer::run` with two native runtimes, a `TransferPolicy` and a mutable `SqliteActionLedger`. Use the same verified scope and select a unique session name per binding. Different providers and stores can back the two runtimes. `Transfer::keys` supplies the receipt key and delivery ID for reconciliation. The file provider must opt in to attachments. The host can keep the Rust document application independent by leaving this feature disabled.

`completed` records a settled delivery. For `pending`, look up the destination receipt, outstanding prompt or ledger reservation. A full ledger can also defer admission. A `conflict` requires resolving an inconsistent request. Correct `invalid`, `unsupported` or `denied` before making a new authorized request. Stop automatic dispatch on `indeterminate`. Use the private journal to determine what the destination admitted. Never publish a status without authorizing the caller.
