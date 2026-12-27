/**
 * @ever-zero/git-generic — coverage closure.
 *
 * Drives previously-uncovered REAL code paths to genuine observable behavior:
 *   - provider.ts: every thin data-plane delegation (pull/branch/commit/push/clone/readTree/readBlob/
 *     dataVersion) against a REAL local bare remote, plus every control-plane method REFUSING with
 *     UnsupportedCapability (the empty-capabilities floor, FR-005/AC-5) and verifyWebhook → false.
 *   - data-plane.ts: the `onAuth` callback BOTH arms (resolvable https() vs a throwing token →
 *     undefined), the `rawPush` re-throw of a NON-PushRejected error, and the `rebaseOnto`
 *     detached-HEAD fail-safe (currentBranch → undefined → PushRejected).
 *   - auth.ts: the `webhookSecret()` empty-value MissingSecret throw.
 *   - index.ts: the unconfigured backend's throwing-http Proxy (a data-plane op that touches http
 *     surfaces an actionable "no boot substrate" error naming http) — via the now-exported
 *     buildFromContext.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PluginContext } from '@ever-zero/plugin';

import type { GitAuth } from './contract.js';
import { IsomorphicDataPlane } from './data-plane.js';
import {
  buildFromContext,
  createGenericProvider,
  GenericProvider,
  MissingSecret,
  ReferenceGitAuth,
  UnsupportedCapability,
} from './index.js';

const author = { name: 'ever', email: 'ever@localhost' };

/** A fully-resolvable credential (https() returns a basic-auth pair; token()/webhookSecret() work). */
const auth: GitAuth = {
  token: () => 'tok',
  webhookSecret: () => 'wh',
  https: () => ({ username: 'tok', password: 'tok' }),
};

const failingHttp = {
  request: vi.fn(async () => {
    throw new Error('network IO is forbidden in this test');
  }),
} as unknown as Parameters<typeof createGenericProvider>[0]['http'];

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

const HAVE_BACKEND = gitHttpBackendAvailable();

// ── GenericProvider: data-plane delegation against a REAL bare remote ──────────

describe.skipIf(!HAVE_BACKEND)(
  'GenericProvider — every data-plane method delegates to a REAL working data-plane',
  () => {
    let root: string;
    let remoteUrl: string;
    let server: Server;
    let provider: GenericProvider;
    let work: string;

    beforeAll(async () => {
      root = mkdtempSync(join(tmpdir(), 'gn-prov-'));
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

      work = join(root, 'work');
      // authRef '{}' + a value-returning secret resolver → a resolvable credential for the (public)
      // local backend; onAuth supplies it but the loopback backend ignores auth (GIT_HTTP_EXPORT_ALL).
      provider = createGenericProvider({ dir: work, fs: nodeFs, http, author }, {}, () => 'tok');
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    });

    it('clone → readTree/readBlob → branch → commit → push → pull → dataVersion all delegate', async () => {
      await provider.clone(remoteUrl, 'main');

      const v0 = await provider.dataVersion('main');
      expect(v0.hash).toMatch(/^[0-9a-f]{64}$/);

      const tree = await provider.readTree('main');
      expect(tree.entries.map((e) => e.path)).toContain('README.md');

      const blob = await provider.readBlob('main', 'README.md');
      expect(new TextDecoder().decode(blob.bytes)).toBe('# seed\n');

      await provider.branch('proposal/x');
      expect(await git.currentBranch({ fs: nodeFs, dir: work, fullname: false })).toBe('proposal/x');

      // branch WITH an explicit `from` (the checkout-from arm): fork a second branch off main.
      await provider.branch('proposal/y', 'main');
      expect(await git.currentBranch({ fs: nodeFs, dir: work, fullname: false })).toBe('proposal/y');

      // back to main to commit + push the new fact
      await git.checkout({ fs: nodeFs, dir: work, ref: 'main' });
      const committed = await provider.commit({
        files: [{ path: 'docs/p.md', bytes: new TextEncoder().encode('# x\n') }],
        message: 'add fact',
        author,
      });
      expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);

      await provider.push('main');
      const refs = await git.listServerRefs({ http, url: remoteUrl, prefix: 'refs/heads/' });
      expect(refs.find((r) => r.ref === 'refs/heads/main')?.oid).toBe(committed.sha);

      // pull is a no-op fast-forward here (already at the remote tip) — it must resolve.
      await expect(provider.pull('main')).resolves.toBeUndefined();
    });
  },
  // FLAKE FIX: a REAL clone → readTree/readBlob → branch → commit → push → pull round-trip over a
  // live local bare remote with real pack writes; intermittently exceeds vitest's 5s default under full-suite
  // disk load. Match the sibling concurrency.iso-git.test.ts 30s block timeout — headroom only, no logic change.
  30_000,
);

