/**
 * Behavior tests for @ever-zero/git-gitlab — the swap-proof SECOND GitProvider (M3 proof).
 *
 * These exercise the package's REAL exported behavior against the spec at
 * docs/specs/008-git-providers/ (spec.md Acceptance Scenarios + data-model.md):
 *
 *  - Capability gate (FR-003/FR-005, data-model "Capability"): refuse unadvertised control-plane ops.
 *  - Auth-by-reference (FR-020, Edge Case): lazy resolution; MissingSecret with NO anonymous fallback.
 *  - Webhook verification (FR-010 / NFR-008, Acceptance #6): constant-time match; reject unverifiable.
 *  - Deterministic dataVersion (FR-008 / NFR-007, Acceptance #1 & #7): hash == content-addressed tree OID.
 *  - Facts-only guard (FR-022 / NFR-005): the data repo holds facts, never code.
 *  - Control-plane PR-as-MR (FR-007, Acceptance #4): openPullRequest -> kind 'merge-request'.
 *  - Provider refuses unadvertised caps (FR-005, Acceptance #5): releases / repo:create.
 *  - Data-plane delegation (FR-002): provider routes data ops through the isomorphic seam.
 *  - Plugin registration (FR-018): default export provides GitProviderRef as a singleton.
 *
 * Every external/IO dependency is mocked: `@gitbeaker/rest` (control plane), `isomorphic-git`
 * (data plane), and the secrets provider. No network, no real git remote, no real filesystem.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mock the two external IO dependencies BEFORE importing the package ───────────────────────────

// `vi.mock` factories are hoisted above module-level consts, so the shared mock state they close
// over MUST be created with `vi.hoisted()` (also hoisted) — otherwise we hit a TDZ ReferenceError.
const { gitlabCtor, editStatusCalls, addHookCalls, igit } = vi.hoisted(() => ({
  gitlabCtor: vi.fn(),
  // Records every Gitbeaker `Commits.editStatus(projectId, sha, state)` so we can assert the
  // framework-status -> GitLab-state mapping (the 'checks' surface) through the public path.
  editStatusCalls: [] as Array<{ sha: string; state: string }>,
  // Records every Gitbeaker `ProjectHooks.add(projectId, url, options)` so we can assert the hook
  // is registered with the WEBHOOK SECRET (options.token) — not the API access token (the bug).
  addHookCalls: [] as Array<{ projectId: unknown; url: string; options: Record<string, unknown> }>,
  // A controllable fake for isomorphic-git. Individual tests stub the methods they need.
  igit: {
    clone: vi.fn(async () => undefined),
    pull: vi.fn(async () => undefined),
    resolveRef: vi.fn(async () => 'commitsha'),
    readCommit: vi.fn(async () => ({ commit: { tree: 'treeoid-abc123' } })),
    readTree: vi.fn(async () => ({ tree: [] as unknown[] })),
    readBlob: vi.fn(async () => ({ blob: new Uint8Array() })),
    branch: vi.fn(async () => undefined),
    checkout: vi.fn(async () => undefined),
    add: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    commit: vi.fn(async () => 'newcommitsha'),
    push: vi.fn(async () => ({ ok: true })),
    // Auto-rebase path (research.md D9): fetch the advance + merge it; individual tests stub these.
    fetch: vi.fn(async () => undefined),
    merge: vi.fn(async () => ({ oid: 'mergedsha' })),
    // The typed error namespace the data-plane references in its push catch (PushRejectedError).
    Errors: { PushRejectedError: class PushRejectedError extends Error {} },
  },
}));

vi.mock('@gitbeaker/rest', () => {
  // A plain factory (not a class) so esbuild's transform never sees class-field type annotations.
  function Gitlab(this: Record<string, unknown>, opts: unknown) {
    gitlabCtor(opts);
    this.MergeRequests = {
      create: vi.fn(async () => ({
        iid: 42,
        id: 9001,
        web_url: 'https://gitlab.com/acme/data/-/merge_requests/42',
      })),
    };
    this.ProjectHooks = {
      add: vi.fn(async (projectId: unknown, url: string, options: Record<string, unknown>) => {
        addHookCalls.push({ projectId, url, options });
        return { id: 77 };
      }),
    };
    this.Commits = {
      editStatus: vi.fn(async (_projectId: unknown, sha: string, state: string) => {
        editStatusCalls.push({ sha, state });
        return {};
      }),
    };
  }
  return { Gitlab };
});

// Default node http import used by the data-plane (no behavior needed for our tests).
vi.mock('isomorphic-git/http/node', () => ({ default: {} }));

vi.mock('isomorphic-git', () => ({ default: igit }));

// node:fs is touched by the commit path; stub the promise surface the code uses.
vi.mock('node:fs', () => {
  const promises = {
    rm: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async () => undefined),
  };
  return { default: { promises }, promises };
});

// Now import the package under test (the real implementation, with the mocks installed above).
import plugin, {
  GitLabProvider,
  createGitLabProvider,
  GitLabControlPlane,
  IsomorphicDataPlane,
  assertFactsOnly,
  isCodePath,
  verifyGitLabWebhook,
  createGitLabAuth,
  capabilitySet,
  hasCapability,
  requireCapability,
  dataVersionFromTreeOid,
  toGitLabState,
  DEFAULT_GITLAB_HOST,
  GITLAB_TOKEN_HEADER,
  UnsupportedCapability,
  MissingSecret,
  VERSION,
} from '../src/index.js';
import type { GitAuth, GitLabCommitState } from '../src/index.js';

// ── Test helpers ────────────────────────────────────────────────────────────────────────────────

/** A fully-resolvable fake GitAuth so provider construction needs no real secrets. */
function fakeAuth(over: Partial<GitAuth> = {}): GitAuth {
  return {
    token: () => 'tok-123',
    webhookSecret: () => 's3cr3t',
    https: () => ({ username: 'oauth2', password: 'tok-123' }),
    ...over,
  };
}

