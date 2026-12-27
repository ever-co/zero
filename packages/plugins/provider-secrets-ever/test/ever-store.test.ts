/**
 * @ever-zero/provider-secrets-ever — the sealed local store, CREDS-FREE end-to-end (051, T014;
 * FR-010/FR-021, NFR-002/NFR-006, invariants I2/I7).
 *
 * Real files in a fresh temp dir — no mocks, no env, no network:
 *   - ZERO env: `set` → `list` → `get` roundtrip works; the sealing key is AUTO-GENERATED and
 *     PERSISTED to the gitignored `.ever/secrets.key` on first use (FR-021, NFR-006);
 *   - values are SEALED at rest (the store file never contains the plaintext);
 *   - `list` returns names + metadata ONLY — never a value (NFR-002, invariant I7);
 *   - `.ever/.gitignore` shields both the key and the sealed store (idempotently);
 *   - `EVER_SECRETS_KEY` set by NAME overrides the generated key deterministically;
 *   - scope buckets (`{project, environment}`) isolate entries; no scope = the pre-051 bucket;
 *   - a corrupt store file degrades to empty — never a crash;
 *   - the plugin object provides EXACTLY `['ever.secrets']` (invariant I1).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SecretsProviderRef } from '@ever-zero/plugin';

import everSecretsPlugin, {
  createEverSecretsStore,
  resolveSealingKey,
  EVER_SECRETS_DIR,
  SEALED_STORE_FILE,
  SEALING_KEY_FILE,
  EVER_SECRETS_BACKEND,
} from '../src/index.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ever-secrets-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A store rooted at the fresh dir with an EMPTY env — the zero-credential floor (FR-021). */
function credsFreeStore() {
  return createEverSecretsStore({ root, env: {} });
}

describe('creds-free e2e (FR-021, NFR-006)', () => {
  it('set → list → get roundtrip works with ZERO env; the key is auto-generated + persisted', async () => {
    const store = credsFreeStore();

    await store.set('DATABASE_URL', 'postgres://localhost/dev');
    const metas = await store.list();
    expect(metas.map((m) => m.name)).toEqual(['DATABASE_URL']);
    await expect(store.get('DATABASE_URL')).resolves.toBe('postgres://localhost/dev');
    await expect(store.has('DATABASE_URL')).resolves.toBe(true);

    // The sealing key was GENERATED and PERSISTED (gitignored) on first use — no throw, no refusal.
    const keyPath = join(root, EVER_SECRETS_DIR, SEALING_KEY_FILE);
    expect(existsSync(keyPath)).toBe(true);
    expect(readFileSync(keyPath, 'utf8').trim()).toMatch(/^[0-9a-f]{64}$/i);
  });

  it('a SECOND store instance (fresh process) reuses the persisted key — values survive', async () => {
    await credsFreeStore().set('AI_GATEWAY_API_KEY', 'sk-test-123');
    // A brand-new instance over the same root (a new `0 secret` invocation) unseals the value.
    await expect(credsFreeStore().get('AI_GATEWAY_API_KEY')).resolves.toBe('sk-test-123');
  });

  it('values are SEALED at rest — the store file never contains the plaintext', async () => {
    await credsFreeStore().set('TOP_SECRET', 'hunter2-plaintext');
    const raw = readFileSync(join(root, EVER_SECRETS_DIR, SEALED_STORE_FILE), 'utf8');
    expect(raw).not.toContain('hunter2-plaintext');
    expect(raw).toContain('TOP_SECRET'); // names are the by-name handles — not secret (Principle 9)
  });

  it('list returns names + metadata ONLY — never a value field (NFR-002, I7)', async () => {
    const store = credsFreeStore();
    await store.set('A_NAME', 'a-value');
    const [meta] = await store.list();
    expect(meta).toBeDefined();
    expect(meta!.name).toBe('A_NAME');
    expect(meta!.updatedAt).toBeTruthy();
    expect(JSON.stringify(meta)).not.toContain('a-value');
    // The sync snapshot (the dashboard's synchronous render path) agrees.
    expect(store.listSnapshot().map((m) => m.name)).toEqual(['A_NAME']);
  });

  it('.ever/.gitignore shields the key + sealed store, idempotently and additively', async () => {
    // Pre-existing gitignore content must be PRESERVED (append, never rewrite wholesale).
    mkdirSync(join(root, EVER_SECRETS_DIR), { recursive: true });
    writeFileSync(join(root, EVER_SECRETS_DIR, '.gitignore'), 'pre-existing-line\n', 'utf8');

    const store = credsFreeStore();
    await store.set('X', '1');
    await store.set('Y', '2'); // a second write must not duplicate the lines

    const gitignore = readFileSync(join(root, EVER_SECRETS_DIR, '.gitignore'), 'utf8');
    const lines = gitignore.split(/\r?\n/).filter((l) => l.length > 0);
    expect(lines).toContain('pre-existing-line');
    expect(lines.filter((l) => l === SEALING_KEY_FILE)).toHaveLength(1);
    expect(lines.filter((l) => l === SEALED_STORE_FILE)).toHaveLength(1);
  });
});

