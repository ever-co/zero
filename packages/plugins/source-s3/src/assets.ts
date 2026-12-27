/**
 * @ever-zero/source-s3 — the object-store transport port + its lazy real-SDK builder (FR-016, FR-014).
 *
 * The S3 DataSource never talks to `@aws-sdk/client-s3` directly: it takes an INJECTED `AssetStore`
 * — a minimal structural port (list/get/put). ALL tests pass a fake in-memory store, so the always-run
 * suite is creds-free / offline / SDK-free (CLAUDE.md "creds-free by default"; NFR-001, Principle 8).
 *
 * `defaultAssetStore(creds)` is the ONLY place the vendor SDK is loaded, and it is loaded LAZILY via a
 * VARIABLE-specifier dynamic import so `tsc` never resolves `@aws-sdk/client-s3` (it is an OPTIONAL
 * peer, not installed in this workspace) — and it throws a clear "install @aws-sdk/client-s3" error at
 * runtime if absent. This builder is used only on the real path, never in tests.
 */

/**
 * The minimal object-store surface the S3 DataSource needs. A structural port, not the SDK: any store
 * (S3, R2, MinIO, GCS, a fake) that can list keys under a prefix and get/put bytes satisfies it.
 */
export interface AssetStore {
  /** List object keys under an optional prefix. Returns `{ key }` records (metadata may extend later). */
  list(prefix?: string): Promise<{ key: string }[]>;
  /** Read one object's raw bytes by key. */
  get(key: string): Promise<Uint8Array>;
  /** Write raw bytes to a key (offload an asset into the store). */
  put(key: string, bytes: Uint8Array): Promise<void>;
}

/** By-reference credentials for the real S3 transport, resolved from `S3_CREDS` at first use (FR-020). */
export interface S3Creds {
  readonly bucket: string;
  readonly region?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
  /** Custom endpoint for S3-compatible stores (R2/MinIO/…); omit for AWS. */
  readonly endpoint?: string;
}

/** Thrown when the optional `@aws-sdk/client-s3` peer is not installed on the real path. */
export class S3SdkMissingError extends Error {
  constructor(cause?: unknown) {
    super(
      "@ever-zero/source-s3: the real object-store transport requires the optional peer '@aws-sdk/client-s3'. " +
        'Install it (`pnpm add @aws-sdk/client-s3`) or inject your own AssetStore into createS3DataSource().',
    );
    this.name = 'S3SdkMissingError';
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

/**
 * Build a real `AssetStore` backed by `@aws-sdk/client-s3`, loading the SDK LAZILY through a
 * variable-specifier `import()` so typecheck passes WITHOUT the SDK present. Throws `S3SdkMissingError`
 * if the peer is absent. Never called from tests (which inject a fake store).
 */
export async function defaultAssetStore(creds: S3Creds): Promise<AssetStore> {
  // A VARIABLE specifier (not a string literal) so `tsc` does not try to resolve the optional peer.
  const specifier = '@aws-sdk/client-s3';
  let mod: {
    S3Client: new (cfg: unknown) => unknown;
    ListObjectsV2Command: new (cfg: unknown) => unknown;
    GetObjectCommand: new (cfg: unknown) => unknown;
    PutObjectCommand: new (cfg: unknown) => unknown;
  };
  try {
    mod = (await import(specifier)) as typeof mod;
  } catch (cause) {
    throw new S3SdkMissingError(cause);
  }

  const { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } = mod;
  const client = new S3Client({
    ...(creds.region !== undefined ? { region: creds.region } : {}),
    ...(creds.endpoint !== undefined ? { endpoint: creds.endpoint } : {}),
    ...(creds.accessKeyId !== undefined && creds.secretAccessKey !== undefined
      ? { credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey } }
      : {}),
  }) as { send(cmd: unknown): Promise<unknown> };

  return {
    async list(prefix?: string): Promise<{ key: string }[]> {
      const keys: { key: string }[] = [];
      let token: string | undefined;
      do {
        const out = (await client.send(
          new ListObjectsV2Command({
            Bucket: creds.bucket,
            ...(prefix !== undefined ? { Prefix: prefix } : {}),
            ...(token !== undefined ? { ContinuationToken: token } : {}),
          }),
        )) as {
          Contents?: { Key?: string }[];
          IsTruncated?: boolean;
          NextContinuationToken?: string;
        };
        for (const obj of out.Contents ?? []) {
          if (typeof obj.Key === 'string' && obj.Key.length > 0) keys.push({ key: obj.Key });
        }
        token = out.IsTruncated === true ? out.NextContinuationToken : undefined;
      } while (token !== undefined);
      return keys;
    },

    async get(key: string): Promise<Uint8Array> {
      const out = (await client.send(new GetObjectCommand({ Bucket: creds.bucket, Key: key }))) as {
        Body?: { transformToByteArray?(): Promise<Uint8Array> };
      };
      const body = out.Body;
      if (body?.transformToByteArray === undefined) {
        throw new Error(`@ever-zero/source-s3: object '${key}' returned no readable body`);
      }
      return body.transformToByteArray();
    },

    async put(key: string, bytes: Uint8Array): Promise<void> {
      await client.send(new PutObjectCommand({ Bucket: creds.bucket, Key: key, Body: bytes }));
    },
  };
}
