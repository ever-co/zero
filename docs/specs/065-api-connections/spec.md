# Calling a reviewed API operation

An application can publish its own REST API through a projection and independently grant a private agent read access to selected operations on another service. A host must be able to change credentials or provider without changing a prompt or page.

## FR-001 · A small portable contract

Compile a selected operation from a host-reviewed OpenAPI 3 document. Bind a name, a fixed HTTPS base URL and one unique operation ID. Support GET requests with scalar path and query arguments. The host can bind parameters such as an account ID outside model control. Ignore server suggestions from the document. Refuse ambiguous, unresolved and unsupported operations rather than weakening a contract. This is a deliberately constrained consumer. Full schema conversion, webhooks and uploads require separate adapters. A write requires a separate explicit binding.

## FR-002 · Scoped access

Expose a single executable tool for that grant. Require both the inference adapter's normal tool gate and an operation-specific host check. Authenticate the active actor at invocation. Resolve a named credential using application or caller identity after validation and authorization. Recheck access after asynchronous resolution. Refuse expired sessions and sends following cancellation. The host may authorize a public API explicitly without a bearer. Never accept caller-supplied headers, endpoints, credentials or reserved arguments.

## FR-003 · Bounded data

Confine paths to the exact reviewed origin and mount, encode path segments and query scalars separately and reject ambiguous path segments. Reject redirects. Apply a deadline covering grant checks, credentials, transport and response streaming. Require bounded JSON. Errors, authorization data and diagnostic bodies must stay out of the model response. Treat results as untrusted evidence. Do not retry on a different account.

## FR-004 · Confirm one change

Expose one reviewed POST operation with a required, closed, flat JSON object, typed scalar arguments and an explicit application or caller identity. The host can bind body fields as well as parameters. Require a host-issued request key and account binding, a live operation grant and a separate confirmation of the exact caller, credential slot, account, target and serialized body. Pass these values only to trusted host callbacks. No model argument can authorize an effect. Check the approval deadline again after credential resolution. A credential renewal must preserve the bound account.

## FR-005 · Bound delivery and replay

Reserve one effect per actor and host request key through the action ledger. Reject any changed operation, account, endpoint or body under the same key. Issue at most one HTTP request within the receipt retention window. Send a stable provider idempotency key and reject redirects. Never expose upstream content. Record only an acknowledgement or a fixed failure. A timeout, failed transport or abandoned process requires reconciliation. Never infer that a failed read allows another write. Require fresh authorization and matching confirmation even to read a prior acknowledgement.

## FR-006 · Account lifecycle and subscriptions

Keep login and refresh state in the host's credential broker. Model an expiring grant with a stable account and distinct authorization generation. Exercise refresh coalescing, disconnection during refresh and a new authorization for the same account. Select subscriptions only from the host registry. Authenticate the exact callback bytes before parsing, bind verified events to a live account and topic, and deduplicate by provider delivery identity. Never let callback content choose its own recipients.

## Operating modes

The optional Eve provider can also use its project-owned [OpenAPI connection](https://eve.dev/docs/connections/openapi) and the [Vercel Connect provider](https://vercel.com/docs/connect) for account linking. A native host can use the same named operation through its own credential broker. These grants are independent. Before deployment confirm the selected operation, scopes, account ownership and retention policy.

[Private discovery](../063-turn-composition/guide.md) · [Acceptance tasks](./tasks.md)

## FR-009 · Subscription admission across workers

Use a [shared registration](./registrations.md) for a host-selected event consumer. Keep a stopped subscription closed across process changes and delayed provider responses. Block deliveries after a gap until the exact paused version has been reconciled. Check current account authority and a finite expiration independently of stored state.
