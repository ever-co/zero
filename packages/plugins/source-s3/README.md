# @ever-zero/source-s3

An **object-store** `DataSource` for Ever Zero's source layer (spec [008 — Git providers & data
sources](../../../docs/specs/008-git-providers/spec.md), FR-016/FR-014). It reads/writes assets in an
S3-compatible bucket and **imports** bucket objects into the data repo as **asset files** — facts only,
never code (Constitution Principle 1).

## Operation

Advertises exactly **`import`**. `query` and `subscribe` are **refused explicitly** (a typed rejection,
never a silent no-op). `import(opts)`:

1. lists objects under the configured prefix,
2. reads each object's bytes, and
3. places each per the **explicit** `opts.assets` choice (FR-014):
   - `'fetch-into-repo'` → an `asset` file at `<collection>/assets/<key>`, committed as **one** commit,
   - `{ objectStore: url }` → a **reference** to `<url>/<key>` (a link), **not** written into the repo.

Every returned file is `kind: 'asset'`. An unreachable/failed store never fabricates content.

## Credential by reference

The bucket credential is supplied **by name** — `S3_CREDS` (FR-020, Principle 9), a JSON blob resolved
through the kernel's secrets provider, never inlined in `ever.yml`:

```jsonc
// S3_CREDS
{ "bucket": "my-bucket", "region": "us-east-1", "accessKeyId": "…", "secretAccessKey": "…", "endpoint": "…" }
```

## SDK is optional

`@aws-sdk/client-s3` is an **optional peer**, loaded lazily only on the real path. The DataSource takes
an injected `AssetStore` transport, so tests (and creds-free boots) never touch the SDK or the network.

## Usage

```ts
import { createS3DataSource, type AssetStore } from '@ever-zero/source-s3';
import { defaultAssetStore } from '@ever-zero/source-s3'; // real transport (needs @aws-sdk/client-s3)

const src = createS3DataSource({
  buildStore: () => defaultAssetStore({ bucket: 'my-bucket', region: 'us-east-1' }),
  commit: gitProvider.commit, // a resolved GitProvider data-plane write (FR-009)
  collection: 'brand',
  prefix: 'media/',
});

const result = await src.import({ assets: 'fetch-into-repo' });
// result.files → all { kind: 'asset', path: 'brand/assets/media/<key>' }
```

Round-trip an asset through the store:

```ts
import { putGetRoundTrip } from '@ever-zero/source-s3';
const bytes = await putGetRoundTrip(store, 'media/logo.png', payload); // put then get
```

Registered as a discoverable plugin behind `DataSourceRef` (`0 add @ever-zero/source-s3`); wire secrets +
commit port with `configureS3({ secrets, commit })`.
