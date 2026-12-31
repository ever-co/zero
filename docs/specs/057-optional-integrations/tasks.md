# Optional integrations and execution providers acceptance tasks

- [x] T001 Verify all categories and inventory identifiers, including non-registry entries.
- [x] T002 Add plan, apply and failure handling, with a CLI path.
- [x] T003 Implement native MCP access and explicit grant checks.
- [x] T004 Add scoped memory adapters and common tests.
- [x] T005 Add multiple sandbox choices with a shared policy test.
- [ ] T006 Verify provider-specific login, provisioning and delivery in isolated live environments.
- [x] T007 Validate the provider index offline and report changed IDs without changing the catalog or executing any provider item.

- [x] T008 List concrete host bindings and driver interfaces offline. Filter by language, capability and local operation. Verify TypeScript exports and Rust features against the actual workspaces.
- [x] T009 Exercise exact plans, unavailable targets, installer isolation and the built CLI. Keep the provider index and public integration counts stable.

- [x] T010 Check a supplied runtime version, lower and upper bounds, setup drift, malformed metadata, safe reporting and legacy ID-only output.
- [x] T011 Reject incompatible or missing selections before launching a provider installer. Exercise the built CLI on an operator-supplied index.
