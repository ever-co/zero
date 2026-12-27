/**
 * @ever-zero/source-s3 — an OBJECT-STORE `DataSource` (spec 008, FR-016 object stores read/write assets,
 * FR-014 fetch-into-repo vs object-store reference). Tasks T042 / T024.
 *
 * Advertises exactly `import`: it pulls bucket objects into the data repo as **asset files** (never
 * code, never prose/records — an object store carries media, FR-013/FR-014). `query` and `subscribe`
 * are NOT advertised and are refused EXPLICITLY (never a silent no-op, FR-011/FR-024).
 *
 * `import(opts)` lists the bucket under a prefix, reads each object's bytes, and places each per the
 * EXPLICIT `opts.assets` choice (FR-014), reusing source-core's `placeAsset`:
 *   - `'fetch-into-repo'`     → an `asset` file at `<collection>/assets/<key>`, committed as ONE commit
 *   - `{ objectStore: url }`  → a reference to `<url>/<key>` (a link), NOT written into the repo
 * It then commits any emitted asset files through the injected `CommitPort` and returns an
 * `ImportResult` whose files are ALL `kind: 'asset'` (FR-014). An unreachable/failed store yields an
 * UNGROUNDED empty result via the caller's error handling — it NEVER fabricates content (NFR-006).
 *
 * The vendor SDK (`@aws-sdk/client-s3`) is an OPTIONAL peer loaded LAZILY only on the real path
 * (`./assets` `defaultAssetStore`); construction resolves NO secret and touches NO network, so boot is
 * creds-free (Principle 9). Tests inject a fake in-memory `AssetStore` — no SDK, no network, no creds.
 */

import { DataSourceRef, definePlugin } from '@ever-zero/plugin';
import type { DataSource as PluginDataSource, PluginContext } from '@ever-zero/plugin';
import {
  advertise,
  commitImport,
  placeAsset,
  refuse,
  requireSecret,
  type CommitPort,
  type DataSource,
  type DataSourceOperation,
  type ImportOptions,
  type ImportResult,
  type PlannedFile,
  type QueryRequest,
  type QueryResult,
  type SecretResolver,
  type SourceAsset,
  type UpstreamEvent,
} from '@ever-zero/source-core';

import { defaultAssetStore, type AssetStore, type S3Creds } from './assets.js';

export { type AssetStore, defaultAssetStore, S3SdkMissingError, type S3Creds } from './assets.js';

/** How the store is supplied: an already-built `AssetStore`, or a lazy factory built on first use. */
type StoreSource =
  | { readonly store: AssetStore }
  | { readonly buildStore: () => Promise<AssetStore> | AssetStore };

export interface S3DataSourceOptions {
  /** The object-store transport (inject a fake in tests; a real one on the live path). */
  readonly store?: AssetStore;
  /**
   * Lazy transport builder — invoked on the FIRST operation, never at construction (creds-free boot).
   * Provide EITHER `store` or `buildStore`; `buildStore` wins if both are set.
   */
  readonly buildStore?: () => Promise<AssetStore> | AssetStore;
  /** The commit port (the resolved GitProvider's data-plane write, FR-009). */
  readonly commit: CommitPort;
  /** Collection folder imported assets land under (`<collection>/assets/<key>`). Defaults to 'assets'. */
  readonly collection?: string;
  /** Object-key prefix to import under. Defaults to '' (whole bucket). */
  readonly prefix?: string;
  /** Author for the import commit. Defaults to `{ name: 'ever', email: 'ever@localhost' }`. */
  readonly author?: { name: string; email: string };
  /** Commit branch (omit for the provider default). */
  readonly branch?: string;
  /** Clock for provenance-style stamps / deterministic tests. Defaults to the wall clock. */
  readonly now?: () => Date;
}

/**
 * Object-store `DataSource`. Advertises `import` only. `import` lists → gets → places → commits asset
 * files (FR-016/FR-014); `query`/`subscribe` refuse explicitly (FR-011/FR-024). The transport is
 * injected (fake in tests, real on the live path) and resolved LAZILY on first use.
 */
export class S3DataSource implements DataSource {
  readonly id = 's3';
  readonly operations: ReadonlySet<DataSourceOperation> = advertise('import');

