import { describe, expect, it } from 'vitest';

import { DashboardAuth } from '../src/auth/adapter.js';
import { AuthError, isAuthError } from '../src/auth/contract.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';

const authed: EverAuthAdapter = {
  async getCurrentUser() {
    return { id: 'u1', handle: 'jane' };
  },
  async getGitHubToken() {
    return 'ghp_test';
  },
};

const unauthenticated: EverAuthAdapter = {
  async getCurrentUser() {
    return null;
  },
  async getGitHubToken() {
    throw new AuthError('unauthenticated', 'run `0 login` first');
  },
};

const revoked: EverAuthAdapter = {
  async getCurrentUser() {
    return { id: 'u1' };
  },
  async getGitHubToken() {
    throw new AuthError('token-revoked', 'the token was revoked');
  },
};

describe('EverAuthAdapter contract via DashboardAuth', () => {
  it('resolves the current user when authenticated', async () => {
    const da = new DashboardAuth(authed);
    expect(await da.isAuthenticated()).toBe(true);
    expect(await da.githubToken()).toBe('ghp_test');
  });

  it('surfaces the unauthenticated state as null, not an error', async () => {
    const da = new DashboardAuth(unauthenticated);
    expect(await da.currentUser()).toBeNull();
    await expect(da.githubToken()).rejects.toSatisfy((e) => isAuthError(e) && e.reason === 'unauthenticated');
  });

  it('distinguishes a revoked token as a typed AuthError reason', async () => {
    const da = new DashboardAuth(revoked);
    await expect(da.githubToken()).rejects.toSatisfy((e) => isAuthError(e) && e.reason === 'token-revoked');
  });
});