// ── GenericProvider: control-plane is the empty floor — every op REFUSES ───────

describe('GenericProvider — the universal floor refuses every control-plane op (FR-005/AC-5)', () => {
  const provider = createGenericProvider(
    { dir: '/unused', fs: nodeFs, http: failingHttp },
    {},
    () => undefined,
  );

  it('openPullRequest / manageWebhook / reportCheck / manageRelease / createRepo all throw Unsupported', () => {
    // The capability gate throws SYNCHRONOUSLY (before the method's Promise body) — total refusal.
    expect(() => provider.openPullRequest({} as never)).toThrow(UnsupportedCapability);
    expect(() => provider.manageWebhook({} as never)).toThrow(UnsupportedCapability);
    expect(() => provider.reportCheck({} as never)).toThrow(UnsupportedCapability);
    expect(() => provider.manageRelease({} as never)).toThrow(UnsupportedCapability);
    expect(() => provider.createRepo({} as never)).toThrow(UnsupportedCapability);
  });

  it('verifyWebhook is always false — the floor issues + trusts no signatures (FR-010)', () => {
    expect(provider.verifyWebhook({ 'x-sig': 'whatever' }, new TextEncoder().encode('body'))).toBe(false);
  });
});

// ── data-plane pull forwards the injected fs/http/dir to git.pull ─────────────

describe('IsomorphicDataPlane.pull — drives git.pull with the injected backend + resolved branch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes the data-plane fs/http/dir and the explicit ref through to git.pull', async () => {
    const spy = vi.spyOn(git, 'pull').mockResolvedValue(undefined as never);
    const plane = new IsomorphicDataPlane({ dir: '/wd', fs: nodeFs, http: failingHttp, auth, author });
    await plane.pull('release');
    expect(spy).toHaveBeenCalledTimes(1);
    const arg = spy.mock.calls[0]![0] as { dir: string; ref?: string; fs: unknown; http: unknown };
    expect(arg.dir).toBe('/wd');
    expect(arg.ref).toBe('release');
    expect(arg.fs).toBe(nodeFs);
    expect(arg.http).toBe(failingHttp);
  });

  it('defaults the ref to the current branch when none is given', async () => {
    vi.spyOn(git, 'currentBranch').mockResolvedValue('main' as never);
    const spy = vi.spyOn(git, 'pull').mockResolvedValue(undefined as never);
    const plane = new IsomorphicDataPlane({ dir: '/wd', fs: nodeFs, http: failingHttp, auth, author });
    await plane.pull();
    expect((spy.mock.calls[0]![0] as { ref?: string }).ref).toBe('main');
  });
});

// ── data-plane onAuth callback (both arms), captured from a stubbed clone ──────

