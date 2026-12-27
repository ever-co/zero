/**
 * @ever-zero/git-core — the data-plane BACKEND selector (008 T061 extra).
 *
 * isomorphic-git (pure-JS) is the DEFAULT backend and is always available. The native-git-binary
 * `simple-git` backend is OPT-IN: it is selected ONLY when `EVER_GIT_BACKEND=simple-git` is set AND
 * the optional peer dep + a `git` binary actually resolve on this host (so a stray env var can never
 * degrade to an unusable backend). This keeps the OSS default fully pure-JS while letting a host that
 * wants the native fast-path turn it on explicitly.
 */

import { simpleGitAvailable } from './simple-git.js';

/** The data-plane backends git-core can drive. */
export type GitBackend = 'isomorphic' | 'simple-git';

/** The env var that opts into the native `simple-git` backend. */
export const GIT_BACKEND_ENV = 'EVER_GIT_BACKEND';

/**
 * Choose the data-plane backend for this host. Returns `'isomorphic'` (the default) unless
 * `env.EVER_GIT_BACKEND === 'simple-git'` AND `simple-git` (plus a `git` binary) actually resolves;
 * an unresolvable request falls back to `'isomorphic'` rather than failing (the pure-JS floor always
 * works). Reads from an injected `env` (defaults to `process.env`) so it is trivially testable.
 */
export async function selectBackend(
  env: Record<string, string | undefined> = process.env,
): Promise<GitBackend> {
  const requested = env[GIT_BACKEND_ENV];
  if (requested !== 'simple-git') return 'isomorphic';
  return (await simpleGitAvailable()) ? 'simple-git' : 'isomorphic';
}
