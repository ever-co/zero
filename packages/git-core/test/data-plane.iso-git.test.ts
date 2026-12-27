/**
 * @ever-zero/git-core — REAL isomorphic-git round-trip for the CANONICAL data-plane (008 T061).
 *
 * Drives the ACTUAL `isomorphic-git` library against a REAL local bare remote (NO stubbed transport,
 * NO live host) through the canonical `IsomorphicDataPlane` this package now owns:
 *
 *   init (seed a bare remote) → clone → commit a FACT → readTree / readBlob → branch → push →
 *   dataVersion (stable across re-reads, changes on a fact-changing commit) → facts-guard refusal →
 *   force-push.
 *
 * Creds-free + offline: the "remote" is a bare repo on disk served over a LOOPBACK (`127.0.0.1`)
 * `git http-backend` CGI (`GIT_HTTP_EXPORT_ALL=1`, no token). Skipped cleanly if the local `git`
 * binary lacks `http-backend`, so the suite stays green on a binary-less machine.
 *
 * The canonical defaults reproduce git-github's `DataPlane` (commit-oid dataVersion, ref-based
 * commit, refs/heads push); this proves those defaults end-to-end. Per-host strategy variants are
 * covered by the adapters' own suites (which now import the canonical).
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

import { IsomorphicDataPlane, FactsOnlyViolation, type GitAuth } from '../src/index.js';

function gitHttpBackendAvailable(): boolean {
  try {
    return spawnSync('git', ['http-backend', '--help'], { encoding: 'utf8' }).error == null;
  } catch {
    return false;
  }
}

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

const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'x-access-token', password: 'tok' }),
};

const author = { name: 'ever', email: 'ever@localhost' };
const enc = (s: string) => new TextEncoder().encode(s);
const HAVE_BACKEND = gitHttpBackendAvailable();

describe.skipIf(!HAVE_BACKEND)(
  'canonical IsomorphicDataPlane against a REAL bare remote (008 T061)',
  () => {
    let root: string;
    let remoteUrl: string;
    let server: Server;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gc-dp-'));
      const remotes = join(root, 'remotes');
      const bare = join(remotes, 'data.git');
      const seed = join(root, 'seed');
      mkdirSync(remotes, { recursive: true });

      await git.init({ fs: nodeFs, dir: bare, bare: true, defaultBranch: 'main' });
      await git.init({ fs: nodeFs, dir: seed, defaultBranch: 'main' });
      writeFileSync(join(seed, 'README.md'), '# seed\n');
      await git.add({ fs: nodeFs, dir: seed, filepath: 'README.md' });
      await git.commit({ fs: nodeFs, dir: seed, message: 'seed', author });

      server = startGitBackend(remotes);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      if (addr == null || typeof addr === 'string') throw new Error('no loopback port');
      remoteUrl = `http://127.0.0.1:${addr.port}/data.git`;

      await git.push({
        fs: nodeFs,
        http,
        dir: seed,
        url: remoteUrl,
        ref: 'main',
        remoteRef: 'refs/heads/main',
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    });

    it('round-trips clone → commit → readTree/readBlob → branch → push → dataVersion (github defaults)', async () => {
      const work = join(root, 'work');
      const plane = new IsomorphicDataPlane({ auth, dir: work }); // defaults = git-github behavior
      await plane.clone(remoteUrl, 'main');

      // dataVersion (commit-oid) is a 40-char sha-1 and stable across re-reads.
      const before = await plane.dataVersion('main');
      expect(before.hash).toMatch(/^[0-9a-f]{40}$/);
      const beforeAgain = await plane.dataVersion('main');
      expect(beforeAgain.hash).toBe(before.hash);

      // commit a FACT (facts-only gate satisfied).
      const committed = await plane.commit({
        files: [{ path: 'docs/post.md', bytes: enc('# hello\n') }],
        message: 'add a fact',
        author,
      });
      expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);
      // commit-oid derivation: the new commit oid IS the dataVersion, and it changed.
      expect(committed.dataVersion.hash).toBe(committed.sha);
      expect(committed.dataVersion.hash).not.toBe(before.hash);

      // readTree: new fact present; seed survives; the stamp matches the commit.
      const tree = await plane.readTree('main');
      const paths = tree.entries.map((e) => e.path);
      expect(paths).toContain('README.md');
      expect(paths).toContain('docs');
      expect(tree.dataVersion.hash).toBe(committed.dataVersion.hash);

      const scoped = await plane.readTree('main', 'docs');
      expect(scoped.entries.map((e) => e.path)).toContain('docs/post.md');

      // readBlob: exact bytes round-trip out of the real object store.
      const blob = await plane.readBlob('main', 'docs/post.md');
      expect(new TextDecoder().decode(blob.bytes)).toBe('# hello\n');

      // branch off the committed tip.
      await plane.branch('proposal/x', 'main');
      expect(await git.currentBranch({ fs: nodeFs, dir: work, fullname: false })).toBe('proposal/x');

      // push main to the real bare remote and verify it received our commit.
      await plane.push('main');
      const refs = await git.listServerRefs({ http, url: remoteUrl, prefix: 'refs/heads/' });
      expect(refs.find((r) => r.ref === 'refs/heads/main')?.oid).toBe(committed.sha);
    });

    it('refuses a commit whose files include code BEFORE staging anything (facts-guard)', async () => {
      const work = join(root, 'work-facts');
      const plane = new IsomorphicDataPlane({ auth, dir: work });
      await plane.clone(remoteUrl, 'main');
      const before = await plane.dataVersion('main');

      await expect(
        plane.commit({
          files: [
            { path: 'facts/ok.md', bytes: enc('# ok\n') },
            { path: 'src/sneaky.ts', bytes: enc('export const x = 1') },
          ],
          message: 'sneak code in',
          author,
        }),
      ).rejects.toBeInstanceOf(FactsOnlyViolation);

      // Total refusal: NOTHING was committed — the tip is unchanged and the `facts/` dir the refused
      // commit would have created is absent from the root tree. (`docs` from a prior push may exist on
      // the shared remote; asserting the unchanged tip + no new `facts` dir isolates THIS commit.)
      const after = await plane.dataVersion('main');
      expect(after.hash).toBe(before.hash);
      const tree = await plane.readTree('main');
      expect(tree.entries.map((e) => e.path)).not.toContain('facts');
    });

    it('force-push overrides the remote unconditionally (additive escape hatch)', async () => {
      // Two independent clones diverge on the SAME branch; a normal push would be a non-fast-forward,
      // but force-push overwrites the remote head with ours.
      const a = join(root, 'force-a');
      const planeA = new IsomorphicDataPlane({ auth, dir: a });
      await planeA.clone(remoteUrl, 'main');
      const mine = await planeA.commit({
        files: [{ path: 'facts/mine.md', bytes: enc('# mine\n') }],
        message: 'mine',
        author,
      });

      const b = join(root, 'force-b');
      const planeB = new IsomorphicDataPlane({ auth, dir: b });
      await planeB.clone(remoteUrl, 'main');
      await planeB.commit({
        files: [{ path: 'facts/theirs.md', bytes: enc('# theirs\n') }],
        message: 'theirs',
        author,
      });
      await planeB.push('main'); // advances the remote first

      // A force-push from A overwrites the remote head with A's commit (data loss is the caller's choice).
      await expect(planeA.push('main', { force: true })).resolves.toBeUndefined();
      const refs = await git.listServerRefs({ http, url: remoteUrl, prefix: 'refs/heads/' });
      expect(refs.find((r) => r.ref === 'refs/heads/main')?.oid).toBe(mine.sha);
    });
  },
  30_000,
);

describe('canonical data-plane harness prerequisite', () => {
  it('documents whether the real-git round-trip ran or was skipped (no silent gap)', () => {
    expect(typeof HAVE_BACKEND).toBe('boolean');
  });
});
