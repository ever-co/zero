# One change across two hosts

A TypeScript application can prepare a write from an approved OpenAPI document. A Rust host can prepare the same write from an application-owned route and typed scalar fields. Use `ever_zero_web::changes` with the optional `sqlite` feature. Both hosts require the account grant, the current user, an approval of the exact digest and an operation-specific validation decision. Approval is separate from authentication.

## FR-007 · Request identity

The host supplies a canonical ASCII HTTPS URL, including any query string. Use the same path and query encoding on both hosts. Restrict field names to the common ASCII subset. Serialize the flat JSON object with sorted keys, compact separators, UTF-8 string literals, booleans and safe integers. Bind hidden account fields before serialization. Do not normalize human text.

The scope is the compact JSON array of `"api.write.v1"`, application, tenant, principal and host request key. The intent digest is lowercase SHA-256 over the UTF-8 encoding of the compact JSON array containing the scope string, operation ID, `"POST"`, full URL, serialized JSON string, credential name, mode, external account and authorization generation. Both hosts pass the same scope string and digest through the [action ledger](../059-agent-operations/portable-receipts.md). A delivery counts as accepted only when the stored status is 200 and the private marker is `accepted`.

## FR-008 · Independent authorization

A Rust host supplies the exact route policy and expected fields, credential resolver and HTTPS transport. Resolve only after a live grant and approval check. Verify the resolved account and generation and repeat admission before sending. Use the intent digest as the remote idempotency key. Acknowledge only accepted HTTP status, discard response bytes and reject redirects. Apply a transport deadline. Recheck access after delivery and on replay. A transport failure can mean the effect happened. Reconcile against the backing service before considering another request.

## Acceptance

- [x] T010 Exercise both directions through separate processes and one SQLite file. Require exactly one transport call for the same key. Verify a changed body under that key is refused.
- [x] T011 Deny mismatched credentials, changed host access, expired and foreign approval, and ambiguous retries. Verify no exchange during preview. Keep the public Rust web host usable without SQLite.

[TypeScript guide](./guide.md) · [Account bindings](./accounts.md)
