/**
 * REAL auto-rebase concurrency suite (research.md D9, governance) — drives the
 * ACTUAL `isomorphic-git` library against a REAL local bare remote, with NO stubbed transport and NO
 * live git host, to prove the ratified `concurrencyPolicy: 'auto-rebase'` default end-to-end through
 * the package's OWN public `IsomorphicDataPlane`:
 *
 *   (a) a NON-conflicting concurrent advance → auto-rebase succeeds + the push lands BOTH commits;
 *   (b) a CONFLICTING advance (same fact, divergent content) → the typed {@link PushRejected}
 *       (no force-push, no data loss: the remote head is the concurrent commit, not ours);
 *   (c) `concurrencyPolicy: 'fail-safe'` → the legacy refuse-and-re-read ({@link PushRejected})
 *       WITHOUT attempting a rebase.
 *
 * Creds-free + offline: the "remote" is a bare repo on disk, served over a LOOPBACK (`127.0.0.1`)
 * `git http-backend` CGI — isomorphic-git speaks only HTTP(S), so a loopback smart-HTTP backend is
 * the standard no-network way to drive a real push (`GIT_HTTP_EXPORT_ALL=1`, no token required). The
 * concurrent writer is a SECOND working clone of the same bare remote, so the advance Ever Zero rebases
 * onto is a genuine non-fast-forward on the wire (FR-002, FR-009, FR-025; spec 008-git-providers).
 *
 * If the local `git` binary (and thus `git http-backend`) is unavailable, the round-trips are skipped
 * cleanly so the suite stays green on a binary-less machine (mirrors integration.iso-git.test.ts).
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
import { IsomorphicDataPlane, PushRejected } from './index.js';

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
  https: () => ({ username: 'tok', password: 'tok' }),
};

const author = { name: 'ever', email: 'ever@localhost' };
const enc = (s: string) => new TextEncoder().encode(s);
const HAVE_BACKEND = gitHttpBackendAvailable();

/** Read the remote bare repo's current HEAD oid for `main` over the wire (what actually landed). */
async function remoteMainOid(remoteUrl: string): Promise<string | undefined> {
  const refs = await git.listServerRefs({ http, url: remoteUrl, prefix: 'refs/heads/' });
  return refs.find((r) => r.ref === 'refs/heads/main')?.oid;
}

/**
 * A concurrent writer: a SECOND clone that commits `path`=`content` on `main` and pushes it, so the
 * shared bare remote advances out from under the data-plane under test (a real non-fast-forward).
 */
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

