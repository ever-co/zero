# Optional integrations and execution providers

An application can choose a channel, connection, extension, memory backend or trace destination by a stable category and ID. Multiple categories may use the same service name. The host never infers an installation from a prompt.

- FR-001. Resolve exact IDs offline. Report the package, protocol or installer and distinguish templates and reviewed source from registry items. Reject traversal, custom registry URLs and unknown names. Discovery never installs dependencies.
- FR-002. Generate a reviewable installation plan. Execute only an explicitly selected item against an operator-owned build project, outside the data repo, using argument arrays. Skip provisioning, deploys and authorization. Surface incomplete setup and unsupported providers clearly.
- FR-003. A native MCP client may use a documented HTTPS destination with a caller-provided credential resolver, explicit tool grants and a gate before execution. Preserve workspace-specific endpoints. Fail closed on missing configuration, unapproved calls and protocol errors.
- FR-004. Memory providers implement a common read, write, list and forget contract. Scope storage by application, tenant and principal before any operation. Treat recall as untrusted. Keep public response caching separate. Test prefix collisions, path escapes, isolation and persistence.
- FR-005. Add optional isolated execution adapters behind 054. Enforce egress, timeouts, gated inputs, teardown and least privilege. Reject unsupported policy. No permissive substitution. Test using injected SDKs plus opt-in live cases.
- FR-006. Keep extra provider tools and setup variants discoverable through an explicit extended listing. Browser identity changes and source-editing extensions require operator review. Planning never activates a tool or grants access.

### Acceptance

An offline installation can enumerate integrations without credentials. A selected item yields one unambiguous operation. Credentials stay out of command lines and manifests. Two independently configured memory stores or sandbox backends pass a common test with no hosted service required.

[Delivery plan](../056-portable-agent-runtime/plan.md) · [Acceptance tasks](./tasks.md)

## FR-006 · Keep a provider catalog current

A host can check an operator-supplied service registry index against the offline directory with `0 integrations check <file>`. Validate the provider name and a bounded list of unique category/name identifiers. Count registry installs and separately configured items. Exclude external scaffolds and linked source projects. Report additions and missing items in sorted order. Never install, follow a link, load code, forward any arguments or activate a new grant during this check. Reject invalid or oversized indexes and distinguish drift from malformed input. With no version flag a successful check concerns identifiers only.

## Selecting host bindings

- FR-007. Enumerate host choices for conversation, storage, private notes, read-only recall, short-lived sandboxes, persistent workspaces, public pages and publishing independently of the optional service directory. Use exact `host/<role>/<backend>` IDs. Keep default directory, extended inventory and upstream index comparison stable. An item in the host list is a code binding, never evidence of a connected or reachable account.
- FR-008. Filter by language and by whether the component itself can work locally. Separate concrete adapters from interfaces that require an application implementation. Report the package or crate, entry point, feature where required and the host's obligations. Reject incompatible choices. A query cannot infer a missing adapter, forward a URL to a package manager or turn a host driver into an installed provider.
- FR-009. Resolve an exact selection to a reviewable host plan. Keep discovery and planning usable before project boot. Never run setup or grant access from a host plan. Check names against workspace exports and features in automated tests. Smoke-test the CLI using both languages and a deliberately unavailable combination.

## Optional runtime compatibility

- FR-010. Keep the existing ID-only report stable. Accept a stable provider version on an explicit check. Compare the supported runtime line and all supplied item requirements, including lower and upper bounds. Count requirements that are absent separately. Report unsupported requirement syntax and changes to hidden setup variants by ID only. Return a changed report on incompatibility, unknown constraints or a changed setup classification. Never evaluate provider expressions or copy arbitrary registry metadata to diagnostics.
- FR-011. Let an operator attach a local registry index to an installation. Use the actual installed runtime version in the separate build project. Require the selected ID to be present, offered for installation and compatible. Other entries cannot change its eligibility. Keep the installer arguments fixed. Reading an index must never supply an executable path or an alternative destination. This check covers declared compatibility only. It cannot certify or pin the installer’s remote content.
