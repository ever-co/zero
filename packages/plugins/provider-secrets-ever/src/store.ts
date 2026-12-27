/**
 * The sealed LOCAL secrets store behind `@ever-zero/provider-secrets-ever` (051-secrets-providers,
 * FR-010/FR-021, NFR-002/NFR-003/NFR-006).
 *
 * Full CRUD over a gitignored local file — values SEALED at rest with aes-256-gcm (`node:crypto`
 * only; no network, no vendor SDK — fully OSS, OSS-only-defaults):
 *
 *   - `.ever/secrets.local.sealed` — the sealed store (JSON of base64 `iv.tag.ciphertext` blobs
 *     keyed by scope + name). NEVER committed: the data repo keeps by-name references only
 *     (Principle 1/9). [NEEDS CLARIFICATION FR-010 — shipped provisional default: gitignored
 *     local store, NOT sealed-in-Git; routed to Governance behind this module's seam.]
 *   - `.ever/secrets.key` — the sealing key. CREDS-FREE (FR-021, NFR-006): when
 *     `EVER_SECRETS_KEY` is absent the store GENERATES a 32-byte key on FIRST USE and persists it
 *     here (gitignored), so `set`/`list`/`get` work with ZERO env. A user-supplied
 *     `EVER_SECRETS_KEY` (by NAME, via env — the FR-011 env-only bootstrap) overrides it.
 *     [NEEDS CLARIFICATION FR-021 — shipped provisional default: a gitignored key FILE (vs an OS
 *     keystore), behind {@link resolveSealingKey} so a Governance ruling moves it without
 *     changing callers.]
 *
 * Both files are shielded by an idempotently-maintained `.ever/.gitignore` (written on first
 * persist), so the sealed store and the auto-generated key can never land in the data repo.
 * `list` returns names + non-secret metadata ONLY — never values (NFR-002, invariant I7). Scope
 * addressing (FR-009) buckets per `{project, environment}`; omitting the scope uses the default
 * bucket, exactly the pre-051 by-name behavior.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { SecretsMeta, SecretsScope } from '@ever-zero/plugin';

/** The store directory under the project root (matches the manifest `needs.fs` grant). */
export const EVER_SECRETS_DIR = '.ever';
/** The sealed store file (gitignored — the FR-010 shipped provisional default). */
export const SEALED_STORE_FILE = 'secrets.local.sealed';
/** The auto-generated sealing-key file (gitignored — the FR-021 shipped provisional default). */
export const SEALING_KEY_FILE = 'secrets.key';
/** The by-NAME env override for the sealing key (a declared `needs.secrets` name, FR-011). */
export const SEALING_KEY_ENV = 'EVER_SECRETS_KEY';

/** One sealed entry at rest: the blob + non-secret metadata (never a plaintext value). */
interface SealedEntry {
  /** base64(iv).base64(authTag).base64(ciphertext) — aes-256-gcm. */
  readonly v: string;
  readonly updatedAt: string;
}

/** The store file shape (versioned so a future ruling can migrate it). */
interface SealedStoreFile {
  readonly version: 1;
  readonly entries: Record<string, Record<string, SealedEntry>>;
}

/** Options for {@link createEverSecretsStore}. */
export interface EverSecretsStoreOptions {
  /** The project root the `.ever/` store lives under. */
  readonly root: string;
  /** The env map the by-NAME key override is read from (defaults to `process.env`). */
  readonly env?: Record<string, string | undefined>;
}

/** The bucket key for a scope: the default bucket when no scope is given (FR-009 back-compat). */
function scopeKey(scope?: SecretsScope): string {
  return `p:${scope?.project ?? ''}|e:${scope?.environment ?? ''}`;
}

/**
 * Resolve the 32-byte sealing key — the CREDS-FREE seam (FR-021, NFR-006):
 *   1. `EVER_SECRETS_KEY` set (by NAME via env — the FR-011 env-only bootstrap) ⇒ derive a
 *      deterministic 32-byte key from it (sha-256), so any passphrase-shaped value works;
 *   2. the persisted `.ever/secrets.key` file ⇒ reuse it;
 *   3. NEITHER ⇒ GENERATE 32 random bytes, persist them hex-encoded to the gitignored key file,
 *      and use them — zero env required, the backend is fully working on first use.
 */
export function resolveSealingKey(opts: EverSecretsStoreOptions): Buffer {
  const env = opts.env ?? process.env;
  const override = env[SEALING_KEY_ENV];
  if (typeof override === 'string' && override.trim().length > 0) {
    return createHash('sha256').update(override.trim(), 'utf8').digest();
  }
  const dir = join(opts.root, EVER_SECRETS_DIR);
  const keyPath = join(dir, SEALING_KEY_FILE);
  if (existsSync(keyPath)) {
    const hex = readFileSync(keyPath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  }
  // First use with zero env: generate + persist (gitignored) — the creds-free guarantee (FR-021).
  const key = randomBytes(32);
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyPath, key.toString('hex') + '\n', 'utf8');
  ensureGitignore(opts.root);
  return key;
}

