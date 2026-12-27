/**
 * @ever-zero/source-contentful — the REAL, SDK-backed `CmsClient` (spec 008; FR-020, NFR-001).
 *
 * Used ONLY on the live path — never in tests (tests inject a fake `CmsClient`). The `contentful`
 * SDK is an OPTIONAL peer dependency (not a normal dep), so it may be absent at install time. It is
 * loaded lazily via a VARIABLE-specifier dynamic import so `tsc` does not try to resolve the module
 * (typecheck passes without the SDK installed); if it is genuinely missing at runtime we rethrow a
 * clear "install contentful" error rather than a cryptic module-not-found.
 */

import type { CmsClient, CmsEntry } from './client.js';

const SDK_SPECIFIER = 'contentful';

/** Thrown on the live path when the optional `contentful` peer dependency is not installed. */
export class ContentfulSdkMissingError extends Error {
  constructor(cause?: unknown) {
    super(
      "the 'contentful' SDK is not installed — it is an optional peer dependency of " +
        "@ever-zero/source-contentful; run `pnpm add contentful` to use the live Contentful client",
    );
    this.name = 'ContentfulSdkMissingError';
    if (cause !== undefined) this.cause = cause;
  }
}

/** Lazily load the `contentful` SDK, rethrowing a typed error naming the SDK if it is absent. */
async function loadSdk(): Promise<Record<string, unknown>> {
  const specifier = SDK_SPECIFIER; // a variable, not a string literal, so tsc does not resolve it
  try {
    return (await import(specifier)) as Record<string, unknown>;
  } catch (cause) {
    throw new ContentfulSdkMissingError(cause);
  }
}

/** Config for the real client — credential by NAME is resolved by the caller and passed as a value. */
export interface RealClientConfig {
  /** The resolved Content Delivery/Management API token (already looked up by reference, FR-020). */
  readonly token: string;
  /** Contentful space id. */
  readonly space: string;
  /** Environment id. Defaults to 'master'. */
  readonly environment?: string;
  /**
   * Map a raw Contentful entry to this adapter's `CmsEntry`. Injected because field/collection
   * mapping is space-specific; a caller supplies their content model's projection.
   */
  readonly mapEntry: (raw: unknown) => CmsEntry;
}

/**
 * Build a real, SDK-backed `CmsClient`. Loads `contentful` lazily on first use and throws
 * {@link ContentfulSdkMissingError} if the optional peer is absent. Never called in tests.
 */
export function realContentfulClient(config: RealClientConfig): CmsClient {
  type ContentfulClient = {
    getEntries(query?: Record<string, unknown>): Promise<{ items: unknown[] }>;
    getEntry(id: string): Promise<unknown>;
  };

  let clientPromise: Promise<ContentfulClient> | undefined;
  const getClient = (): Promise<ContentfulClient> => {
    if (clientPromise === undefined) {
      clientPromise = loadSdk().then((mod) => {
        const createClient = mod['createClient'] as
          | ((opts: Record<string, unknown>) => ContentfulClient)
          | undefined;
        if (typeof createClient !== 'function') {
          throw new ContentfulSdkMissingError();
        }
        return createClient({
          accessToken: config.token,
          space: config.space,
          environment: config.environment ?? 'master',
        });
      });
    }
    return clientPromise;
  };

  return {
    async entries(): Promise<CmsEntry[]> {
      const client = await getClient();
      const res = await client.getEntries();
      return res.items.map((raw) => config.mapEntry(raw));
    },
    async entry(id: string): Promise<CmsEntry | undefined> {
      const client = await getClient();
      try {
        const raw = await client.getEntry(id);
        return raw === undefined || raw === null ? undefined : config.mapEntry(raw);
      } catch {
        // A not-found (or unreachable) entry re-syncs nothing — never fabricate one (NFR-006).
        return undefined;
      }
    },
  };
}
