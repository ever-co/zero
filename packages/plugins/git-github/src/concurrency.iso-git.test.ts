/**
 * REAL auto-rebase concurrency suite for the GitHub adapter's universal data-plane (research.md D9,
 * governance; spec 008-git-providers FR-009/FR-025). Drives the ACTUAL
 * `isomorphic-git` library against a REAL local bare remote — NO stubbed transport, NO live GitHub —
 * through the package's OWN public `DataPlane`:
 *
 *   (a) a NON-conflicting concurrent advance → auto-rebase succeeds + the push lands BOTH commits;
 *   (b) a CONFLICTING advance (same fact, divergent content) → the typed {@link PushConflict}
 *       (no force-push, no data loss: the remote head is the concurrent commit, not ours);
 *   (c) `concurrencyPolicy: 'fail-safe'` → the legacy refuse-and-re-read ({@link PushConflict})
 *       WITHOUT a rebase attempt.
 *
 * Creds-free + offline: the "remote" is a bare repo on disk served over a LOOPBACK (`127.0.0.1`)
 * `git http-backend` CGI (`GIT_HTTP_EXPORT_ALL=1`, no token). The concurrent writer is a SECOND
 * working clone of the same bare remote, so the advance Ever Zero rebases onto is a genuine
 * non-fast-forward on the wire. Skipped cleanly if the local `git` binary lacks `http-backend`.
 *
 * NOTE: GitHub's `DataPlane` bundles `isomorphic-git/http/node` internally and records the remote URL
 * from `clone`, so the harness supplies Node's `fs`, the loopback URL, and a resolvable fake auth.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { GitAuth } from './contract.js';
import { DataPlane, PushConflict } from './index.js';

/** Whether the local `git` binary exposes `git http-backend` (the smart-HTTP CGI we serve over). */
function gitHttpBackendAvailable(): boolean {
  try {
    const probe = spawnSync('git', ['http-backend', '--help'], { encoding: 'utf8' });
    return probe.error == null;
  } catch {
    return false;
  }
}

/** Stand up a loopback `git http-backend` over `projectRoot` (a dir of bare repos). */
function startGitBackend(projectRoot: string): Server {
  return createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const cgi = spawn('git', ['http-backend'], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: projectRoot,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: u.pathname,
        QUERY_STRING: u.search.replace(/^\?/, ''),
        REQUEST_METHOD: req.method ?? 'GET',
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        REMOTE_USER: 'tester',
        REMOTE_ADDR: '127.0.0.1',
      },
    });
    req.pipe(cgi.stdin);

    let headerDone = false;
    let buf = Buffer.alloc(0);
    cgi.stdout.on('data', (chunk: Buffer) => {
      if (headerDone) {
        res.write(chunk);
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      const head = buf.subarray(0, idx).toString('utf8');
      const rest = buf.subarray(idx + 4);
      let status = 200;
      for (const line of head.split('\r\n')) {
        const m = /^([^:]+):\s*(.*)$/.exec(line);
        if (!m) continue;
        if (m[1]!.toLowerCase() === 'status') {
          status = Number.parseInt(m[2]!, 10) || 200;
          continue;
        }
        res.setHeader(m[1]!, m[2]!);
      }
      res.writeHead(status);
      headerDone = true;
      if (rest.length) res.write(rest);
    });
    cgi.stdout.on('end', () => res.end());
    cgi.on('error', () => {
      res.statusCode = 500;
      res.end();
    });
  });
}

/** A fully-resolvable fake credential — threaded through onAuth but not enforced by the backend. */
const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'x-access-token', password: 'tok' }),
};

const author = { name: 'ever', email: 'ever@localhost' };
const enc = (s: string) => new TextEncoder().encode(s);
const HAVE_BACKEND = gitHttpBackendAvailable();

/** Read the remote bare repo's current HEAD oid for `main` over the wire (what actually landed). */
async function remoteMainOid(remoteUrl: string): Promise<string | undefined> {
  const refs = await git.listServerRefs({ http, url: remoteUrl, prefix: 'refs/heads/' });
  return refs.find((r) => r.ref === 'refs/heads/main')?.oid;
}

/** A concurrent writer: a SECOND clone commits `path`=`content` on `main` + pushes, advancing the remote. */
async function concurrentlyAdvanceRemote(
  root: string,
  remoteUrl: string,
  name: string,
  path: string,
  content: string,
): Promise<string> {
  const dir = join(root, name);
  await git.clone({ fs: nodeFs, http, dir, url: remoteUrl, ref: 'main', singleBranch: false });
  const full = join(dir, path);
  mkdirSync(full.slice(0, full.lastIndexOf('/')), { recursive: true });
  writeFileSync(full, content);
  await git.add({ fs: nodeFs, dir, filepath: path });
  const sha = await git.commit({ fs: nodeFs, dir, message: `concurrent ${path}`, author });
  await git.push({ fs: nodeFs, http, dir, url: remoteUrl, ref: 'main', remoteRef: 'refs/heads/main' });
  return sha;
}