describe('IsomorphicDataPlane.onAuth — resolves https() or yields undefined for an anonymous remote', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns the resolved basic-auth pair, and undefined when token resolution throws', async () => {
    let captured: (() => unknown) | undefined;
    vi.spyOn(git, 'clone').mockImplementation(async (args: unknown) => {
      captured = (args as { onAuth: () => unknown }).onAuth;
      return undefined as never;
    });

    // (a) a resolvable auth → onAuth returns the basic-auth pair (the try-branch).
    const planeOk = new IsomorphicDataPlane({ dir: '/x', fs: nodeFs, http: failingHttp, auth });
    await planeOk.clone('https://example.test/r.git');
    expect(captured?.()).toEqual({ username: 'tok', password: 'tok' });

    // (b) an anonymous auth whose https() THROWS → onAuth swallows it and returns undefined.
    const anonymous: GitAuth = {
      token: () => {
        throw new MissingSecret('<unset>');
      },
      webhookSecret: () => {
        throw new MissingSecret('<unset>');
      },
      https: () => {
        throw new MissingSecret('<unset>');
      },
    };
    const planeAnon = new IsomorphicDataPlane({ dir: '/x', fs: nodeFs, http: failingHttp, auth: anonymous });
    await planeAnon.clone('https://example.test/r.git');
    expect(captured?.()).toBeUndefined();
  });
});

// ── data-plane push error arms (rawPush re-throw + rebaseOnto detached HEAD) ───

describe('IsomorphicDataPlane.push — propagates non-rejection errors and fails safe on detached HEAD', () => {
  afterEach(() => vi.restoreAllMocks());

  it('re-throws a NON-PushRejected error from git.push (not swallowed as a rejection)', async () => {
    vi.spyOn(git, 'push').mockRejectedValue(new Error('boom: transport exploded'));
    vi.spyOn(git, 'currentBranch').mockResolvedValue('main' as never);
    const plane = new IsomorphicDataPlane({
      dir: '/x',
      fs: nodeFs,
      http: failingHttp,
      auth,
      concurrencyPolicy: 'fail-safe',
    });
    await expect(plane.push('main')).rejects.toThrow(/boom: transport exploded/);
  });

  it('auto-rebase on a detached HEAD (currentBranch undefined) fails safe as PushRejected', async () => {
    // The first push attempt is rejected (non-fast-forward); auto-rebase then calls rebaseOnto, whose
    // currentBranch resolves undefined (detached HEAD) → it throws PushRejected('HEAD') without ever
    // force-pushing. push() maps that to a PushRejected rejection.
    vi.spyOn(git, 'push').mockResolvedValue({ ok: false, error: 'non-fast-forward', refs: {} } as never);
    vi.spyOn(git, 'currentBranch').mockResolvedValue(undefined as never);
    const plane = new IsomorphicDataPlane({
      dir: '/x',
      fs: nodeFs,
      http: failingHttp,
      auth,
      concurrencyPolicy: 'auto-rebase',
      maxRebaseRetries: 2,
    });
    // No branch passed → ref = currentBranch() = undefined → detached-HEAD rebase fail-safe.
    await expect(plane.push()).rejects.toThrow(/HEAD/);
  });
});

// ── auth.ts: webhookSecret empty-value throw ──────────────────────────────────

describe('ReferenceGitAuth.webhookSecret — throws MissingSecret when the resolved value is empty', () => {
  it('throws naming the secret when the resolver returns an empty string', () => {
    const a = new ReferenceGitAuth({ webhookSecretEnv: 'EVER_WH' }, () => '');
    expect(() => a.webhookSecret()).toThrow(MissingSecret);
    expect(() => a.webhookSecret()).toThrow(/EVER_WH/);
  });
  it('throws when the resolver returns undefined', () => {
    const a = new ReferenceGitAuth({ webhookSecretEnv: 'EVER_WH' }, () => undefined);
    expect(() => a.webhookSecret()).toThrow(MissingSecret);
  });
});

// ── index.ts: unconfigured backend throwing-http Proxy (line 221) ─────────────

describe('buildFromContext — the unconfigured backend rejects a data-plane op naming http', () => {
  it('a clone (which reaches http) throws the actionable no-boot-substrate error', async () => {
    // No ctx.boot → defaultUnconfiguredBackend() wires a throwing-http Proxy. A clone reaches into
    // http.request → the Proxy get-trap throws the actionable wiring guidance (mentions ctx.boot).
    const provider = buildFromContext({ cache: { write: () => undefined } } as unknown as PluginContext);
    await expect(provider.clone('https://example.test/r.git')).rejects.toThrow(/ctx\.boot|boot substrate/);
  });
});