  #store: AssetStore | undefined;
  readonly #storeSource: StoreSource;
  readonly #commit: CommitPort;
  readonly #collection: string;
  readonly #prefix: string;
  readonly #author: { name: string; email: string };
  readonly #branch: string | undefined;

  constructor(opts: S3DataSourceOptions) {
    if (opts.buildStore !== undefined) {
      this.#storeSource = { buildStore: opts.buildStore };
    } else if (opts.store !== undefined) {
      this.#store = opts.store;
      this.#storeSource = { store: opts.store };
    } else {
      throw new Error('createS3DataSource: provide either `store` or `buildStore`');
    }
    this.#commit = opts.commit;
    this.#collection = (opts.collection ?? 'assets').replace(/\/+$/, '');
    this.#prefix = opts.prefix ?? '';
    this.#author = opts.author ?? { name: 'ever', email: 'ever@localhost' };
    this.#branch = opts.branch;
  }

  /** Resolve the transport LAZILY (build once, memoize) — never at construction (creds-free boot). */
  async #resolveStore(): Promise<AssetStore> {
    if (this.#store !== undefined) return this.#store;
    if ('buildStore' in this.#storeSource) {
      this.#store = await this.#storeSource.buildStore();
      return this.#store;
    }
    // Unreachable (a `store` source memoizes in the constructor) — defensive.
    this.#store = this.#storeSource.store;
    return this.#store;
  }