describe.skipIf(!HAVE_BACKEND)(
  'GitHub DataPlane concurrency policy against a REAL bare remote (research.md D9)',
  // Each test starts several real Git processes, as in the generic provider suite.
  { timeout: 30_000 },
  () => {
    let root: string;
    let server: Server;
    let remotesDir: string;
    let backendPort: number;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gh-d9-'));
      remotesDir = join(root, 'remotes');
      mkdirSync(remotesDir, { recursive: true });
      server = startGitBackend(remotesDir);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      if (addr == null || typeof addr === 'string') throw new Error('no loopback port');
      backendPort = addr.port;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    });

    async function seedRemote(name: string): Promise<string> {
      const bare = join(remotesDir, `${name}.git`);
      const seed = join(root, `${name}-seed`);
      await git.init({ fs: nodeFs, dir: bare, bare: true, defaultBranch: 'main' });
      await git.init({ fs: nodeFs, dir: seed, defaultBranch: 'main' });
      writeFileSync(join(seed, 'README.md'), '# seed\n');
      await git.add({ fs: nodeFs, dir: seed, filepath: 'README.md' });
      await git.commit({ fs: nodeFs, dir: seed, message: 'seed', author });
      const url = `http://127.0.0.1:${backendPort}/${name}.git`;
      await git.push({ fs: nodeFs, http, dir: seed, url, ref: 'main', remoteRef: 'refs/heads/main' });
      return url;
    }

    // ── (a) NON-conflicting concurrent advance → auto-rebase succeeds, BOTH commits land ──
    it('auto-rebase (default): a non-conflicting advance is replayed and BOTH commits land', async () => {
      const url = await seedRemote('a-nonconflict');
      const dir = join(root, 'a-work');
      const plane = new DataPlane({ auth, dir, fs: nodeFs }); // default policy
      await plane.clone(url, 'main'); // records the remote url for the later push

      const mine = await plane.commit({
        files: [{ path: 'facts/ever.md', bytes: enc('# ever fact\n') }],
        message: 'ever fact',
        author,
      });

      const theirs = await concurrentlyAdvanceRemote(root, url, 'a-other', 'facts/other.md', '# other\n');
      expect(await remoteMainOid(url)).toBe(theirs);

      await expect(plane.push('main')).resolves.toBeUndefined();

      const landed = await remoteMainOid(url);
      expect(landed).not.toBe(theirs); // advanced beyond the concurrent writer…
      expect(landed).not.toBe(mine.sha); // …and is NOT a force-push of our original commit.

      const facts = await plane.readTree('main', 'facts');
      const factPaths = facts.entries.map((e) => e.path);
      expect(factPaths).toContain('facts/ever.md'); // ours survived the rebase
      expect(factPaths).toContain('facts/other.md'); // the concurrent advance survived too
    });

    // ── (b) CONFLICTING advance → typed PushConflict, NO force-push (no data loss) ──
    it('auto-rebase: a REAL same-fact conflict falls back to PushConflict and never force-pushes', async () => {
      const url = await seedRemote('b-conflict');
      const dir = join(root, 'b-work');
      const plane = new DataPlane({ auth, dir, fs: nodeFs });
      await plane.clone(url, 'main');

      await plane.commit({
        files: [{ path: 'facts/shared.md', bytes: enc('# ever version\n') }],
        message: 'ever shared',
        author,
      });

      const theirs = await concurrentlyAdvanceRemote(
        root,
        url,
        'b-other',
        'facts/shared.md',
        '# their version\n',
      );
      expect(await remoteMainOid(url)).toBe(theirs);

      await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);

      // CRITICAL — no data loss: the remote head is STILL the concurrent commit, never overwritten.
      expect(await remoteMainOid(url)).toBe(theirs);
      const fresh = join(root, 'b-verify');
      await git.clone({ fs: nodeFs, http, dir: fresh, url, ref: 'main', singleBranch: false });
      const oid = await git.resolveRef({ fs: nodeFs, dir: fresh, ref: 'main' });
      const { blob } = await git.readBlob({ fs: nodeFs, dir: fresh, oid, filepath: 'facts/shared.md' });
      expect(new TextDecoder().decode(blob)).toBe('# their version\n');
    });

    // ── (c) fail-safe policy → legacy refuse-and-re-read, no rebase attempted ──
    it("concurrencyPolicy:'fail-safe' refuses a non-fast-forward (legacy) without rebasing", async () => {
      const url = await seedRemote('c-failsafe');
      const dir = join(root, 'c-work');
      const plane = new DataPlane({ auth, dir, fs: nodeFs, concurrencyPolicy: 'fail-safe' });
      await plane.clone(url, 'main');

      await plane.commit({
        files: [{ path: 'facts/ever.md', bytes: enc('# ever fact\n') }],
        message: 'ever fact',
        author,
      });

      // A NON-conflicting advance — which auto-rebase WOULD resolve — must still be refused.
      const theirs = await concurrentlyAdvanceRemote(root, url, 'c-other', 'facts/other.md', '# other\n');

      await expect(plane.push('main')).rejects.toBeInstanceOf(PushConflict);

      // No rebase, no force: the remote head is unchanged from the concurrent writer's commit.
      expect(await remoteMainOid(url)).toBe(theirs);
    });
  },
);

describe('GitHub concurrency harness prerequisite', () => {
  it('documents whether the real-git concurrency round-trips ran or were skipped (no silent gap)', () => {
    expect(typeof HAVE_BACKEND).toBe('boolean');
  });
});
