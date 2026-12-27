/**
 * @ever-zero/core · git/index.ts — the single stable source-layer git-contract entry (008-git-providers).
 *
 * Re-exports the FULL source-layer GitProvider / DataSource type contract — the capability tokens
 * (`Capability`/`CapabilitySet`), the data-plane values (`DataVersion`/`TreeEntry`/`RepoTree`/`Blob`/
 * `CommitFile`/`CommitInput`/`CommitResult`), the auth-by-reference handle (`GitAuth`), and the
 * control-plane I/O shapes (`PullRequest*`/`Webhook*`/`CheckInput`/`Release*`/`Repo*`) — so
 * `@ever-zero/git-core` (and, transitively, every git-* adapter) consumes ONE import surface
 * (`@ever-zero/core/git`). The names/shapes are byte-identical to the contract `@ever-zero/git-core` previously
 * owned; only the canonical home moved (§35, §72.1, Appendix J Listing 22).
 *
 * Exposed on its OWN subpath, not the flat `@ever-zero/core` entry, so the structured `DataVersion`
 * interface here does not collide with the opaque `DataVersion = string` grounding stamp the main
 * entry exports. PURE TYPES — NO Git host SDK, no vendor import (CON-001, Constitution Principle 8).
 */

export type {
  // capability tokens (§35, §72.1)
  Capability,
  CapabilitySet,
  // data-plane values (FR-008)
  DataVersion,
  TreeEntry,
  RepoTree,
  Blob,
  CommitFile,
  CommitInput,
  CommitResult,
  // auth by reference (FR-020, §33)
  GitAuth,
  // control-plane I/O (FR-001..FR-010)
  PullRequestInput,
  PullRequestRef,
  WebhookInput,
  WebhookRef,
  CheckInput,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
} from "./contract.js";
