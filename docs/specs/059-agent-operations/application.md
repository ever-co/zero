# A private conversation on a public site

A host can publish public documents, keep authenticated views out of static output and bind a server action to a conversation. Use the same authorization code when a body or its idempotency key is replayed. A caller never supplies a service origin, action name or session ID through the message body.

## Requirements

- Resolve the authenticated actor and the current conversation grant on every request. Scope grants to the exact endpoint, tenant, caller and server-owned conversation. Revalidate CSRF and origin. Reject extra input keys, blank messages and oversized text before dispatch.
- Use `createServerAction` with a separate ledger per conversation or unique URL per conversation. Durable applications need a shared backing store and independent effect deduplication. Retire a ledger when a conversation changes. Do not retain private receipts past policy expiry.
- Send only the validated text and the operation key to a bound `ConversationControls`. Store the accepted receipt on the server for [recovery](./recovery.md). Return a small response with status and untrusted text. Handle questions through a separate authenticated flow. Never embed raw provider events, credentials, interaction URLs or approval decisions in a public document.
- Test one action twice, a changed body under the same key, revoked access, an unknown principal, and a cross-origin request. Assert one provider call and one invalidation. Exercise the same contract against native and service sessions.

### Verification

Run the offline `apps/e2e/test/portable-conversation.e2e.test.ts` scenario. The service uses the installed client with a deterministic HTTP transport. Neither path requires a hosted model. A host must provide real identity verification, authorization, a CSRF implementation and confidential durable storage before deployment.
