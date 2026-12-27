/**
 * @ever-zero/source-contentful — a headless-CMS `DataSource` for Contentful (spec 008, T041/T023).
 *
 * Advertises `import` (pull entries into the data repo as FACT files) and `subscribe` (re-sync one
 * entry on a VERIFIED change webhook). Does NOT advertise `query` — a live render-time read of a CMS
 * is not this adapter's job, so `query` is refused EXPLICITLY (never a silent no-op, FR-024). All
 * serialization is delegated to `@ever-zero/source-core` (facts only, never code — FR-013, Principle 1),
 * and every write goes through the injected `CommitPort` as ONE reviewable commit (FR-009).
 *
 * Boot is creds-free: the plugin's default impl builds a LAZY transport that resolves
 * `CONTENTFUL_TOKEN` by reference and constructs the real SDK-backed client only on the first
 * operation (FR-020, Principle 9) — construction touches no secret and no network.
 *
 * See docs/specs/008-git-providers/.
 */

import { DataSourceRef, definePlugin } from '@ever-zero/plugin';
import type { DataSource as PluginDataSource, PluginContext } from '@ever-zero/plugin';
import {
  advertise,
  refuse,
  type CommitPort,
  type DataSource,
  type DataSourceOperation,
  type ImportOptions,
  type ImportResult,
  type QueryRequest,
  type QueryResult,
  type UpstreamEvent,
} from '@ever-zero/source-core';

import type { CmsClient, CmsEntry, WebhookVerifier } from './client.js';
import { importEntries } from './import.js';
import { realContentfulClient, type RealClientConfig } from './real-client.js';
import { subscribeEvent } from './subscribe.js';

export type { CmsClient, CmsEntry, WebhookVerification, WebhookVerifier } from './client.js';
export {
  ContentfulSdkMissingError,
  realContentfulClient,
  type RealClientConfig,
} from './real-client.js';
export { importEntries, toSourceEntry } from './import.js';
export { MissingEntryError, subscribeEvent, UnverifiedWebhookError } from './subscribe.js';

/** Everything the `ContentfulDataSource` needs, all INJECTED (creds-free/offline in tests). */
export interface ContentfulDataSourceOptions {
  /** Reads entries from the CMS — a fake in tests, {@link realContentfulClient} on the live path. */
  readonly client: CmsClient;
  /** Authenticates inbound change webhooks (for `subscribe`). */
  readonly verifier: WebhookVerifier;
  /** The resolved GitProvider data-plane write (source-core `CommitPort`, FR-009). */
  readonly commit: CommitPort;
  /** Assets policy passed to the importer; defaults to fetch-into-repo / skip. */
  readonly importOptions?: ImportOptions;
  /** Source id used in errors and provenance. Defaults to 'contentful'. */
  readonly id?: string;
}

/**
 * The Contentful headless-CMS DataSource. Advertises `import` + `subscribe`; refuses `query`. Every
 * imported artifact is a fact file (markdown/yaml/json/asset) — never code — and each commit is a
 * single reviewable commit through the injected `CommitPort`.
 */
export class ContentfulDataSource implements DataSource {
  readonly id: string;
  readonly operations: ReadonlySet<DataSourceOperation> = advertise('import', 'subscribe');

  readonly #client: CmsClient;
  readonly #verifier: WebhookVerifier;
  readonly #commit: CommitPort;
  readonly #importOptions: ImportOptions | undefined;

  constructor(opts: ContentfulDataSourceOptions) {
    this.id = opts.id ?? 'contentful';
    this.#client = opts.client;
    this.#verifier = opts.verifier;
    this.#commit = opts.commit;
    this.#importOptions = opts.importOptions;
  }

  /**
   * Not advertised. A live render-time CMS read is not this adapter's role; refuse EXPLICITLY so the
   * contract is total and the no-op is a typed rejection rather than a silent one (FR-024).
   */
  query(_request: QueryRequest): Promise<QueryResult> {
    return refuse(this.id, 'query');
  }

  /**
   * Pull ALL entries into the data repo as fact files, committed as ONE commit (FR-013, FR-009).
   * `opts` (the caller's assets policy) overrides the construction-time default when provided.
   */
  import(opts?: ImportOptions): Promise<ImportResult> {
    return this.#importAll(opts);
  }

