# @ever-zero/plugin-agent-workspace

Optional per-turn text files for an authorized agent. Expose read, search and draft operations through a scoped catalog. Require a host review before saving. There is no shell, host filesystem or publication permission in the tool set.

- [Select a catalog and review a change](../../../docs/specs/069-agent-workspace/guide.md)
- [Limits, version format and acceptance cases](../../../docs/specs/069-agent-workspace/spec.md)
- [Rust implementation](../../../rust/agent/src/workspace.rs)

The main entry exports `Workspace` and the storage interface. The optional `/sqlite` entry opens a private local store shared with Rust. Use `pnpm --filter @ever-zero/plugin-agent-workspace test` to exercise a native conversation, the shared operation fixture and the storage adapter.

Use [readWorkspaceFiles](../../../docs/specs/069-agent-workspace/service.md) to import an approved set of text streams. It rechecks the full grant and fails if a file is missing, invalid, oversized or cancelled. Enforce link boundaries and read limits at the source.