describe('the EVER_SECRETS_KEY by-name override (FR-011 env-only bootstrap)', () => {
  it('an env-supplied key wins over any generated file key, deterministically', async () => {
    const env = { EVER_SECRETS_KEY: 'my-passphrase' };
    await createEverSecretsStore({ root, env }).set('K', 'sealed-with-passphrase');
    // Same passphrase, new instance → unseals.
    await expect(createEverSecretsStore({ root, env }).get('K')).resolves.toBe(
      'sealed-with-passphrase',
    );
    // No key file was persisted — the env override IS the key (nothing to generate).
    expect(existsSync(join(root, EVER_SECRETS_DIR, SEALING_KEY_FILE))).toBe(false);
    // A DIFFERENT key cannot unseal (absent, never a fabricated/garbled value).
    await expect(
      createEverSecretsStore({ root, env: { EVER_SECRETS_KEY: 'wrong' } }).get('K'),
    ).resolves.toBeUndefined();
  });

  it('resolveSealingKey derives 32 bytes from any passphrase shape', () => {
    const key = resolveSealingKey({ root, env: { EVER_SECRETS_KEY: 'short' } });
    expect(key.length).toBe(32);
  });
});

describe('scope addressing (FR-009)', () => {
  it('scope buckets isolate; omitting scope resolves the default (pre-051) bucket', async () => {
    const store = credsFreeStore();
    await store.set('TOKEN', 'default-bucket');
    await store.set('TOKEN', 'prod-value', { project: 'acme', environment: 'production' });

    await expect(store.get('TOKEN')).resolves.toBe('default-bucket');
    await expect(store.get('TOKEN', { project: 'acme', environment: 'production' })).resolves.toBe(
      'prod-value',
    );
    // list is per-bucket, and a scoped meta echoes its scope.
    const scoped = await store.list({ project: 'acme', environment: 'production' });
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.scope).toEqual({ project: 'acme', environment: 'production' });
    expect((await store.list()).map((m) => m.scope)).toEqual([undefined]);
  });

  it('delete removes exactly the addressed entry', async () => {
    const store = credsFreeStore();
    await store.set('A', '1');
    await store.set('A', '2', { environment: 'preview' });
    await store.delete('A');
    await expect(store.has('A')).resolves.toBe(false);
    await expect(store.get('A', { environment: 'preview' })).resolves.toBe('2');
  });
});

describe('degradation (never a crash)', () => {
  it('a corrupt store file reads as empty', async () => {
    mkdirSync(join(root, EVER_SECRETS_DIR), { recursive: true });
    writeFileSync(join(root, EVER_SECRETS_DIR, SEALED_STORE_FILE), 'NOT-JSON{{{', 'utf8');
    const store = credsFreeStore();
    await expect(store.list()).resolves.toEqual([]);
    await expect(store.get('anything')).resolves.toBeUndefined();
    // and the store recovers on the next write.
    await store.set('FRESH', 'ok');
    await expect(store.get('FRESH')).resolves.toBe('ok');
  });

  it('a tampered sealed blob unseals to undefined — never a fabricated value', async () => {
    const store = credsFreeStore();
    await store.set('T', 'real');
    const file = join(root, EVER_SECRETS_DIR, SEALED_STORE_FILE);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      entries: Record<string, Record<string, { v: string; updatedAt: string }>>;
    };
    const bucket = Object.values(parsed.entries)[0]!;
    bucket['T']!.v = bucket['T']!.v.replace(/[A-Za-z]/, (c) => (c === 'A' ? 'B' : 'A'));
    writeFileSync(file, JSON.stringify(parsed), 'utf8');
    await expect(credsFreeStore().get('T')).resolves.toBeUndefined();
  });
});

describe('the plugin object (invariant I1)', () => {
  it('provides EXACTLY the one ever.secrets ref, and the descriptor matches the contract', () => {
    expect(everSecretsPlugin.name).toBe('@ever-zero/provider-secrets-ever');
    expect(everSecretsPlugin.provides).toHaveLength(1);
    expect(everSecretsPlugin.provides![0]!.ref.id).toBe(SecretsProviderRef.id);
    expect(SecretsProviderRef.id).toBe('ever.secrets');
    expect(EVER_SECRETS_BACKEND.selectionId).toBe('ever');
    expect(EVER_SECRETS_BACKEND.providesToken).toBe('ever.secrets');
    expect(EVER_SECRETS_BACKEND.capabilities.canGet).toBe(true);
    expect(EVER_SECRETS_BACKEND.capabilities.canList).toBe(true);
  });
});
