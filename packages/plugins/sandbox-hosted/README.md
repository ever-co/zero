# @ever-zero/sandbox-hosted

Shared execution helpers for optional server sandbox providers (057 FR-005). This library registers no plugin and loads no SDK. Install the selected backend package in the host.

A host supplies a GatePass and a trusted accessor for the corresponding compiled JavaScript. The provider enforces the lower of the timeout defaults and the per-run budget. The instance is stopped on completion, failure and timeout, including late arrivals after a cancelled create. Provider-side limits protect a run if the caller disappears. A deadline covers provisioning and execution. Teardown can take additional time.

Use literal DNS hostnames. Empty grants deny egress. Unsupported CPU, memory and output caps fail before any remote call. The API returns status only. The caller must enforce policy on any additional artifacts it retrieves.

## Persistent workspaces

The optional `@ever-zero/sandbox-hosted/sessions` entry exports `sandboxSessions`, `SessionDriver` and `sqlitePlacements`. Bring a trusted driver and a private journal. [Host a persistent workspace](../../../docs/specs/072-sandbox-sessions/guide.md) covers authorization, retries and teardown on both hosts.
