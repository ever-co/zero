# @ever-zero/source-contentful

A **Contentful** headless-CMS `DataSource` for Ever Zero's source layer (spec [008 — Git providers & data
sources](../../../docs/specs/008-git-providers/spec.md)). Built on
[`@ever-zero/source-core`](../source-core/README.md) — all serialization is delegated there, so this
package only maps CMS entries and wires the two operations it advertises.

## Operations

- **import** — pull **all** entries into the data repo as FACT files: prose → Markdown+front-matter,
  records → YAML/JSON, entry references → inter-file `[[links]]`. Facts only, never code (FR-013,
  Principle 1). Committed as **one** reviewable commit through the injected `CommitPort` (FR-009).
- **subscribe** — re-sync **only** the affected entry on a **verified** change webhook. An unverified
  event is refused and nothing is committed (FR-015, Principle 5).
- **query** — not advertised → refused explicitly (`UnsupportedOperationError`, FR-024).

## Credential by reference

The live client authenticates with `CONTENTFUL_TOKEN`, resolved **by name** through the kernel's
secrets provider — never inlined in `ever.yml` (FR-020, Principle 9). Plugin construction resolves no
secret and touches no network; the token and the SDK are resolved lazily on the first operation.

## Usage

```ts
import { createContentfulDataSource } from '@ever-zero/source-contentful';

// Inject a CmsClient + WebhookVerifier + the resolved GitProvider CommitPort.
const ds = createContentfulDataSource({ client, verifier, commit });

await ds.import();               // → ImportResult (markdown/yaml/json files + [[links]]), one commit
await ds.subscribe(event);       // verified → re-sync one entry; unverified → rejects, no commit
```

The `contentful` SDK is an **optional peer dependency**. Tests inject a fake `CmsClient` (no SDK, no
network, no secret); the live path uses `realContentfulClient(...)`, which loads the SDK lazily and
throws `ContentfulSdkMissingError` if it is absent.

See [spec 008](../../../docs/specs/008-git-providers/).
