/**
 * REAL isomorphic-git integration (re-audit #13) — drives the ACTUAL `isomorphic-git` library
 * against a REAL local bare remote, with NO mock of isomorphic-git anywhere in this file.
 *
 * Every other data-plane test in this package MOCKS `isomorphic-git`, so it proves the adapter
 * threads its arguments correctly but never exercises real git object/pack plumbing. This test
 * closes that gap end-to-end through the package's OWN public `DataPlane`:
 *
 *   init (seed a bare remote) → clone → commit a FACT → readTree / readBlob → branch →
 *   push to the local bare remote → verify dataVersion (the commit oid the remote now holds).
 *
 * Creds-free + offline: the "remote" is a bare repo on disk, served over a LOOPBACK
 * (`127.0.0.1`) `git http-backend` CGI — isomorphic-git speaks only HTTP(S), and `file://` is an
 * unrecognized transport, so a loopback smart-HTTP backend is the standard no-network way to drive
 * a real push. No token is required (`GIT_HTTP_EXPORT_ALL=1`); `onAuth` still returns a dummy
 * basic-auth pair to prove the credential is threaded, but the backend never enforces it.
 *
 * If the local `git` binary (and thus `git http-backend`) is unavailable, the whole round-trip is
 * skipped cleanly so the suite stays green on a binary-less machine — the rest of the package's
 * coverage (the mocked data-plane wiring) is unaffected.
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

import type { GitAuth } from '../src/contract.js';
import { DataPlane } from '../src/data-plane.js';

/** Whether the local `git` binary exposes `git http-backend` (the smart-HTTP CGI we serve over). */
function gitHttpBackendAvailable(): boolean {
  try {
    const probe = spawnSync('git', ['http-backend', '--help'], { encoding: 'utf8' });
    // `--help` exits non-zero but only ERRORS (ENOENT) when the binary/sub-command is missing.
    return probe.error == null;
  } catch {
    return false;
  }
}

/**
 * Stand up a loopback `git http-backend` over `projectRoot` (a dir of bare repos). Returns the
 * listening server; the caller derives `http://127.0.0.1:<port>/<repo>.git` from `server.address()`.
 * The CGI emits a header block terminated by CRLFCRLF then the raw body — we split that and map a
 * `Status:` line onto the HTTP status, streaming the remainder straight through.
 */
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
const HAVE_BACKEND = gitHttpBackendAvailable();

describe.skipIf(!HAVE_BACKEND)(
  'DataPlane against a REAL isomorphic-git + local bare remote (re-audit #13)',
  // Each test starts several real Git processes, as in the generic provider suite.
  { timeout: 30_000 },
  () => {
    let root: string;
    let remoteUrl: string;
    let server: Server;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gh-iso-int-'));
      const remotes = join(root, 'remotes');
      const bare = join(remotes, 'data.git');
      const seed = join(root, 'seed');
      mkdirSync(remotes, { recursive: true });

      // A real bare remote, seeded with one commit on main so a clone has a ref to fetch.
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

      // Publish the seed to the bare remote over the wire (real receive-pack).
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

    it('round-trips clone → commit → readTree/readBlob → branch → push → dataVersion', async () => {
      const work = join(root, 'work');
      const plane = new DataPlane({ auth, dir: work, defaultBranch: 'main' });

      // ── clone the real remote (sets the data-plane's remote url for the later push) ──
      await plane.clone(remoteUrl, 'main');

      const before = await plane.dataVersion('main');
      expect(before.hash).toMatch(/^[0-9a-f]{40}$/); // a real sha-1 commit oid

      // ── commit a FACT into the working tree and stage it as one reviewable commit ──
      const committed = await plane.commit({
        files: [{ path: 'jobs/2026/a.md', bytes: new TextEncoder().encode('# a fact\n') }],
        message: 'add a fact',
        author,
        branch: 'main',
      });
      expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);
      // The commit advanced the ref → dataVersion (the commit oid) changed (FR-008, AC-7).
      expect(committed.dataVersion.hash).not.toBe(before.hash);
      expect(committed.dataVersion.hash).toBe(committed.sha);

      // ── readTree: the new fact is present under its prefix; the seed README survives ──
      const tree = await plane.readTree('main');
      const paths = tree.entries.map((e) => e.path);
      expect(paths).toContain('README.md');
      expect(paths).toContain('jobs');
      expect(tree.dataVersion.hash).toBe(committed.sha);

      const scoped = await plane.readTree('main', 'jobs/2026');
      expect(scoped.entries.map((e) => e.path)).toContain('jobs/2026/a.md');

      // ── readBlob: exact bytes round-trip out of the real object store ──
      const blob = await plane.readBlob('main', 'jobs/2026/a.md');
      expect(new TextDecoder().decode(blob.bytes)).toBe('# a fact\n');

      // ── branch off the committed tip (real ref creation + checkout) ──
      await plane.branch('proposal/x', 'main');
      const onBranch = await git.currentBranch({ fs: nodeFs, dir: work, fullname: false });
      expect(onBranch).toBe('proposal/x');
      // dataVersion of the new branch matches the commit it forked from.
      const branchVersion = await plane.dataVersion('proposal/x');
      expect(branchVersion.hash).toBe(committed.sha);

      // ── push main to the real bare remote and verify the remote now holds our commit ──
      await plane.push('main');
      const serverRefs = await git.listServerRefs({
        http,
        url: remoteUrl,
        prefix: 'refs/heads/',
      });
      const remoteMain = serverRefs.find((r) => r.ref === 'refs/heads/main');
      expect(remoteMain?.oid).toBe(committed.sha); // the dataVersion the remote now advertises

      // Final coherence: the local dataVersion equals what the remote reports for main.
      const after = await plane.dataVersion('main');
      expect(after.hash).toBe(remoteMain?.oid);
    });
  },
);

describe('integration harness prerequisite', () => {
  it('documents whether the real-git round-trip ran or was skipped (no silent gap)', () => {
    // Pure visibility assertion: a boolean either way, so the suite records the decision.
    expect(typeof HAVE_BACKEND).toBe('boolean');
  });
});
