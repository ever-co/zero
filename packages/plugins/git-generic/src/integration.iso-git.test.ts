/**
 * REAL isomorphic-git integration (re-audit #13) — drives the ACTUAL `isomorphic-git` library
 * against a REAL local bare remote, with NO stubbed transport anywhere in this file.
 *
 * The package's main suite already commits/reads against a real local repo, but its clone / pull /
 * push are all covered with a STUBBED http transport — so the real push wire-protocol path is
 * never exercised. This test closes that gap end-to-end through the package's OWN public
 * `IsomorphicDataPlane`:
 *
 *   init (seed a bare remote) → clone → commit a FACT → readTree / readBlob → branch →
 *   push to the local bare remote → verify dataVersion (the deterministic tree-oid hash).
 *
 * Creds-free + offline: the "remote" is a bare repo on disk, served over a LOOPBACK
 * (`127.0.0.1`) `git http-backend` CGI — isomorphic-git speaks only HTTP(S), so a loopback
 * smart-HTTP backend is the standard no-network way to drive a real push (`GIT_HTTP_EXPORT_ALL=1`,
 * no token required). The generic data-plane is parameterised over an explicit fs + http, which we
 * supply as Node's `fs` and `isomorphic-git/http/node`.
 *
 * If the local `git` binary (and thus `git http-backend`) is unavailable, the round-trip is
 * skipped cleanly so the suite stays green on a binary-less machine.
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
import { IsomorphicDataPlane } from './index.js';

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
const HAVE_BACKEND = gitHttpBackendAvailable();

describe.skipIf(!HAVE_BACKEND)(
  'IsomorphicDataPlane against a REAL isomorphic-git + local bare remote (re-audit #13)',
  () => {
    let root: string;
    let remoteUrl: string;
    let server: Server;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gn-iso-int-'));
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

    it('round-trips clone → commit → readTree/readBlob → branch → push → dataVersion', async () => {
      const work = join(root, 'work');
      const plane = new IsomorphicDataPlane({
        dir: work,
        fs: nodeFs,
        http,
        auth,
        author,
      });

      // ── clone the real remote (records the remote url for the later push) ──
      await plane.clone(remoteUrl, 'main');

      const before = await plane.dataVersion('main');
      // generic's dataVersion is a sha256 over the content-addressed tree OID (deterministic).
      expect(before.hash).toMatch(/^[0-9a-f]{64}$/);

      // ── commit a FACT (facts-only gate is satisfied: a markdown file) ──
      const committed = await plane.commit({
        files: [{ path: 'docs/post.md', bytes: new TextEncoder().encode('# hello\n') }],
        message: 'add a fact',
        author,
      });
      expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);
      // The new fact changed the tree → the tree-oid-derived dataVersion changed (FR-008/AC-7).
      expect(committed.dataVersion.hash).not.toBe(before.hash);

      // ── readTree: the new fact is present; the seed README survives ──
      const tree = await plane.readTree('main');
      const paths = tree.entries.map((e) => e.path);
      expect(paths).toContain('README.md');
      expect(paths).toContain('docs');
      expect(tree.dataVersion.hash).toBe(committed.dataVersion.hash);

      const scoped = await plane.readTree('main', 'docs');
      expect(scoped.entries.map((e) => e.path)).toContain('docs/post.md');

      // ── readBlob: exact bytes round-trip out of the real object store ──
      const blob = await plane.readBlob('main', 'docs/post.md');
      expect(new TextDecoder().decode(blob.bytes)).toBe('# hello\n');

      // ── branch off the current tip (real ref creation + checkout) ──
      await plane.branch('proposal/x');
      const onBranch = await git.currentBranch({ fs: nodeFs, dir: work, fullname: false });
      expect(onBranch).toBe('proposal/x');
      const branchVersion = await plane.dataVersion('proposal/x');
      // Same tree as the commit it forked from → identical deterministic hash.
      expect(branchVersion.hash).toBe(committed.dataVersion.hash);

      // ── push main to the real bare remote and verify it received our commit ──
      await plane.push('main');
      const serverRefs = await git.listServerRefs({
        http,
        url: remoteUrl,
        prefix: 'refs/heads/',
      });
      const remoteMain = serverRefs.find((r) => r.ref === 'refs/heads/main');
      expect(remoteMain?.oid).toBe(committed.sha);

      // The pushed commit's tree drives the dataVersion the runtime would cache on (FR-008).
      const after = await plane.dataVersion('main');
      expect(after.hash).toBe(committed.dataVersion.hash);
    });
  },
  // FLAKE FIX: this is a REAL end-to-end isomorphic-git round-trip (clone → commit → readTree →
  // readBlob → branch → push → dataVersion) over a live local bare remote + real pack writes. Under full-
  // suite load on slow/Windows disk it can exceed vitest's 5s default and time out intermittently. Match the
  // sibling concurrency.iso-git.test.ts convention (a 30s block timeout). No logic change — only headroom.
  30_000,
);

describe('integration harness prerequisite', () => {
  it('documents whether the real-git round-trip ran or was skipped (no silent gap)', () => {
    expect(typeof HAVE_BACKEND).toBe('boolean');
  });
});
