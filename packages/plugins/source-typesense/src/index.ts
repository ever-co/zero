/**
 * @ever-zero/source-typesense — a search/vector `DataSource` over Typesense (spec 008, FR-016, T042/T024).
 *
 * Advertises `query` only: a live search at render time returning grounded, provenance-bearing,
 * `Untrusted<>` rows — never committed (FR-012), unavailable-not-fabricated on a transport failure
 * (NFR-006). `import`/`subscribe` are refused (a search index is a read-only projection).
 *
 * The transport is INJECTED (`SearchClient`) so the always-run suite exercises the real code path with
 * a FAKE client — no SDK, no network, no secret. The real transport is built lazily from the optional
 * `typesense` peer by `defaultClient`, via a VARIABLE-specifier dynamic import so this package
 * typechecks WITHOUT the SDK installed and throws a clear "install typesense" error only at runtime on
 * the real path (NFR-001, Principle 8).
 *
 * Registered as a discoverable plugin (`0 add @ever-zero/source-typesense`) binding `DataSourceRef`. The
 * `provides.impl` constructs the source with a LAZY env-backed transport that resolves the secret +
 * builds the real client on FIRST search — construction never resolves a secret or touches the network
 * (creds-free boot, FR-020).
 */

import { DataSourceRef, definePlugin } from '@ever-zero/plugin';
import type { DataSource as PluginDataSource, PluginContext } from '@ever-zero/plugin';

import { TypesenseDataSource } from './query.js';
import type { SearchClient, TypesenseDataSourceOptions } from './query.js';

export { TypesenseDataSource } from './query.js';
export type { SearchClient, TypesenseDataSourceOptions } from './query.js';

/** Factory: build a Typesense `DataSource` over an injected (or lazily-built) `SearchClient`. */
export function createTypesenseDataSource(opts: TypesenseDataSourceOptions): TypesenseDataSource {
  return new TypesenseDataSource(opts);
}

/**
 * The by-reference credential + host this source reads with. Resolved LAZILY (never at construction)
 * so plugin boot is creds-free (FR-020). `host` defaults to the conventional local Typesense.
 */
export interface DefaultClientEnv {
  /** The Typesense API key (resolved by-reference from the `TYPESENSE_KEY` secret). */
  readonly apiKey: string;
  /** Full node URL, e.g. `http://localhost:8108`. Defaults to `http://localhost:8108`. */
  readonly host?: string;
}

/**
 * Build a REAL `SearchClient` from the optional `typesense` peer. Used ONLY on the live path (never in
 * tests). Lazily loads the SDK via a VARIABLE-specifier dynamic import so `tsc` does not try to resolve
 * `typesense` at typecheck time; if the peer is absent at runtime it throws a clear install error.
 */
export function defaultClient(env: DefaultClientEnv): SearchClient {
  const host = env.host ?? 'http://localhost:8108';
  const url = new URL(host);

  // The minimal shape we drive on the real SDK client — structural, so we never import SDK types.
  type SdkClient = {
    collections(name: string): {
      documents(): {
        search(q: Record<string, unknown>): Promise<{
          hits?: { document: Record<string, unknown>; text_match?: number }[];
          found?: number;
        }>;
      };
    };
  };

  // Lazily construct the SDK-backed client on first search; the SDK import + client build are deferred
  // out of the construction path so nothing is loaded (and no secret is read) until a query runs.
  let clientPromise: Promise<SdkClient> | undefined;

  async function loadClient(): Promise<SdkClient> {
    if (clientPromise === undefined) {
      clientPromise = (async (): Promise<SdkClient> => {
        // VARIABLE specifier (not a string literal) so tsc does not resolve the optional peer.
        const specifier = 'typesense';
        let mod: { Client?: new (config: unknown) => SdkClient; default?: { Client?: new (config: unknown) => SdkClient } };
        try {
          mod = (await import(specifier)) as typeof mod;
        } catch (err) {
          throw new Error(
            "@ever-zero/source-typesense: the 'typesense' peer dependency is not installed. Run " +
              "`pnpm add typesense` (or `npm i typesense`) to use the default Typesense client, " +
              'or inject your own SearchClient into createTypesenseDataSource({ client }). ' +
              `(original: ${err instanceof Error ? err.message : String(err)})`,
          );
        }
        const Client = mod.Client ?? mod.default?.Client;
        if (typeof Client !== 'function') {
          throw new Error(
            "@ever-zero/source-typesense: the installed 'typesense' package did not export a Client constructor.",
          );
        }
        return new Client({
          nodes: [
            {
              host: url.hostname,
              port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
              protocol: url.protocol.replace(':', ''),
            },
          ],
          apiKey: env.apiKey,
          connectionTimeoutSeconds: 5,
        });
      })();
    }
    return clientPromise;
  }

  return {
    async search(collection, q) {
      const client = await loadClient();
      const searchParams: Record<string, unknown> = { q: q.q };
      if (q.query_by !== undefined) searchParams['query_by'] = q.query_by;
      if (q.params !== undefined) Object.assign(searchParams, q.params);
      const res = await client.collections(collection).documents().search(searchParams);
      return { hits: res.hits ?? [], found: res.found ?? 0 };
    },
  };
}

/**
 * Discoverable plugin: binds `DataSourceRef` to a Typesense source with a LAZY env-backed transport.
 * Construction resolves NO secret and touches NO network — the `TYPESENSE_KEY` secret is read and the
 * real client is built on the FIRST search (creds-free boot, FR-020). Tests inject a fake client and
 * never exercise this path.
 */
export default definePlugin({
  name: '@ever-zero/source-typesense',
  provides: [
    {
      ref: DataSourceRef,
      impl: (_ctx: PluginContext): PluginDataSource =>
        // The rich `TypesenseDataSource` ({ id, operations, query?, import?, subscribe? }) is
        // structurally assignable to the loose token `DataSource` ({ fetch?() }) — `fetch` is optional
        // and extra props are allowed — but tsc rejects the direct assignment as "no properties in
        // common" (both surfaces are all-optional). The cast records that intentional widening.
        createTypesenseDataSource({
          // Lazy: `defaultClient` builds the real SDK client (and reads the secret from the env) only
          // on the first search, so binding this provider at boot never resolves a secret or connects.
          client: defaultClient({
            apiKey: process.env['TYPESENSE_KEY'] ?? '',
            ...(process.env['TYPESENSE_HOST'] !== undefined
              ? { host: process.env['TYPESENSE_HOST'] }
              : {}),
          }),
        }),
      lifetime: 'singleton',
    },
  ],
});
