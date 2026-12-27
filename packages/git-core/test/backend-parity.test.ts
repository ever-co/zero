/**
 * @ever-zero/git-core — backend PARITY proof (008 T061 extra, Edge Case / plan §Complexity).
 *
 * The optional native `simple-git` backend must produce IDENTICAL logical results to the default
 * isomorphic-git backend for the same content: the same tree/commit oid, the same `dataVersion`, and
 * the same commit sha for the same staged facts. This suite constructs BOTH backends over the SAME
 * seeded local repo and asserts they agree.
 *
 * It is GATED on `simple-git` (an optional peerDependency) + a native `git` binary being resolvable
 * (`it.skipIf`), so the ALWAYS-RUN suite stays green WITHOUT `simple-git` installed. When the peer dep
 * is present (locally / nightly) it runs for real. The `selectBackend` selector is tested
 * unconditionally below (it does not require the backend to be installed).
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as git from 'isomorphic-git';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  IsomorphicDataPlane,
  SimpleGitDataPlane,
  selectBackend,
  simpleGitAvailable,
  type GitAuth,
} from '../src/index.js';

const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'x-access-token', password: 'tok' }),
};
const author = { name: 'ever', email: 'ever@localhost' };
const enc = (s: string) => new TextEncoder().encode(s);

function gitBinaryAvailable(): boolean {
  try {
    return spawnSync('git', ['--version'], { encoding: 'utf8' }).error == null;
  } catch {
    return false;
  }
}

// Resolved once so `it.skipIf` can gate synchronously; `simpleGitAvailable()` also probes the binary.
let HAVE_SIMPLE_GIT = false;
try {
  HAVE_SIMPLE_GIT = await simpleGitAvailable();
} catch {
  HAVE_SIMPLE_GIT = false;
}

// ── the selector is testable WITHOUT the backend installed ──

describe('selectBackend (env-driven, safe fallback)', () => {
  it("defaults to 'isomorphic' when the env var is unset", async () => {
    expect(await selectBackend({})).toBe('isomorphic');
  });

  it("returns 'isomorphic' for any non-'simple-git' value", async () => {
    expect(await selectBackend({ EVER_GIT_BACKEND: 'anything' })).toBe('isomorphic');
  });

  it("picks 'simple-git' ONLY when requested AND resolvable, else falls back to 'isomorphic'", async () => {
    const chosen = await selectBackend({ EVER_GIT_BACKEND: 'simple-git' });
    // When the optional dep + git binary are present it must be 'simple-git'; otherwise 'isomorphic'.
    expect(chosen).toBe(HAVE_SIMPLE_GIT ? 'simple-git' : 'isomorphic');
  });
});

// ── the PARITY proof runs only when simple-git (+ git binary) is available ──

describe.skipIf(!HAVE_SIMPLE_GIT)('backend parity: simple-git ≡ isomorphic for the same content', () => {
  let root: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'gc-parity-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** Seed a fresh local (non-bare) repo with one README commit on `main`; return its dir. */
  async function seedRepo(name: string): Promise<string> {
    const dir = join(root, name);
    await git.init({ fs: nodeFs, dir, defaultBranch: 'main' });
    await nodeFs.promises.writeFile(join(dir, 'README.md'), '# seed\n');
    await git.add({ fs: nodeFs, dir, filepath: 'README.md' });
    await git.commit({ fs: nodeFs, dir, message: 'seed', author });
    // simple-git needs a user identity for the binary's commit.
    spawnSync('git', ['-C', dir, 'config', 'user.name', author.name]);
    spawnSync('git', ['-C', dir, 'config', 'user.email', author.email]);
    return dir;
  }

  it('both backends read the SAME seed dataVersion (commit oid)', async () => {
    const dir = await seedRepo('read-parity');
    const iso = new IsomorphicDataPlane({ auth, dir, dataVersionKind: 'commit-oid' });
    const sg = new SimpleGitDataPlane({ auth, dir });
    const isoV = await iso.dataVersion('main');
    const sgV = await sg.dataVersion('main');
    expect(sgV.hash).toBe(isoV.hash);
    expect(isoV.hash).toMatch(/^[0-9a-f]{40}$/);
  });

  it('a commit of the SAME fact yields the SAME tree via both backends (content-addressed)', async () => {
    // Commit the same fact content into two separate seeded repos, one per backend, and compare the
    // resulting TREE oid (content-addressed → identical for identical content regardless of backend).
    const isoDir = await seedRepo('commit-iso');
    const sgDir = await seedRepo('commit-sg');

    const iso = new IsomorphicDataPlane({ auth, dir: isoDir, dataVersionKind: 'tree-oid' });
    await iso.commit({
      files: [{ path: 'docs/post.md', bytes: enc('# hello\n') }],
      message: 'add a fact',
      author,
    });
    const isoTree = (await iso.dataVersion('main')).hash;

    const sg = new SimpleGitDataPlane({ auth, dir: sgDir });
    await sg.commit({
      files: [{ path: 'docs/post.md', bytes: enc('# hello\n') }],
      message: 'add a fact',
      author,
    });
    // simple-git's dataVersion is the commit oid; re-derive its TREE oid via the binary for parity.
    const sgTree = spawnSync('git', ['-C', sgDir, 'rev-parse', 'main^{tree}'], {
      encoding: 'utf8',
    }).stdout.trim();

    expect(sgTree).toBe(isoTree);
  });
});
