/**
 * Dependency-free DEFAULT bindings for the two repo-state ports (019-ui-plugin, FR-024 / T041).
 *
 * `repo-state.ts` defines the injectable {@link GitStatusPort} / {@link RepoAccessPort} so that module
 * stays vendor-free (no isomorphic-git / Octokit import). This file ships the SHIPPABLE DEFAULTS the
 * plan names, WITHOUT pinning either dependency:
 *
 *   • {@link gitStatusPortFromCli} — the git working-tree status via `git status --porcelain=v1 -z`
 *     over `node:child_process` (already the package's spawn substrate, per console/pty.ts). No native
 *     dep, no isomorphic-git. It reports one changed entry per path and flags merge-conflict states
 *     (`UU`/`AA`/`DD`/`AU`/`UA`/`DU`/`UD`) as `conflicted`, exactly what {@link registryRepoState} needs
 *     to tell a dirty/conflicted registry from a clean one (Edge Cases; data-model `RegistryRepoState`).
 *
 *   • {@link octokitRepoAccessPort} — a fetch-based GitHub REST `GET /repos/{owner}/{repo}` mapping
 *     `200 → ok`, `401/403 → unauthorized`, `404 → missing` (the exact contract repo-state.ts:29
 *     documents), so opening a project surfaces the `ok | unauthorized | missing` access badge (FR-021)
 *     out of the box. Uses the platform-global `fetch` (Node ≥24) — no Octokit import. Auth is a
 *     Bearer token resolved by NAME from the environment (Constitution P9 — secrets by name, never in
 *     YAML): `GITHUB_TOKEN` / `GH_TOKEN` by default; an anonymous probe still works for public repos.
 *
 * Both are the same small port shapes the call site already injects — wiring them as the serve()
 * fallback is purely ADDITIVE: a host that injects its own port (isomorphic-git / a real Octokit) still
 * wins, and a deployment that wires nothing now gets a working badge instead of the inert default.
 *
 * Grounding: FR-021 (access badge), FR-024 (production provider-port bindings), Appendix L.4, T041.
 */
import { execFile } from 'node:child_process';

import type { GitStatusPort, RepoAccessPort } from './repo-state.js';
import type { RepoPointer } from './model.js';

/** The env var NAMES a GitHub token is resolved from, in order (secrets by name, P9). */
const GITHUB_TOKEN_ENV: readonly string[] = ['GITHUB_TOKEN', 'GH_TOKEN'];

/** The porcelain=v1 two-letter status codes that denote an UNMERGED (merge-conflict) path. */
const CONFLICT_CODES: ReadonlySet<string> = new Set([
  'DD',
  'AU',
  'UD',
  'UA',
  'DU',
  'AA',
  'UU',
]);

/**
 * Options for {@link gitStatusPortFromCli}. All optional — the default runs `git` from `PATH`.
 */
export interface GitStatusPortOptions {
  /** The git executable (default `'git'`, resolved from `PATH`). */
  readonly gitPath?: string;
  /** Abandon a hung `git` after this many ms (default 10_000) — never blocks the dashboard. */
  readonly timeoutMs?: number;
}

/**
 * Parse `git status --porcelain=v1 -z` output into the port's change entries. The NUL-separated
 * stream is `XY<space>PATH\0` per entry (a rename adds a second NUL-separated origin path we skip).
 * `XY` is the two-char staged/unstaged status; an unmerged path has `XY` in {@link CONFLICT_CODES}.
 */
export function parsePorcelainV1(out: string): Array<{ path: string; conflicted: boolean }> {
  const changes: Array<{ path: string; conflicted: boolean }> = [];
  const records = out.split('\0');
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || rec.length < 3) continue;
    const code = rec.slice(0, 2);
    const path = rec.slice(3); // skip the single separating space at index 2
    if (!path) continue;
    // A rename/copy (`R`/`C`) carries its ORIGIN path in the NEXT NUL-separated field — consume it so
    // it is not mis-read as its own entry (the destination path above is the one that changed).
    if (code[0] === 'R' || code[0] === 'C') i += 1;
    changes.push({ path, conflicted: CONFLICT_CODES.has(code) });
  }
  return changes;
}