/**
 * Idempotently shield the key + sealed store behind `.ever/.gitignore` so neither can land in the
 * data repo (Principle 1/9; the FR-010/FR-021 gitignored shipped defaults). Appends only the
 * missing lines; an existing file is never rewritten wholesale.
 */
export function ensureGitignore(root: string): void {
  const dir = join(root, EVER_SECRETS_DIR);
  mkdirSync(dir, { recursive: true });
  const gitignorePath = join(dir, '.gitignore');
  const wanted = [SEALING_KEY_FILE, SEALED_STORE_FILE];
  let existing = '';
  if (existsSync(gitignorePath)) existing = readFileSync(gitignorePath, 'utf8');
  const present = new Set(
    existing
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0),
  );
  const missing = wanted.filter((w) => !present.has(w));
  if (missing.length === 0) return;
  const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(gitignorePath, prefix + missing.join('\n') + '\n', 'utf8');
}

/** Seal one value: aes-256-gcm with a random 12-byte iv → `iv.tag.ciphertext` (base64 parts). */
function seal(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${ct.toString('base64')}`;
}

/** Unseal one blob, or `undefined` on a malformed/forged blob (fail soft, never a crash). */
function unseal(key: Buffer, blob: string): string | undefined {
  const parts = blob.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const iv = Buffer.from(parts[0]!, 'base64');
    const tag = Buffer.from(parts[1]!, 'base64');
    const ct = Buffer.from(parts[2]!, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return undefined; // wrong key / tampered blob — absent, never a fabricated value.
  }
}

/**
 * The full-CRUD sealed store — the widened `SecretsProvider` shape PLUS the synchronous
 * `listSnapshot()` the dashboard's synchronous request path reads (the same sync-snapshot seam the
 * Domains default provider exposes). All members implemented: this is the only `list`-capable
 * default-eligible backend, which is why it must be creds-free (FR-021).
 */
export interface EverSecretsStore {
  get(name: string, scope?: SecretsScope): Promise<string | undefined>;
  has(name: string, scope?: SecretsScope): Promise<boolean>;
  list(scope?: SecretsScope): Promise<readonly SecretsMeta[]>;
  set(name: string, value: string, scope?: SecretsScope): Promise<void>;
  delete(name: string, scope?: SecretsScope): Promise<void>;
  /** SYNC names+metadata snapshot for the dashboard's synchronous render path — never values. */
  listSnapshot(scope?: SecretsScope): readonly SecretsMeta[];
}

/** Compare two buffers without leaking length/timing (defensive; keys are same-length here). */
export function keysEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Create the sealed local store (051 FR-010/FR-021). LAZY key resolution: the sealing key is
 * resolved (and, creds-free, generated + persisted) on the FIRST operation that needs it, so
 * constructing the provider is free and a boot with no secret traffic touches no file.
 */
export function createEverSecretsStore(opts: EverSecretsStoreOptions): EverSecretsStore {
  const storePath = join(opts.root, EVER_SECRETS_DIR, SEALED_STORE_FILE);
  let cachedKey: Buffer | undefined;
  const key = (): Buffer => (cachedKey ??= resolveSealingKey(opts));

  const read = (): SealedStoreFile => {
    if (!existsSync(storePath)) return { version: 1, entries: {} };
    try {
      const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as SealedStoreFile;
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
        return parsed;
      }
    } catch {
      /* corrupt store ⇒ treated as empty (degrade visibly via missing names, never a crash) */
    }
    return { version: 1, entries: {} };
  };

  const write = (file: SealedStoreFile): void => {
    mkdirSync(join(opts.root, EVER_SECRETS_DIR), { recursive: true });
    writeFileSync(storePath, JSON.stringify(file, null, 2) + '\n', 'utf8');
    ensureGitignore(opts.root);
  };

  const metasOf = (file: SealedStoreFile, scope?: SecretsScope): SecretsMeta[] => {
    const bucket = file.entries[scopeKey(scope)] ?? {};
    return Object.entries(bucket)
      .map(([name, entry]) => ({
        name,
        updatedAt: entry.updatedAt,
        ...(scope !== undefined ? { scope } : {}),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  return {
    async get(name, scope) {
      const entry = read().entries[scopeKey(scope)]?.[name];
      return entry === undefined ? undefined : unseal(key(), entry.v);
    },
    async has(name, scope) {
      return read().entries[scopeKey(scope)]?.[name] !== undefined;
    },
    async list(scope) {
      return metasOf(read(), scope);
    },
    listSnapshot(scope) {
      return metasOf(read(), scope);
    },
    async set(name, value, scope) {
      const file = read();
      const k = scopeKey(scope);
      const bucket = { ...(file.entries[k] ?? {}) };
      bucket[name] = { v: seal(key(), value), updatedAt: new Date().toISOString() };
      write({ version: 1, entries: { ...file.entries, [k]: bucket } });
    },
    async delete(name, scope) {
      const file = read();
      const k = scopeKey(scope);
      const bucket = { ...(file.entries[k] ?? {}) };
      delete bucket[name];
      write({ version: 1, entries: { ...file.entries, [k]: bucket } });
    },
  };
}
