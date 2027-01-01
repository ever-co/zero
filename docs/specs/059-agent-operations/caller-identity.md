# Caller identity on service sessions

## FR-001, FR-002, FR-005

A service health check and an interactive user operate with different grants. A multi-user host must authenticate every route before resolving a session. The host can provide a per-caller credential source to the optional Eve adapter when constructing the runtime. Do not select credential sources, origins or accounts from a message, fact or model result.

- Resolve the verified application, tenant and principal from request-local state. Bind a handle to all three at creation or attachment. Recheck that scope before and after an asynchronous credential lookup. Fail closed if identity changes or the source fails.
- Acquire a short-lived bearer for the intended service and principal before each outgoing request, including observation and closure. An absent credential is a denial. Suppress provider diagnostics from credential acquisition. Never fall back to a boot credential. Require an authenticated service that authorizes sessions by principal. A client cannot independently prove ownership of a remote ID.
- Use HTTPS or loopback. Reject redirected credential-bearing requests. Keep the health probe separate. The host uses a trusted credential source for a configured origin. Provider initialization must not contact a dynamic identity service until a user operation.
- Keep shared-credential mode available for an operator-owned single-user service. A host running in this mode must enforce its own session access grants. When a provider has no per-user authentication mechanism, isolate its project and credentials per trust boundary.

## Verification

Run the installed service client with a deterministic HTTP transport. Distinguish probe and caller credentials. Rotate the caller token, reattach and read using the latest grant. Switch caller on an existing handle, revoke access during credential resolution and test missing credentials. No denied operation may dispatch to the service. Test closure under the original caller.

[Private conversation actions](./application.md) · [Session requirements](./spec.md)

The `examples/agent-loopback` service also checks two distinct user identities on one running project. The first opens a session with an inline document. A second authenticated user must be unable to read the original session, including through a newly attached handle. A failed authorization must leave the original receipt readable to its owner. The test uses an in-memory credential source and the actual HTTP channel with a deterministic model.
