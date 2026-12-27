/**
 * @ever-zero/kernel — the WRITE-ONLY backend tolerance (051, T009; FR-003, NFR-001).
 *
 * A backend with `get` omitted (or a `get` throwing the typed signal) surfaces the DISTINCT
 * `write-only` `SecretResolution` via `ScopedSecrets.resolveStatus` — never `not-provisioned`
 * when the backend holds the secret, and never a fabricated value. The pre-051 three states
 * (`provisioned` / `not-provisioned` / `denied`) are untouched.
 */

import { describe, it, expect } from 'vitest';
import {
  ScopedSecrets,
  EnvSecretsProvider,
  WriteOnlyBackendError,
  isWriteOnlyBackendError,
  type SecretsProvider,
} from '../src/index.js';

describe('write-only via structural omission (no get)', () => {
  const sealed: SecretsProvider = {
    has: (name) => name === 'SEALED',
    list: async () => [{ name: 'SEALED' }],
    set: async () => {},
    delete: async () => {},
  };

  it('a granted name the backend HOLDS resolves to the DISTINCT write-only state', async () => {
    const scoped = new ScopedSecrets(sealed, ['SEALED']);
    await expect(scoped.handle('SEALED').resolveStatus()).resolves.toEqual({
      status: 'write-only',
      name: 'SEALED',
    });
    // resolve() (the value path) never fabricates — undefined, not a fake value.
    await expect(scoped.handle('SEALED').resolve()).resolves.toBeUndefined();
  });

  it('a granted name the backend does NOT hold is honestly not-provisioned', async () => {
    const scoped = new ScopedSecrets(sealed, ['ABSENT']);
    await expect(scoped.handle('ABSENT').resolveStatus()).resolves.toEqual({
      status: 'not-provisioned',
      name: 'ABSENT',
    });
  });

  it('an UNDECLARED name stays denied — the provider is never consulted (FR-013/least privilege)', async () => {
    const scoped = new ScopedSecrets(sealed, []);
    await expect(scoped.handle('SEALED').resolveStatus()).resolves.toEqual({
      status: 'denied',
      name: 'SEALED',
    });
  });
});

describe('write-only via the typed thrown signal', () => {
  it('a get throwing WriteOnlyBackendError maps to the same distinct state', async () => {
    const throwing: SecretsProvider = {
      get: (name) => {
        throw new WriteOnlyBackendError(name);
      },
      has: () => true,
    };
    const scoped = new ScopedSecrets(throwing, ['SEALED']);
    await expect(scoped.handle('SEALED').resolveStatus()).resolves.toEqual({
      status: 'write-only',
      name: 'SEALED',
    });
  });

  it('isWriteOnlyBackendError guards both the class and the structural reason', () => {
    expect(isWriteOnlyBackendError(new WriteOnlyBackendError('X'))).toBe(true);
    const structural = Object.assign(new Error('sealed'), { reason: 'write-only-backend' });
    expect(isWriteOnlyBackendError(structural)).toBe(true);
    expect(isWriteOnlyBackendError(new Error('other'))).toBe(false);
    expect(isWriteOnlyBackendError(undefined)).toBe(false);
  });

  it('a get throwing an UNRELATED error is rethrown — never masked as write-only', async () => {
    const failing: SecretsProvider = {
      get: () => {
        throw new Error('backend exploded');
      },
    };
    const scoped = new ScopedSecrets(failing, ['X']);
    await expect(scoped.handle('X').resolveStatus()).rejects.toThrow('backend exploded');
  });
});

describe('pre-051 states untouched (FR-012)', () => {
  it('provisioned / not-provisioned / denied resolve exactly as before over Env', async () => {
    const scoped = new ScopedSecrets(new EnvSecretsProvider({ A: '1' }), ['A', 'B']);
    await expect(scoped.handle('A').resolveStatus()).resolves.toEqual({
      status: 'provisioned',
      name: 'A',
      value: '1',
    });
    await expect(scoped.handle('B').resolveStatus()).resolves.toEqual({
      status: 'not-provisioned',
      name: 'B',
    });
    await expect(scoped.handle('C').resolveStatus()).resolves.toEqual({
      status: 'denied',
      name: 'C',
    });
  });
});