function makeProvider(over: Record<string, unknown> = {}) {
  return new GitLabProvider({
    auth: fakeAuth(),
    url: 'https://gitlab.com/acme/data.git',
    dir: '/tmp/ever/acme-data',
    projectId: 'acme/data',
    ...over,
  });
}

beforeEach(() => {
  gitlabCtor.mockClear();
  editStatusCalls.length = 0;
  addHookCalls.length = 0;
  // `igit.Errors` is a namespace object, not a mock fn — only clear the function members.
  for (const fn of Object.values(igit)) {
    if (typeof (fn as { mockClear?: unknown }).mockClear === 'function') {
      (fn as ReturnType<typeof vi.fn>).mockClear();
    }
  }
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('capability gate (FR-003/FR-005, data-model "Capability")', () => {
  it('builds an immutable set and reports membership', () => {
    const caps = capabilitySet('pr', 'webhooks');
    expect(hasCapability(caps, 'pr')).toBe(true);
    expect(hasCapability(caps, 'webhooks')).toBe(true);
    expect(hasCapability(caps, 'releases')).toBe(false);
  });

  it('requireCapability returns void when the cap is present', () => {
    const caps = capabilitySet('checks');
    expect(requireCapability(caps, 'checks', 'gitlab')).toBeUndefined();
  });

  it('requireCapability throws UnsupportedCapability (host + cap on the error) when absent', () => {
    const caps = capabilitySet('pr');
    try {
      requireCapability(caps, 'releases', 'gitlab');
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(UnsupportedCapability);
      const err = e as UnsupportedCapability;
      expect(err.capability).toBe('releases');
      expect(err.host).toBe('gitlab');
      expect(err.message).toContain("'releases' is unsupported");
    }
  });
});

describe('auth-by-reference (FR-020, Edge Case: missing secret never falls back)', () => {
  it('resolves token/https lazily from the named secret', () => {
    const get = vi.fn((name: string) => (name === 'GITLAB_TOKEN' ? 'glpat-xyz' : undefined));
    const auth = createGitLabAuth({ tokenEnv: 'GITLAB_TOKEN' }, { get });

    // Lazy: nothing read at construction (importing a plugin has no side effects, FR-012).
    expect(get).not.toHaveBeenCalled();

    expect(auth.token()).toBe('glpat-xyz');
    expect(auth.https()).toEqual({ username: 'oauth2', password: 'glpat-xyz' });
    expect(get).toHaveBeenCalledWith('GITLAB_TOKEN');
  });

  it('honors a custom https username for the data-plane basic auth', () => {
    const auth = createGitLabAuth(
      { tokenEnv: 'GITLAB_TOKEN', username: 'project_bot' },
      { get: () => 'glpat-xyz' },
    );
    expect(auth.https().username).toBe('project_bot');
  });

  it('throws MissingSecret (no anonymous fallback) when the token is unresolved', () => {
    const auth = createGitLabAuth({ tokenEnv: 'GITLAB_TOKEN' }, { get: () => undefined });
    expect(() => auth.token()).toThrowError(MissingSecret);
    expect(() => auth.token()).toThrow(/Missing secret 'GITLAB_TOKEN'/);
  });

  it('treats an empty-string secret as unresolved (no inline/anonymous fallback)', () => {
    const auth = createGitLabAuth({ tokenEnv: 'GITLAB_TOKEN' }, { get: () => '' });
    expect(() => auth.token()).toThrowError(MissingSecret);
  });

  it('webhookSecret throws MissingSecret when no webhookSecretEnv is configured', () => {
    const auth = createGitLabAuth({ tokenEnv: 'GITLAB_TOKEN' }, { get: () => 'x' });
    expect(() => auth.webhookSecret()).toThrowError(MissingSecret);
  });

  it('webhookSecret resolves when webhookSecretEnv is configured', () => {
    const get = vi.fn((name: string) =>
      name === 'GITLAB_WEBHOOK_SECRET' ? 'hook-secret' : 'tok',
    );
    const auth = createGitLabAuth(
      { tokenEnv: 'GITLAB_TOKEN', webhookSecretEnv: 'GITLAB_WEBHOOK_SECRET' },
      { get },
    );
    expect(auth.webhookSecret()).toBe('hook-secret');
  });
});

describe('webhook verification (FR-010 / NFR-008, Acceptance #6)', () => {
  const body = new TextEncoder().encode('{"event":"push"}');

  it('accepts a request whose X-Gitlab-Token matches the secret', () => {
    expect(verifyGitLabWebhook({ 'X-Gitlab-Token': 's3cr3t' }, body, 's3cr3t')).toBe(true);
  });

  it('reads the token header case-insensitively', () => {
    expect(verifyGitLabWebhook({ 'x-gitlab-token': 's3cr3t' }, body, 's3cr3t')).toBe(true);
  });

  it('rejects a mismatched token', () => {
    expect(verifyGitLabWebhook({ 'X-Gitlab-Token': 'wrong' }, body, 's3cr3t')).toBe(false);
  });

  it('rejects when the token header is absent (never act on the unverifiable)', () => {
    expect(verifyGitLabWebhook({}, body, 's3cr3t')).toBe(false);
  });

  it('rejects when the configured secret is empty', () => {
    expect(verifyGitLabWebhook({ 'X-Gitlab-Token': '' }, body, '')).toBe(false);
  });

  it('provider.verifyWebhook delegates to the verifier and uses the resolved secret', () => {
    const provider = makeProvider();
    expect(provider.verifyWebhook({ 'X-Gitlab-Token': 's3cr3t' }, body)).toBe(true);
    expect(provider.verifyWebhook({ 'X-Gitlab-Token': 'nope' }, body)).toBe(false);
  });

  it('provider.verifyWebhook returns false (rejects) when the secret cannot be resolved', () => {
    const provider = makeProvider({
      auth: fakeAuth({
        webhookSecret: () => {
          throw new MissingSecret('GITLAB_WEBHOOK_SECRET');
        },
      }),
    });
    // No resolvable secret -> cannot verify -> reject, not throw (NFR-008).
    expect(provider.verifyWebhook({ 'X-Gitlab-Token': 's3cr3t' }, body)).toBe(false);
  });
});

describe('deterministic dataVersion (FR-008 / NFR-007, Acceptance #1 & #7)', () => {
  it('derives the hash directly from the content-addressed tree OID', () => {
    const dv = dataVersionFromTreeOid('refs/heads/main', 'treeoid-abc123');
    expect(dv).toEqual({ ref: 'refs/heads/main', hash: 'treeoid-abc123' });
  });

  it('is stable for a fixed tree OID and changes when facts change (cache invalidation)', () => {
    const before = dataVersionFromTreeOid('refs/heads/main', 'tree-v1');
    const sameAgain = dataVersionFromTreeOid('refs/heads/main', 'tree-v1');
    const afterPush = dataVersionFromTreeOid('refs/heads/main', 'tree-v2');
    expect(before.hash).toBe(sameAgain.hash); // determinism
    expect(afterPush.hash).not.toBe(before.hash); // a fact-changing push invalidates the key
  });
});

describe('facts-only guard (FR-022 / NFR-005 — the data repo holds facts, never code)', () => {
  it('allows fact files (markdown / yaml / json)', () => {
    expect(() =>
      assertFactsOnly([
        { path: 'content/about.md', bytes: new Uint8Array() },
        { path: 'ever.yml', bytes: new Uint8Array() },
        { path: 'data/records.json', bytes: new Uint8Array() },
      ]),
    ).not.toThrow();
  });

  it.each([
    'src/index.ts',
    'app/page.tsx',
    'script.js',
    'mod.mjs',
    'lib.py',
    'main.rs',
    'svc.go',
  ])('refuses to commit a code path: %s', (path) => {
    expect(() => assertFactsOnly([{ path, bytes: new Uint8Array() }])).toThrow(
      /FACTS only/,
    );
  });

  it('refuses to delete-commit when ANY entry in the batch is code (defense in depth)', () => {
    expect(() =>
      assertFactsOnly([
        { path: 'content/ok.md', bytes: new Uint8Array() },
        { path: 'sneaky.ts', bytes: new Uint8Array() },
      ]),
    ).toThrow(/Refusing to commit 'sneaky.ts'/);
  });

  it('isCodePath matches the extension case-insensitively and treats dotfiles as facts', () => {
    expect(isCodePath('src/Index.TS')).toBe(true);
    expect(isCodePath('deep/Mod.MJS')).toBe(true);
    expect(isCodePath('.gitignore')).toBe(false); // dotfile → config/fact
    expect(isCodePath('README')).toBe(false); // no extension → fact
    expect(isCodePath('content/post.md')).toBe(false);
  });

  it('refuses the broadened code set (shell / wasm / sourcemaps), aligned with the floor', () => {
    for (const p of ['run.sh', 'build.ps1', 'bundle.wasm', 'app.js.map', 'svc.cs', 'ui.swift']) {
      expect(isCodePath(p)).toBe(true);
      expect(() => assertFactsOnly([{ path: p, bytes: new Uint8Array() }])).toThrow(/FACTS only/);
    }
  });
});

describe('toGitLabState mapping seam (the "checks" surface, FR-007)', () => {
  it('maps every framework status/conclusion onto a GitLab commit-status state', () => {
    const cases: Array<[Parameters<typeof toGitLabState>[0], GitLabCommitState]> = [
      [{ ref: 'r', name: 'n', status: 'queued' }, 'pending'],
      [{ ref: 'r', name: 'n', status: 'in_progress' }, 'running'],
      [{ ref: 'r', name: 'n', status: 'completed', conclusion: 'success' }, 'success'],
      [{ ref: 'r', name: 'n', status: 'completed', conclusion: 'failure' }, 'failed'],
      [{ ref: 'r', name: 'n', status: 'completed', conclusion: 'neutral' }, 'canceled'],
      [{ ref: 'r', name: 'n', status: 'completed' }, 'canceled'], // no conclusion → canceled
    ];
    for (const [input, expected] of cases) expect(toGitLabState(input)).toBe(expected);
  });
});

describe('control-plane input validation + new options', () => {
  it('openPullRequest rejects blank from/to/title before calling the API', async () => {
    const provider = makeProvider();
    await expect(provider.openPullRequest({ from: '', to: 'main', title: 'T' })).rejects.toThrow(
      TypeError,
    );
    expect(gitlabCtor).not.toHaveBeenCalled(); // failed validation never builds the client
  });

  it('manageWebhook rejects an empty events array', async () => {
    const provider = makeProvider();
    await expect(
      provider.manageWebhook({ url: 'https://h/cb', events: [], secretEnv: 'WH' }),
    ).rejects.toThrow(/non-empty array/);
  });

  it('manageWebhook maps the broadened event surface (tag_push / issues / pipeline / release)', async () => {
    const cp = new GitLabControlPlane({
      host: DEFAULT_GITLAB_HOST,
      projectId: 'acme/data',
      token: () => 'tok-123',
      secret: () => 'hook-secret',
    });
    // Reach the Gitbeaker hook options through the public path; assert both that the call resolves
    // (returns the hook id) and that the broadened event flags were actually written.
    const ref = await cp.manageWebhook({
      url: 'https://site/hook',
      events: ['tag_push', 'issues', 'pipeline', 'release'],
      secretEnv: 'WH',
    });
    expect(ref).toEqual({ id: '77' });
    expect(addHookCalls.at(-1)!.options).toMatchObject({
      tagPushEvents: true,
      issuesEvents: true,
      pipelineEvents: true,
      releasesEvents: true,
      pushEvents: false,
      mergeRequestsEvents: false,
    });
  });

  it('exposes DEFAULT_GITLAB_HOST and GITLAB_TOKEN_HEADER as public constants', () => {
    expect(DEFAULT_GITLAB_HOST).toBe('https://gitlab.com');
    expect(GITLAB_TOKEN_HEADER).toBe('x-gitlab-token');
  });

  it('verifyGitLabWebhook rejects when the secret is empty (cannot verify ⇒ reject)', () => {
    expect(verifyGitLabWebhook({ 'X-Gitlab-Token': 'whatever' }, new Uint8Array(), '')).toBe(false);
  });
});

describe('push force option (additive escape hatch, default non-force)', () => {
  it('forwards force:true to isomorphic-git when requested', async () => {
    igit.push.mockResolvedValueOnce({ ok: true });
    const provider = makeProvider();
    await provider.push('main', { force: true });
    expect(igit.push.mock.calls[0]![0]).toMatchObject({ force: true });
  });

  it('omits force by default (current behavior)', async () => {
    igit.push.mockResolvedValueOnce({ ok: true });
    const provider = makeProvider();
    await provider.push('main');
    expect(igit.push.mock.calls[0]![0]).not.toHaveProperty('force');
  });

  it("'fail-safe' surfaces an ok:false report as a rejection too (not just a non-null error)", async () => {
    // Pinned to 'fail-safe' so the single rejected report refuses immediately (no rebase retry).
    igit.push.mockResolvedValueOnce({ ok: false });
    const provider = makeProvider({ concurrencyPolicy: 'fail-safe' });
    await expect(provider.push('main')).rejects.toThrow(/rejected/);
  });
});

describe('control-plane: PR-as-MR (FR-007, Acceptance #4) backed by a mocked Gitbeaker', () => {
  it('openPullRequest creates a GitLab MERGE REQUEST and reports kind "merge-request"', async () => {
    const provider = makeProvider();
    const ref = await provider.openPullRequest({
      from: 'ever/proposal',
      to: 'main',
      title: 'Self-improvement proposal',
      body: 'rationale',
    });

    // FR-007: the SAME "open pull request" op; only the native kind differs and callers MUST NOT branch.
    expect(ref.kind).toBe('merge-request');
    expect(ref.id).toBe('42'); // prefers the MR iid
    expect(ref.url).toContain('/merge_requests/42');

    // The Gitbeaker client was constructed with host + the lazily-resolved token (FR-020).
    expect(gitlabCtor).toHaveBeenCalledWith({ host: 'https://gitlab.com', token: 'tok-123' });
  });

  it('control-plane is lazy: no Gitbeaker client is built until a control-plane op runs', () => {
    makeProvider();
    expect(gitlabCtor).not.toHaveBeenCalled();
  });

  it('manageWebhook registers a project hook and returns its id', async () => {
    const provider = makeProvider();
    const ref = await provider.manageWebhook({
      url: 'https://site.example/hooks/gitlab',
      events: ['push', 'merge_request'],
      secretEnv: 'GITLAB_WEBHOOK_SECRET',
    });
    expect(ref).toEqual({ id: '77' });

    // It hit ProjectHooks.add against the configured project + callback URL with the mapped events.
    const call = addHookCalls.at(-1)!;
    expect(call.projectId).toBe('acme/data');
    expect(call.url).toBe('https://site.example/hooks/gitlab');
    expect(call.options).toMatchObject({ pushEvents: true, mergeRequestsEvents: true });
  });

  // ── BUG REGRESSION (audit Tier-2 #9): the hook MUST be registered with the WEBHOOK SECRET, not
  // the API access token. Registering with the access token (the old bug) makes verifyGitLabWebhook
  // unable to EVER match in production, because GitLab echoes the registered value in x-gitlab-token
  // while the verifier compares against GitAuth.webhookSecret().
  it('manageWebhook registers the hook with the WEBHOOK SECRET, not the API access token', async () => {
    // Distinct values so a swap is unmistakable: access token vs. webhook signing secret.
    const provider = makeProvider({
      auth: fakeAuth({ token: () => 'glpat-ACCESS', webhookSecret: () => 'wh-SIGNING-secret' }),
    });

    await provider.manageWebhook({
      url: 'https://site.example/hooks/gitlab',
      events: ['push'],
      secretEnv: 'GITLAB_WEBHOOK_SECRET',
    });

    const options = addHookCalls.at(-1)!.options;
    // The Gitbeaker hook `token` IS the x-gitlab-token GitLab will echo back on every delivery.
    expect(options.token).toBe('wh-SIGNING-secret');
    expect(options.token).not.toBe('glpat-ACCESS'); // never the access token (the bug)

    // End-to-end proof: a delivery whose x-gitlab-token == the registered hook token verifies true.
    expect(provider.verifyWebhook({ 'X-Gitlab-Token': String(options.token) }, new Uint8Array())).toBe(
      true,
    );
    // ...and one carrying the access token (what the old bug registered) is rejected.
    expect(provider.verifyWebhook({ 'X-Gitlab-Token': 'glpat-ACCESS' }, new Uint8Array())).toBe(
      false,
    );
  });

  it('manageWebhook refuses with MissingSecret when the webhook secret cannot be resolved', async () => {
    const provider = makeProvider({
      auth: fakeAuth({
        webhookSecret: () => {
          throw new MissingSecret('GITLAB_WEBHOOK_SECRET');
        },
      }),
    });
    await expect(
      provider.manageWebhook({
        url: 'https://site.example/hooks/gitlab',
        events: ['push'],
        secretEnv: 'GITLAB_WEBHOOK_SECRET',
      }),
    ).rejects.toBeInstanceOf(MissingSecret);
    // It refused BEFORE registering any hook (never register a hook with no signing secret).
    expect(addHookCalls).toHaveLength(0);
  });

  it('reportCheck maps framework status -> GitLab commit-status state', async () => {
    const cp = new GitLabControlPlane({
      host: 'https://gitlab.com',
      projectId: 'acme/data',
      token: () => 'tok-123',
    });

    // Drive every status/conclusion through the PUBLIC reportCheck path and assert the GitLab
    // commit-status state the control-plane wrote (toGitLabState mapping, the 'checks' surface).
    const cases: Array<[Parameters<typeof cp.reportCheck>[0], string]> = [
      [{ ref: 'r1', name: 'n', status: 'queued' }, 'pending'],
      [{ ref: 'r2', name: 'n', status: 'in_progress' }, 'running'],
      [{ ref: 'r3', name: 'n', status: 'completed', conclusion: 'success' }, 'success'],
      [{ ref: 'r4', name: 'n', status: 'completed', conclusion: 'failure' }, 'failed'],
      [{ ref: 'r5', name: 'n', status: 'completed', conclusion: 'neutral' }, 'canceled'],
    ];
    for (const [input] of cases) await cp.reportCheck(input);

    expect(editStatusCalls).toEqual([
      { sha: 'r1', state: 'pending' },
      { sha: 'r2', state: 'running' },
      { sha: 'r3', state: 'success' },
      { sha: 'r4', state: 'failed' },
      { sha: 'r5', state: 'canceled' },
    ]);
  });
});

describe('provider refuses unadvertised capabilities (FR-005, Acceptance #5)', () => {
  it('advertises exactly the GitLab MVP set { pr, webhooks, checks }', () => {
    const provider = makeProvider();
    expect(hasCapability(provider.capabilities, 'pr')).toBe(true);
    expect(hasCapability(provider.capabilities, 'webhooks')).toBe(true);
    expect(hasCapability(provider.capabilities, 'checks')).toBe(true);
    expect(hasCapability(provider.capabilities, 'releases')).toBe(false);
    expect(hasCapability(provider.capabilities, 'repo:create')).toBe(false);
    expect(provider.id).toBe('gitlab');
  });

  it('manageRelease refuses with UnsupportedCapability (releases not advertised)', async () => {
    const provider = makeProvider();
    await expect(provider.manageRelease({ tag: 'v1.0.0' })).rejects.toBeInstanceOf(
      UnsupportedCapability,
    );
    await expect(provider.manageRelease({ tag: 'v1.0.0' })).rejects.toThrow(/'releases'/);
  });

  it('createRepo refuses with UnsupportedCapability (repo:create not advertised)', async () => {
    const provider = makeProvider();
    await expect(provider.createRepo({ name: 'new-repo' })).rejects.toBeInstanceOf(
      UnsupportedCapability,
    );
  });
});

describe('data-plane delegation (FR-002) through the isomorphic-git seam', () => {
  it('dataVersion resolves ref -> commit -> tree oid and returns the deterministic hash', async () => {
    igit.resolveRef.mockResolvedValueOnce('commit-1');
    igit.readCommit.mockResolvedValueOnce({ commit: { tree: 'tree-oid-42' } });

    const provider = makeProvider();
    const dv = await provider.dataVersion('refs/heads/main');

    expect(dv).toEqual({ ref: 'refs/heads/main', hash: 'tree-oid-42' });
    expect(igit.resolveRef).toHaveBeenCalled();
    expect(igit.readCommit).toHaveBeenCalled();
  });

  it('commit runs the facts-only guard BEFORE touching the tree (rejects code, no git ops)', async () => {
    const provider = makeProvider();
    await expect(
      provider.commit({
        files: [{ path: 'evil.ts', bytes: new Uint8Array() }],
        message: 'sneak code in',
        author: { name: 'a', email: 'a@b.c' },
      }),
    ).rejects.toThrow(/FACTS only/);

    // The guard short-circuits before any write/stage/commit happens.
    expect(igit.add).not.toHaveBeenCalled();
    expect(igit.commit).not.toHaveBeenCalled();
  });

  it('commit of fact files stages + commits and returns sha + a fresh dataVersion', async () => {
    igit.commit.mockResolvedValueOnce('sha-committed');
    igit.readCommit.mockResolvedValue({ commit: { tree: 'tree-after-commit' } });

    const provider = makeProvider();
    const result = await provider.commit({
      files: [{ path: 'content/note.md', bytes: new TextEncoder().encode('hi') }],
      message: 'add a fact',
      author: { name: 'ever', email: 'ever@local' },
    });

    expect(result.sha).toBe('sha-committed');
    expect(result.dataVersion.hash).toBe('tree-after-commit');
    expect(igit.add).toHaveBeenCalled();
    expect(igit.commit).toHaveBeenCalled();
  });

  it("push 'fail-safe' surfaces a remote rejection as an actionable conflict error (research.md D9)", async () => {
    // Pinned to the legacy 'fail-safe' policy: a rejected report refuses immediately (no rebase).
    igit.push.mockResolvedValueOnce({ error: 'non-fast-forward' });
    const provider = makeProvider({ concurrencyPolicy: 'fail-safe' });
    await expect(provider.push('main')).rejects.toThrow(/rejected: non-fast-forward/);
    // fail-safe never rebases: fetch/merge are untouched.
    expect(igit.fetch).not.toHaveBeenCalled();
    expect(igit.merge).not.toHaveBeenCalled();
  });

  it("push 'auto-rebase' (default) replays onto the advance + retries: reject-then-ok lands", async () => {
    // First push rejects (non-fast-forward); after the rebase, the retry push succeeds.
    igit.push
      .mockResolvedValueOnce({ error: 'non-fast-forward' })
      .mockResolvedValueOnce({ ok: true });
    igit.resolveRef.mockResolvedValue('remote-head-oid');
    const provider = makeProvider(); // default: auto-rebase
    await expect(provider.push('main')).resolves.toBeUndefined();
    expect(igit.push).toHaveBeenCalledTimes(2); // rejected once, retried once → landed
    expect(igit.fetch).toHaveBeenCalledTimes(1); // one rebase between the two pushes
    expect(igit.merge).toHaveBeenCalledTimes(1);
    const mergeArg = igit.merge.mock.calls[0]?.[0] as {
      ours?: string;
      theirs?: string;
      abortOnConflict?: boolean;
    };
    expect(mergeArg.theirs).toBe('remote-head-oid');
    expect(mergeArg.ours).toBe('main');
    expect(mergeArg.abortOnConflict).toBe(true);
  });

  it("push 'auto-rebase' falls back to the conflict error (never force) on a REAL content conflict", async () => {
    igit.push.mockResolvedValue({ error: 'non-fast-forward' });
    igit.resolveRef.mockResolvedValue('remote-head-oid');
    // isomorphic-git throws a coded merge-conflict error on an unresolvable 3-way merge.
    igit.merge.mockRejectedValueOnce(
      Object.assign(new Error('CONFLICT'), { code: 'MergeNotSupportedError' }),
    );
    const provider = makeProvider();
    await expect(provider.push('main')).rejects.toThrow(/rejected/i);
    // a real conflict stops immediately; no force push is ever issued.
    expect(igit.push.mock.calls.every((c) => (c[0] as { force?: boolean }).force !== true)).toBe(true);
    expect(igit.merge).toHaveBeenCalledTimes(1);
  });

  it("push 'auto-rebase' bounds retries: a remote rejecting every attempt surfaces the conflict error", async () => {
    igit.push.mockResolvedValue({ error: 'non-fast-forward' });
    igit.resolveRef.mockResolvedValue('remote-head-oid');
    const provider = makeProvider({ maxRebaseRetries: 3 });
    await expect(provider.push('main')).rejects.toThrow(/rejected/i);
    expect(igit.push).toHaveBeenCalledTimes(3); // exactly the bound; never loops forever
    expect(igit.merge).toHaveBeenCalledTimes(2); // one rebase between each push pair
  });

  it('clone delegates to isomorphic-git with the configured remote', async () => {
    const provider = makeProvider();
    await provider.clone('https://gitlab.com/acme/data.git', 'main');
    expect(igit.clone).toHaveBeenCalledTimes(1);
  });

  it('IsomorphicDataPlane is reachable as a named export and constructs', () => {
    const dp = new IsomorphicDataPlane({
      dir: '/tmp/x',
      url: 'https://gitlab.com/x.git',
      auth: fakeAuth(),
    });
    expect(dp).toBeInstanceOf(IsomorphicDataPlane);
  });
});

describe('factory + plugin registration (FR-018/FR-019)', () => {
  it('createGitLabProvider builds a provider from ctx.auth + repo coordinates', () => {
    const provider = createGitLabProvider(
      { auth: fakeAuth() },
      { url: 'https://gitlab.com/x.git', dir: '/tmp/x', projectId: 'x/y' },
    );
    expect(provider).toBeInstanceOf(GitLabProvider);
    expect(provider.id).toBe('gitlab');
  });

  it('default export is the plugin providing GitProviderRef as a boot-time singleton', () => {
    expect(plugin.name).toBe('@ever-zero/git-gitlab');
    expect(plugin.provides).toHaveLength(1);
    const provided = plugin.provides![0]!;
    expect(provided.ref.id).toBe('ever.git'); // exactly one GitProvider wins per env (FR-018)
    expect(provided.lifetime).toBe('singleton');
  });

  it('the registered kernel provider resolves a ref to a sha via the data-plane seam', async () => {
    igit.resolveRef.mockResolvedValue('commit-x');
    igit.readCommit.mockResolvedValue({ commit: { tree: 'sha-for-ref' } });

    const provided = plugin.provides![0]!;
    // The impl is a factory (ctx) => kernelProvider; ctx is unused today (reserved handle).
    const kernelProvider = (provided.impl as (ctx: unknown) => { resolveRef?: Function })({});
    const sha = await kernelProvider.resolveRef!('acme/data', 'main');
    // resolveRef returns the dataVersion hash (the content-addressed tree oid) for the ref.
    expect(sha).toBe('sha-for-ref');
  });

  it('exposes a package version marker', () => {
    expect(VERSION).toBe('0.0.0');
  });
});
