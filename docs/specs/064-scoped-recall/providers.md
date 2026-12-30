# Scoped search providers

## FR-007. Bank-based search

Bind a Hindsight bank to the same namespace as the private note store. Authorize the query before disclosure. Request only raw facts with the exact tenant tag. Require both the singleton tag and the scalar `ever_zero_scope` metadata on every hit. Reject conflicting owner fields. Never expose a trace, source document or attachment through the recall tool.

This provider budgets tokens instead of returning an exact count. Request at most 4,096 tokens, validate the entire bounded result set (up to 128 records) and then return the requested prefix. Use reciprocal rank, starting at one, as its local ordering score. Reject a duplicate or foreign record even outside the prefix. Never compare scores across engines.

## FR-008. Native host support

Add an optional Rust module for all three remote providers. Reuse the authenticated conversation scope. The host resolves a credential for the chosen provider only after permission. Check permission again immediately before dispatch and before disclosing results. Keep network and TLS libraries in the host. Require an authenticated POST to a fixed endpoint with no redirect or shared cache. Bind an absolute deadline and a maximum response size. Never return private transport details to a caller.

## FR-009. Verification

The shared examples cover the HTTP contract, namespace encoding, valid results, cross-owner records, duplicate IDs, reflected keys, missing labels and result limits. Run the same examples in both languages and test access changes across callbacks. A separate hosted check reads only an explicitly prepared test bank.

[Acceptance tasks](./tasks.md)

## FR-010. Optional service memory

A host can attach scoped search before the first generation of each turn. The host resolves identity from authenticated session information and selects the query, source and approval policy. Bind the application, deployment and slot before allowing retrieval. Recheck that the scope still matches at disclosure. Load only a bounded amount of untrusted evidence. Exclude credentials, scores, private identifiers and raw provider metadata from model context. Do not send history automatically to a search provider. Never grant write permission by enabling recall.

Where a host explicitly configures capture, supply separate callbacks for successful completion and pre-compaction. Require independent permission, an explicit projection of allowed data and a stable operation ID for idempotent recording. A rejected or failed pre-compaction capture must stop the rewrite.

## Bind a service slot

Install `@ever-zero/plugin-recall` beside the optional Eve provider and use its `/memory` export from the server. With a slot named `books`, put the following definition in `agent/memory/books.ts`. The host supplies the account resolver, approved question projection, authorized search source and repeatable read policy.

```ts
import { scopedMemory } from "@ever-zero/plugin-runtime-eve/memory"

export default scopedMemory({
  application: "catalog-production-books",
  slot: "books",
  async identify(session, signal) {
    return accounts.currentReader(session.id, session.auth.current, signal)
  },
  query({ turn }) {
    return authorizedQuestion(turn.input)
  },
  async lookup(owner, signal) {
    return {
      source: await sources.forReader(owner, signal),
      allow: (scope, provider, request, abort) =>
        policy.maySearch(scope, provider, request, abort),
    }
  },
})
```

Choose a distinct stable application name per deployment and slot. The application name also participates in the external index partition. Reuse that name at ingestion. The service binding checks the slot, namespace and current authenticated owner. An anonymous or jointly steered turn cannot select a private scope. The host still checks current membership and whether the audience may see the answer. Disable this slot for public conversations.

Return `undefined` from `query` to skip a search. On success at most 8,192 bytes of labelled text enter the model context. Treat prior recalls as retained private material. Revoking a grant prevents fresh reads but cannot recall history already passed to the model. Rotate the session if its audience changes. The example uses a deterministic local index and checks distinct reader and guest sessions.

## Capture approved facts

Omit `capture` for read-only access. To opt in, pass a host ledger, separate `authorize` and `store` callbacks and at least one of the `completed` or `compaction` projections. The selected projection returns a bounded fact of up to 4,096 UTF-8 bytes or `undefined` to skip the write. Only host code has access to full context. Never forward a transcript automatically.

Back the ledger with a private persistent store in production. The store receives the owner, phase, opaque operation ID and approved text. Require destination deduplication by operation ID even if the local claim expires. Changed content under the same ID conflicts. Uncertain writes remain unresolved until the operator reconciles the destination. A failed pre-compaction operation rejects the hook so the service can retain the original history.

## FR-011. Local ranking

Use the same scoped note format for local retrieval in both languages. Admit up to 1,024 notes and validate the owner before indexing text. Keep a private snapshot. Partition on the authenticated application, tenant and principal. A search checks authorization on both sides of ranking. Rebuild the index when the source changes.

Normalize text with Unicode NFKC, lowercase it, extract consecutive runs of letters and numbers and count unique query terms. Score each result by matching terms divided by total query terms. Discard zero scores and break ties in UTF-16 code unit order by ID, including non-BMP identifiers. Keep the requested prefix only. The shared [ranking examples](./ranking-v1.json) cover normalization, scope exclusion and ordering. Unicode classification of newly assigned characters may differ between runtime versions.

## FR-012. A private preference in three hosts

Run the same [reading preference cases](./reading-preference-v1.json) through the native TypeScript runtime, the Rust agent and a local instance of the optional service. The host chooses each reader from an authenticated fixture. Include a single private fact for the first reader and no fact for the guest. Route the exact same question through a fresh session for each person. Repeat the same delivery key to recover the existing answer. A deterministic local provider can only choose between two public phrases. Never echo the original evidence.

Use `pnpm --filter @ever-zero-example/agent-loopback start` after building its dependencies. Use `cargo run --locked --manifest-path rust/agent/Cargo.toml --features recall --example preference` to run the Rust path alone.
