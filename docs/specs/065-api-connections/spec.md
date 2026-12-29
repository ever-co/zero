# Calling a reviewed API operation

An application can publish its own REST API through a projection and independently grant a private agent read access to selected operations on another service. A host must be able to change credentials or provider without changing a prompt or page.

## FR-001 · A small portable contract

Compile a selected operation from a host-reviewed OpenAPI 3 document. Bind a name, a fixed HTTPS base URL and one unique operation ID. Support GET requests with scalar path and query arguments. The host can bind parameters such as an account ID outside model control. Ignore server suggestions from the document. Refuse ambiguous, unresolved and unsupported operations rather than weakening a contract. This is a deliberately constrained consumer. Full schema conversion, webhooks, uploads and writes require their own adapters.

## FR-002 · Scoped access

Expose a single executable tool for that grant. Require both the inference adapter's normal tool gate and an operation-specific host check. Authenticate the active actor at invocation. Resolve a named credential using application or caller identity after validation and authorization. Recheck access after asynchronous resolution. Refuse expired sessions and sends following cancellation. The host may authorize a public API explicitly without a bearer. Never accept caller-supplied headers, endpoints, credentials or reserved arguments.

## FR-003 · Bounded data

Confine paths to the exact reviewed origin and mount, encode path segments and query scalars separately and reject ambiguous path segments. Reject redirects. Apply a deadline covering grant checks, credentials, transport and response streaming. Require bounded JSON. Errors, authorization data and diagnostic bodies must stay out of the model response. Treat results as untrusted evidence. Do not retry on a different account.

## Operating modes

The optional Eve provider can also use its project-owned [OpenAPI connection](https://eve.dev/docs/connections/openapi) and the [Vercel Connect provider](https://vercel.com/docs/connect) for account linking. A native host can use the same named operation through its own credential broker. These grants are independent. Before deployment confirm the selected operation, scopes, account ownership and retention policy.

[Private discovery](../063-turn-composition/guide.md) · [Acceptance tasks](./tasks.md)