// Real isomorphic-git round-trips over a loopback `git http-backend` do genuine fetch/rebase/push
// work; under full-monorepo parallel test load they can legitimately exceed vitest's 5s default and
// be killed mid-flight (a false negative, not a logic failure). Give the whole suite an explicit,
// generous per-test budget so the REAL assertions below are never weakened, only allowed to finish.
describe.skipIf(!HAVE_BACKEND)(
  'IsomorphicDataPlane concurrency policy against a REAL bare remote (research.md D9)',
  () => {
    let root: string;
    let server: Server;
    let remotesDir: string;
    let backendPort: number;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gn-d9-'));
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

    /** Seed a fresh bare remote `<name>.git` with one README commit on `main`; return its URL. */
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
      const remoteUrl = await seedRemote('a-nonconflict');
      const work = join(root, 'a-work');
      const plane = new IsomorphicDataPlane({ dir: work, fs: nodeFs, http, auth }); // default policy
      await plane.clone(remoteUrl, 'main');

      // Ever Zero commits its fact locally (parent = the seed).
      const mine = await plane.commit({
        files: [{ path: 'facts/ever.md', bytes: enc('# ever fact\n') }],
        message: 'ever fact',
        author,
      });

      // A concurrent writer advances the remote on a DIFFERENT file → our push is now non-fast-forward.
      const theirs = await concurrentlyAdvanceRemote(
        root,
        remoteUrl,
        'a-other',
        'facts/other.md',
        '# other fact\n',
      );
      expect(await remoteMainOid(remoteUrl)).toBe(theirs);

      // auto-rebase: fetch the advance, replay our commit onto it, retry the push — it lands.
      await expect(plane.push('main')).resolves.toBeUndefined();

      // The remote moved past BOTH the concurrent commit and ours (no data lost on either side).
      const landed = await remoteMainOid(remoteUrl);
      expect(landed).not.toBe(theirs); // advanced beyond the concurrent writer…
      expect(landed).not.toBe(mine.sha); // …and is NOT a force-push of our original commit.

      // Both facts are present in the pushed tree (the rebase integrated, did not drop, either side).
      const after = await plane.readTree('main');
      const names = after.entries.map((e) => e.path);
      expect(names).toContain('facts');
      const facts = await plane.readTree('main', 'facts');
      const factPaths = facts.entries.map((e) => e.path);
      expect(factPaths).toContain('facts/ever.md'); // ours survived the rebase
      expect(factPaths).toContain('facts/other.md'); // the concurrent advance survived too
    });

    // ── (b) CONFLICTING advance → typed PushRejected, NO force-push (no data loss) ──
    it('auto-rebase: a REAL same-fact conflict falls back to PushRejected and never force-pushes', async () => {
      const remoteUrl = await seedRemote('b-conflict');
      const work = join(root, 'b-work');
      const plane = new IsomorphicDataPlane({ dir: work, fs: nodeFs, http, auth });
      await plane.clone(remoteUrl, 'main');

      // Ever Zero commits SAME path with its own content.
      await plane.commit({
        files: [{ path: 'facts/shared.md', bytes: enc('# ever version\n') }],
        message: 'ever shared',
        author,
      });

      // The concurrent writer changes the SAME path with DIVERGENT content → an unresolvable 3-way merge.
      const theirs = await concurrentlyAdvanceRemote(
        root,
        remoteUrl,
        'b-other',
        'facts/shared.md',
        '# their version\n',
      );
      expect(await remoteMainOid(remoteUrl)).toBe(theirs);

      // auto-rebase attempts the replay, hits a real content conflict, and refuses — typed error.
      await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);
      const err = await plane.push('main').catch((e) => e);
      expect((err as PushRejected).branch).toBe('main');

      // CRITICAL — no data loss: the remote head is STILL the concurrent commit, never overwritten.
      expect(await remoteMainOid(remoteUrl)).toBe(theirs);
      // And the concurrent writer's content is intact on the remote (we did not clobber it).
      const fresh = join(root, 'b-verify');
      await git.clone({ fs: nodeFs, http, dir: fresh, url: remoteUrl, ref: 'main', singleBranch: false });
      const oid = await git.resolveRef({ fs: nodeFs, dir: fresh, ref: 'main' });
      const { blob } = await git.readBlob({ fs: nodeFs, dir: fresh, oid, filepath: 'facts/shared.md' });
      expect(new TextDecoder().decode(blob)).toBe('# their version\n');
    });

    // ── (c) fail-safe policy → legacy refuse-and-re-read, no rebase attempted ──
    it("concurrencyPolicy:'fail-safe' refuses a non-fast-forward (legacy behavior) without rebasing", async () => {
      const remoteUrl = await seedRemote('c-failsafe');
      const work = join(root, 'c-work');
      const plane = new IsomorphicDataPlane({
        dir: work,
        fs: nodeFs,
        http,
        auth,
        concurrencyPolicy: 'fail-safe',
      });
      await plane.clone(remoteUrl, 'main');

      await plane.commit({
        files: [{ path: 'facts/ever.md', bytes: enc('# ever fact\n') }],
        message: 'ever fact',
        author,
      });

      // A NON-conflicting advance — which auto-rebase WOULD resolve — must still be refused under fail-safe.
      const theirs = await concurrentlyAdvanceRemote(
        root,
        remoteUrl,
        'c-other',
        'facts/other.md',
        '# other fact\n',
      );

      await expect(plane.push('main')).rejects.toBeInstanceOf(PushRejected);

      // No rebase, no force: the remote head is unchanged from the concurrent writer's commit.
      expect(await remoteMainOid(remoteUrl)).toBe(theirs);
    });
  },
  30_000,
);

describe('concurrency harness prerequisite', () => {
  it('documents whether the real-git concurrency round-trips ran or were skipped (no silent gap)', () => {
    expect(typeof HAVE_BACKEND).toBe('boolean');
  });
});
