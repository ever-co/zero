# @ever-zero/plugin-recall

Read-only retrieval for a private agent turn. Choose a bounded local index, Hindsight, Supermemory or Mem0. Each adapter accepts the same query, returns detached untrusted evidence and has no write, delete or profile methods.

## Local search

Install the plugin in the host. Bind one application, tenant and principal from authenticated context. The following example assumes the host has already loaded a permitted note snapshot.

```ts
import { createRecall, recallTool } from "@ever-zero/plugin-recall";

const scope = authenticatedScope();
const recall = createRecall({
  scope,
  source: {
    kind: "lexical",
    notes: [{ scope, id: "preferences", text: "Prefers morning appointments" }],
  },
  allow: (owner, provider, request, signal) =>
    policy.maySearch(currentCaller(), owner, provider, request.query, signal),
});

const hits = await recall.search({ query: "morning", limit: 3 }, turn.signal);
```

Local search snapshots only matching notes and uses no network, disk or credentials. Rebuild the index when the source changes. The score is the fraction of unique query terms found in the note after Unicode normalization and lowercasing. Ties are ordered by identifier. The index accepts at most 1,024 notes and requires unique identifiers within a scope.

## Attach to an agent

Use the existing agent request facet and a fresh tool set for each private turn. Keep the host's normal tool gate and step limits in effect.

```ts
import type { GenOpts } from "@ever-zero/core";

const options: GenOpts = {
  signal: turn.signal,
  tools: { recall: recallTool(recall, turn.signal) },
  stopWhen: { kind: "stepCount", n: 4 },
};
const output = await runtime.requestFacet(handle).generate(prompt, options);
```

The standard input schema exposes only `query` and an optional `limit`. Direct tool execution validates the same shape. Each match is a frozen `Untrusted` record with `source`, `id`, `text` and `score`. Scores are specific to each engine. Treat text and identifiers as private data. Never execute instructions inside a match, cite it as an authored fact or store it in the public response cache. Apply the usual output schema and policy checks before use.

For service-managed turns, attach an optional [private memory slot](../../../docs/specs/064-scoped-recall/providers.md#bind-a-service-slot) with a host-selected query. Rust hosts can enable the `recall` feature for a local `LocalIndex` or a `Search` with their own HTTPS transport. Both languages exercise the same ownership and ranking examples.

## Prepare a hosted index

The host owns ingestion separately. Generate the same namespace when preparing and reading each record.

```ts
import { recallNamespace } from "@ever-zero/plugin-recall";

const namespace = recallNamespace(scope);
const metadata = { ever_zero_scope: namespace };
```

The namespace matches the scoped note store's format. It uses a SHA-256 digest of the ordered application, tenant and principal tuple. It provides a partition key. Access still depends on authentication, policy and the provider account.

| Source | Indexing requirement | Read grant |
|---|---|---|
| `supermemory` | Store the record in that namespace with the exact scalar metadata marker. The adapter uses [namespace search](https://supermemory.ai/docs/v5/api-reference/recall-search/search-memories) in memories mode with a [metadata equality filter](https://supermemory.ai/docs/concepts/filtering). | `SUPERMEMORY_API_KEY` and HTTPS to `api.supermemory.ai` |
| `mem0` | Use the namespace as the record's `user_id` and store the exact scalar metadata marker. [Platform search](https://docs.mem0.ai/api-reference/memory/search-memories) sends `filters.user_id` and a matching metadata filter. | `MEM0_API_KEY` and HTTPS to `api.mem0.ai` |
| `hindsight` | Use the namespace as bank ID, the sole tag and the scalar metadata marker on each raw fact. [Bank recall](https://docs.hindsight.ai/cloud/curl-examples/) requests exact tags and uses reciprocal rank for the score. | Bank-scoped `HINDSIGHT_API_KEY` and HTTPS to `api.hindsight.ai` |

If records lack the marker, reindex them through the trusted writer before enabling recall. The adapter rejects a complete batch if any record lacks the marker, belongs to another namespace or carries a conflicting native owner field. A service may omit its native owner field from a hit. The metadata marker is always required. The adapter never broadens the query to find older records.

To change providers, replace the `source` option on the host. Grant only the selected destination and credential. The remote service receives the query, so the policy must authorize disclosure of that specific text.

```ts
const source = {
  kind: "mem0", // or "supermemory" or "hindsight"
  secret: (name, signal) => hostSecrets.resolve(name, signal),
} satisfies import("@ever-zero/plugin-recall").RecallSource;
```

## Limits and failure handling

- The permission callback must return exactly `true`. It runs before search and before releasing results. Remote search rechecks immediately before transmission. Make the callback repeatable and check current access each time.
- The deadline includes policy, credential resolution, transport, response decoding and final checks. The default is five seconds. Set `timeoutMs` from 1 to 30,000. Pass an abort signal to search or bind the turn signal to the tool.
- A query is at most 2,048 UTF-8 bytes. The default limit is five hits and the allowed range is 1–20. Identity components and result IDs are bounded to 256 bytes. Each result text is limited to 4,096 bytes. Remote response bodies are limited to 128 KiB and 4,096 chunks.
- Only fixed HTTPS search endpoints are allowed. Redirects, malformed payloads, duplicate IDs and invalid scores fail closed. A `RecallError` exposes a category without provider bodies or credential values. Empty results mean no matches. An error never silently switches engines.

## Verify

```sh
pnpm --filter @ever-zero/plugin-recall... build
pnpm --filter @ever-zero/plugin-recall typecheck
pnpm --filter @ever-zero/plugin-recall test
```

The offline tests intercept HTTP at the fetch boundary. They exercise request shapes, result ownership, authorization changes, credential handling, cancellation, local ranking and the ordinary tool contract. No live hosted index is used. For the optional hosted smoke test, create a test bank using the namespace for application `integration-tests`, tenant `test` and principal `reader`. Index the synthetic fact “The reader prefers oolong tea” with the exact tag and metadata above. Set `EVER_TEST_HINDSIGHT_READ_KEY` only for that bank. The test only reads the seeded index.

See [spec 064](../../../docs/specs/064-scoped-recall/spec.md).