  async #importAll(opts?: ImportOptions): Promise<ImportResult> {
    const entries = await this.#client.entries();
    const options = opts ?? this.#importOptions;
    return options === undefined
      ? importEntries(entries, this.#commit)
      : importEntries(entries, this.#commit, options);
  }

  /**
   * Re-sync ONLY the affected entry on a VERIFIED change webhook (FR-015). An unverified event is
   * refused and nothing is committed (Principle 5).
   */
  subscribe(event: UpstreamEvent): Promise<ImportResult> {
    return subscribeEvent(event, {
      sourceId: this.id,
      client: this.#client,
      verifier: this.#verifier,
      commit: this.#commit,
    });
  }
}

/**
 * Build a Contentful DataSource from injected transports (a `CmsClient` + `WebhookVerifier`) and a
 * source-core `CommitPort`. This is the constructor tests use with FAKE transports — no SDK, no
 * network, no secret. The `import`/`subscribe` type signature is `ContentfulDataSource`'s (which is
 * structurally the `@ever-zero/source-core` `DataSource`).
 */
export function createContentfulDataSource(
  opts: ContentfulDataSourceOptions,
): ContentfulDataSource {
  return new ContentfulDataSource(opts);
}

/**
 * A LAZY, env-backed `CmsClient` for the default plugin impl: it resolves `CONTENTFUL_TOKEN` (and the
 * space/environment) BY REFERENCE and constructs the real SDK-backed client only on the first call —
 * so plugin construction touches no secret and no network (creds-free boot, FR-020, Principle 9). The
 * SDK itself is loaded lazily inside {@link realContentfulClient}.
 */
function lazyEnvClient(deps: {
  secret: (name: string) => string | undefined;
  space?: string;
  environment?: string;
  mapEntry?: RealClientConfig['mapEntry'];
}): CmsClient {
  let real: CmsClient | undefined;
  const resolve = (): CmsClient => {
    if (real === undefined) {
      const token = deps.secret('CONTENTFUL_TOKEN') ?? '';
      if (token === '') {
        throw new Error(
          "@ever-zero/source-contentful requires secret 'CONTENTFUL_TOKEN', which is not set (FR-020)",
        );
      }
      real = realContentfulClient({
        token,
        space: deps.space ?? deps.secret('CONTENTFUL_SPACE') ?? '',
        ...(deps.environment !== undefined ? { environment: deps.environment } : {}),
        mapEntry: deps.mapEntry ?? ((raw) => raw as CmsEntry),
      });
    }
    return real;
  };
  return {
    entries: () => resolve().entries(),
    entry: (id) => resolve().entry(id),
  };
}

/**
 * A default webhook verifier stub for the env-backed impl. Without a configured signing secret it
 * refuses every event (fails closed — never re-sync an unverified webhook, Principle 5). A live
 * deployment injects a real verifier via {@link createContentfulDataSource}.
 */
const denyingVerifier: WebhookVerifier = { verify: () => ({ ok: false }) };

/**
 * A no-op commit port for the default impl — a construction-time placeholder that fails closed if an
 * operation is attempted before the kernel injects the real GitProvider data-plane write. Never
 * resolves a secret or touches the network at construction (creds-free boot).
 */
const unboundCommit: CommitPort = () =>
  Promise.reject(
    new Error(
      '@ever-zero/source-contentful: no CommitPort bound — the kernel must inject the resolved ' +
        'GitProvider data-plane write before an import/subscribe (FR-009)',
    ),
  );

/**
 * The discoverable plugin. `provides` binds a default `DataSource` behind `DataSourceRef`, built
 * LAZILY: construction resolves no secret and touches no network; the token + real client are
 * resolved on the first `import`/`subscribe` (FR-020, Principle 9). The rich `ContentfulDataSource`
 * ({id, operations, import, subscribe, query}) is structurally assignable to the loose
 * `DataSource` ({ fetch?() }) the token carries.
 */
export default definePlugin({
  name: '@ever-zero/source-contentful',
  provides: [
    {
      ref: DataSourceRef,
      impl: (ctx: PluginContext): PluginDataSource => {
        const secret = (name: string): string | undefined => {
          const bag = (ctx as { secrets?: Record<string, string | undefined> }).secrets;
          return bag?.[name];
        };
        return createContentfulDataSource({
          client: lazyEnvClient({ secret }),
          verifier: denyingVerifier,
          commit: unboundCommit,
        });
      },
      lifetime: 'singleton',
    },
  ],
});