/**
 * The DEFAULT {@link GitStatusPort} (FR-024): the git working-tree status via the `git` CLI. No native
 * dep, no isomorphic-git — just `node:child_process` (the package already spawns for the console PTY).
 * A non-git directory / a missing `git` / a timeout degrades to "no changes" (an empty array) so the
 * registry reads `clean` rather than throwing — a state problem must never crash the dashboard load.
 */
export function gitStatusPortFromCli(options: GitStatusPortOptions = {}): GitStatusPort {
  const gitPath = options.gitPath ?? 'git';
  const timeoutMs = options.timeoutMs ?? 10_000;
  return {
    changes(dir: string): Promise<Array<{ path: string; conflicted: boolean }>> {
      return new Promise((resolve) => {
        execFile(
          gitPath,
          ['status', '--porcelain=v1', '-z'],
          { cwd: dir, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
          (err, stdout) => {
            // A non-repo / missing git / timeout → treat as no changes (clean), never reject.
            if (err) return resolve([]);
            resolve(parsePorcelainV1(stdout));
          },
        );
      });
    },
  };
}

/** Options for {@link octokitRepoAccessPort} (all optional — the default hits github.com anonymously). */
export interface RepoAccessPortOptions {
  /**
   * A Bearer token for the probe. DEFAULT = resolved by NAME from {@link GITHUB_TOKEN_ENV} (P9); an
   * empty/absent token probes anonymously (still resolves public repos to `ok`).
   */
  readonly token?: string;
  /** The REST API base (default `https://api.github.com`) — overridable for GHES. */
  readonly apiBase?: string;
  /** Abandon a hung request after this many ms (default 8_000) — never blocks the project view. */
  readonly timeoutMs?: number;
  /** Injected `fetch` (default the platform-global) — lets a test stub the transport. */
  readonly fetchImpl?: typeof fetch;
}

/** Resolve a GitHub token by NAME from the environment (secrets by name, P9); undefined = anonymous. */
function resolveGithubToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const name of GITHUB_TOKEN_ENV) {
    const value = env[name];
    if (value) return value;
  }
  return undefined;
}

/**
 * Map an HTTP status from `GET /repos/{owner}/{repo}` to the access state (repo-state.ts:29 contract):
 * `200 → ok`, `401/403 → unauthorized`, `404 → missing`; any other status is treated as `missing`
 * (the dashboard's best-effort reading — distinct from a hard registry load failure).
 */
export function accessFromStatus(status: number): 'ok' | 'unauthorized' | 'missing' {
  if (status === 200) return 'ok';
  if (status === 401 || status === 403) return 'unauthorized';
  return 'missing';
}

/**
 * The DEFAULT {@link RepoAccessPort} (FR-024): a fetch-based GitHub REST `repos.get` probe, no Octokit
 * import. Maps 200/401·403/404 → ok/unauthorized/missing (repo-state.ts contract). A transport error or
 * timeout resolves to `missing` (never rejects) so opening a project surfaces the badge rather than
 * blocking. Only the `github` host is probed via REST; any other host resolves to `ok` (the port is not
 * the authority for non-GitHub hosts — a host wires its own port for those).
 */
export function octokitRepoAccessPort(options: RepoAccessPortOptions = {}): RepoAccessPort {
  const apiBase = (options.apiBase ?? 'https://api.github.com').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 8_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token ?? resolveGithubToken();
  return {
    async probe(pointer: RepoPointer): Promise<'ok' | 'unauthorized' | 'missing'> {
      // Non-GitHub hosts are out of this default's scope (a host injects its own port) — do not block.
      if (pointer.host && pointer.host.toLowerCase() !== 'github') return 'ok';

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const headers: Record<string, string> = {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
        };
        if (token) headers.authorization = `Bearer ${token}`;
        const url = `${apiBase}/repos/${encodeURIComponent(pointer.owner)}/${encodeURIComponent(pointer.repo)}`;
        const res = await fetchImpl(url, { headers, signal: controller.signal });
        return accessFromStatus(res.status);
      } catch {
        // Transport failure / abort → `missing` from the dashboard's perspective (best-effort, FR-021).
        return 'missing';
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