  /**
   * Pull bucket objects into the data repo as ASSET files (FR-016/FR-014). Lists under the configured
   * prefix, reads each object's bytes, places each per the EXPLICIT `opts.assets` choice, and commits
   * any emitted asset files as ONE commit. Every returned file is `kind: 'asset'` — never code, never a
   * record/prose file (an object store carries media only). Object-store-referenced imports write
   * nothing and commit nothing (references become links, FR-014).
   */
  async import(opts: ImportOptions): Promise<ImportResult> {
    const store = await this.#resolveStore();
    const objects = await store.list(this.#prefix.length > 0 ? this.#prefix : undefined);

    const files: PlannedFile[] = [];
    const links: Array<readonly [string, string]> = [];

    for (const { key } of objects) {
      // Fetch bytes only when we will actually write them into the repo — an object-store reference
      // needs no read (FR-014). `filename` is the FULL key so placement lands at `<collection>/assets/<key>`.
      const asset: SourceAsset =
        opts.assets === 'fetch-into-repo'
          ? { filename: key, bytes: await store.get(key) }
          : { filename: key };

      const placed = placeAsset(this.#collection, asset, opts.assets);
      if (placed.kind === 'file') {
        files.push(placed.file);
      } else {
        // Object-store placement: reference, never write (FR-014). Record it as a link from the store.
        links.push([this.#prefix.length > 0 ? this.#prefix : this.id, placed.ref]);
      }
    }

    const { result } = await commitImport(
      { files, links },
      this.#commit,
      {
        message: `import(s3): ${files.length} asset${files.length === 1 ? '' : 's'} from object store`,
        author: this.#author,
        ...(this.#branch !== undefined ? { branch: this.#branch } : {}),
      },
    );
    return result;
  }

  /** Not advertised — an object store is not a live render-time read surface. Refuse explicitly (FR-024). */
  query?(_request: QueryRequest): Promise<QueryResult> {
    return refuse(this.id, 'query');
  }

  /** Not advertised — object stores expose no change webhook here. Refuse explicitly (FR-024). */
  subscribe?(_event: UpstreamEvent): Promise<ImportResult> {
    return refuse(this.id, 'subscribe');
  }
}

/** Construct an S3 object-store DataSource. Inject a fake `store` in tests; a real one on the live path. */
export function createS3DataSource(opts: S3DataSourceOptions): S3DataSource {
  return new S3DataSource(opts);
}

/**
 * Round-trip helper so an importer can OFFLOAD an asset to the store and get its key back, then read
 * it again — the read/write half of the object-store capability (FR-016). `put` then `get` returns the
 * same bytes.
 */
export async function putGetRoundTrip(
  store: AssetStore,
  key: string,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  await store.put(key, bytes);
  return store.get(key);
}

/**
 * Read `S3_CREDS` (a JSON blob: `{ bucket, region?, accessKeyId?, secretAccessKey?, endpoint? }`) by
 * reference and build a real `AssetStore` — the LAZY default transport for the discoverable plugin.
 * Resolves the secret + loads the SDK only when first called, never at construction (Principle 9).
 * The kernel's secrets resolver may be wired via {@link configureS3}; absent, it reads `process.env`.
 */
export function envBackedStore(secret: SecretResolver): () => Promise<AssetStore> {
  return async () => {
    const raw = requireSecret(secret, 'S3_CREDS', 's3');
    let creds: S3Creds;
    try {
      creds = JSON.parse(raw) as S3Creds;
    } catch (cause) {
      throw new Error(
        "@ever-zero/source-s3: S3_CREDS must be JSON like { \"bucket\": \"my-bucket\", \"region\": \"us-east-1\" }",
        { cause },
      );
    }
    if (typeof creds.bucket !== 'string' || creds.bucket.length === 0) {
      throw new Error('@ever-zero/source-s3: S3_CREDS.bucket is required');
    }
    return defaultAssetStore(creds);
  };
}

/**
 * The wiring the kernel injects at boot so the plugin default can resolve `S3_CREDS` by reference and
 * commit through a resolved GitProvider data-plane (FR-020, FR-009). Set via {@link configureS3} once
 * during kernel selection, before the registry resolves `DataSourceRef`. Both parts are optional:
 * absent secrets ⇒ `process.env`; absent commit ⇒ a fail-closed port. Everything stays LAZY.
 */
export interface S3Wiring {
  /** By-name secret resolver (the kernel's `ctx.secret`). Defaults to reading `process.env`. */
  readonly secrets?: SecretResolver;
  /** The commit port (a resolved GitProvider data-plane write). Absent ⇒ a fail-closed port. */
  readonly commit?: CommitPort;
  /** Import target collection / key prefix / branch overrides (all optional). */
  readonly collection?: string;
  readonly prefix?: string;
  readonly branch?: string;
}

let wiring: S3Wiring | undefined;

/**
 * Wire the S3 source with a secrets resolver + commit port. The kernel calls this once during
 * selection; tests call it with fakes. Idempotent — the last call wins. Optional: with no wiring the
 * plugin default reads `process.env.S3_CREDS` and its commit port fails closed until one is supplied.
 */
export function configureS3(next: S3Wiring): void {
  wiring = next;
}

const failClosedCommit: CommitPort = () =>
  Promise.reject(
    new Error(
      '@ever-zero/source-s3: no CommitPort wired — call configureS3({ commit }) with a resolved GitProvider ' +
        'data-plane before import() (FR-009). No fallback is applied.',
    ),
  );

/**
 * Discoverable plugin: binds an S3 `DataSource` behind `DataSourceRef` (so `0 add @ever-zero/source-s3`
 * works and the kernel can resolve it). Construction resolves NO secret and touches NO network — the
 * real transport (and its `S3_CREDS`) is built LAZILY on first `import()` (creds-free boot, FR-020).
 *
 * The secrets resolver + commit port come from {@link configureS3} (or default to `process.env` + a
 * fail-closed commit), so a bare boot never throws and never fabricates a credential.
 */
export default definePlugin({
  name: '@ever-zero/source-s3',
  provides: [
    {
      ref: DataSourceRef,
      impl: (_ctx: PluginContext): PluginDataSource => {
        const secrets: SecretResolver = wiring?.secrets ?? ((name) => process.env[name]);
        const source = createS3DataSource({
          buildStore: envBackedStore(secrets),
          commit: wiring?.commit ?? failClosedCommit,
          ...(wiring?.collection !== undefined ? { collection: wiring.collection } : {}),
          ...(wiring?.prefix !== undefined ? { prefix: wiring.prefix } : {}),
          ...(wiring?.branch !== undefined ? { branch: wiring.branch } : {}),
        });
        // The token's `DataSource` is the loose `{ fetch?() }` shape; our rich source (id/operations/
        // import/query/subscribe) is a superset with NO `fetch`. Since the loose type has ONLY optional
        // props, TS needs an explicit bridge — the rich source is behaviorally a valid DataSource
        // (grounding drives it via query/import, not fetch). Cast through the loose type at the seam.
        return source;
      },
      lifetime: 'singleton',
    },
  ],
});
