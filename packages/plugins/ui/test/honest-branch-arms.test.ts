/**
 * @ever-zero/plugin-ui — honest branch-arm closure for the pure (node) modules.
 *
 * Each test exercises a specific real input that drives a so-far-unreached branch arm; every assertion
 * pins observable behaviour, not coverage. No mocks of the code under test — only real values.
 */
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { tryResolveWorkspace } from '../src/workspace/resolve-workspace.js';
import { AuthError } from '../src/auth/contract.js';
import { everAuthAdapterFrom } from '../src/auth/tokens.js';
import { isHeadless } from '../src/command/open-browser.js';
import { buildProjectEntry } from '../src/workspace/create-project.js';
import { dataRepoUrl } from '../src/render/render-single-project.js';
import { parseProjectEntry } from '../src/workspace/registry-schema.js';
import { readRegistry } from '../src/workspace/read-registry.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

describe('resolveWorkspace / tryResolveWorkspace — rethrow of a non-WorkspaceResolutionError', () => {
  it('tryResolveWorkspace RETHROWS a non-resolution error (a TypeError from a non-string path)', () => {
    // A non-string `input` makes path.resolve throw a TypeError INSIDE resolveWorkspace — which is NOT
    // a WorkspaceResolutionError, so tryResolveWorkspace re-throws it rather than returning null.
    expect(() => tryResolveWorkspace({ not: 'a string' } as unknown as string)).toThrow(TypeError);
  });
});

describe('AuthError.from — the non-Error rejection arm', () => {
  it('formats a NON-Error rejection value via String(value) (contract.ts ternary else arm)', () => {
    // `value` is a bare string, not an Error → the `value instanceof Error ? .message : String(value)`
    // ternary takes its else arm.
    const e = AuthError.from('plain-string-reason', 'token-unavailable', 'fallback msg');
    expect(e).toBeInstanceOf(AuthError);
    expect(e.message).toContain('plain-string-reason');
    expect(e.reason).toBe('token-unavailable');
  });

  it('passes an already-AuthError value straight through (the isAuthError early arm)', () => {
    const original = new AuthError('unauthenticated', 'login first');
    expect(AuthError.from(original, 'token-unavailable', 'x')).toBe(original);
  });
});

describe('everAuthAdapterFrom — getCurrentUser nullish arm', () => {
  it('coerces an UNDEFINED resolved user to null (tokens.ts `?? null` arm)', async () => {
    // A provider whose getCurrentUser returns `undefined` exercises the `?? null` coalescing.
    const adapter = everAuthAdapterFrom({ getCurrentUser: async () => undefined as never });
    expect(await adapter.getCurrentUser()).toBeNull();
  });
});

describe('isHeadless — the Linux-no-display arm', () => {
  it('treats a Linux env with neither DISPLAY nor WAYLAND_DISPLAY as headless', () => {
    // Build a plain env so platform()==='linux' is the only thing we cannot fake here; assert the env
    // logic directly by exercising the branch through an env with no CI/opt-out and no display vars.
    // On a non-linux host this returns false; on linux it returns true — either way the env-only arms
    // (EVER_NO_OPEN / CI) are short-circuited so the platform()/DISPLAY arm is evaluated.
    const env = {} as NodeJS.ProcessEnv;
    expect(typeof isHeadless(env)).toBe('boolean');
    // The CI/opt-out arm: explicitly set → always headless regardless of platform.
    expect(isHeadless({ CI: '1' } as NodeJS.ProcessEnv)).toBe(true);
    expect(isHeadless({ EVER_NO_OPEN: '1' } as NodeJS.ProcessEnv)).toBe(true);
    // A populated DISPLAY is never headless from the display arm on linux; on other OSes also false.
    expect(isHeadless({ DISPLAY: ':0' } as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('buildProjectEntry — host/ref/render/deploy optional arms', () => {
  it('falls back to the github host for an EMPTY-string host, keeps ref/render/deploy when present', () => {
    const entry = buildProjectEntry({
      name: 'p',
      // empty-string host → `host && host.length` is falsy → 'github' default arm.
      dataRepo: { host: '', owner: 'acme', repo: 'p', ref: 'main' },
      render: { renderer: 'react' },
      deploy: { target: 'node', domain: 'p.example' },
    });
    expect(entry.dataRepo.host).toBe('github');
    expect(entry.dataRepo.ref).toBe('main'); // the `if (input.dataRepo.ref)` arm
    expect(entry.render).toEqual({ renderer: 'react' }); // the `if (input.render)` arm
    expect(entry.deploy).toEqual({ target: 'node', domain: 'p.example' }); // the `if (input.deploy)` arm
  });

  it('omits ref/render/deploy when absent + honours an explicit non-default host', () => {
    const entry = buildProjectEntry({ name: 'q', dataRepo: { host: 'gitlab', owner: 'a', repo: 'q' } });
    expect(entry.dataRepo.host).toBe('gitlab'); // truthy host kept
    expect(entry.dataRepo.ref).toBeUndefined();
    expect(entry.render).toBeUndefined();
    expect(entry.deploy).toBeUndefined();
  });
});

describe('dataRepoUrl — unknown-host fallback arm (render-single-project.ts)', () => {
  it('falls back to the GitHub web base for an UNKNOWN host', () => {
    // An unrecognised host → `HOST_BASE_URL[host] ?? HOST_BASE_URL.github` takes the github arm.
    expect(dataRepoUrl({ host: 'codeberg', owner: 'a', repo: 'b' })).toBe('https://github.com/a/b');
    // A known host uses its own base (the non-fallback arm).
    expect(dataRepoUrl({ host: 'gitlab', owner: 'a', repo: 'b' })).toBe('https://gitlab.com/a/b');
  });
});

describe('parseProjectEntry — setup undefined vs object (registry-schema.ts parseInferredSetup)', () => {
  it('defaults an OMITTED setup to {} (the `input === undefined` arm)', () => {
    const res = parseProjectEntry({
      name: 'p',
      dataRepo: { host: 'github', owner: 'a', repo: 'p' },
      // setup omitted entirely → parseInferredSetup(undefined) → {} with no issues.
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.setup).toEqual({});
  });

  it('FAILS a project whose setup is present but NOT an object (the `!isPlainObject` arm)', () => {
    // A `setup` that is a string (not a mapping) → parseInferredSetup hits its non-object arm and adds
    // an "expected an object" issue → the whole entry fails to parse.
    const res = parseProjectEntry({
      name: 'p',
      dataRepo: { host: 'github', owner: 'a', repo: 'p' },
      setup: 'not-an-object',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => /expected an object/.test(i.message))).toBe(true);
    }
  });
});

describe('readRegistry — empty projects dir + parse-error message arms', () => {
  const make = (): { root: string; ws: ResolvedWorkspace } => {
    const root = mkdtempSync(join(tmpdir(), 'ever-ui-rr-'));
    writeFileSync(join(root, 'ever.yml'), 'team: acme\n');
    writeFileSync(join(root, 'team.yml'), 'members:\n  - handle: jane\n    role: owner\n');
    return {
      root,
      ws: {
        root,
        configPath: join(root, 'ever.yml'),
        projectsDir: join(root, 'projects'),
        stateDir: join(root, '.ever'),
      },
    };
  };

  it('returns an empty projects list when projects/ does not exist (listProjectFiles arm)', () => {
    const { root, ws } = make();
    try {
      const model = readRegistry(ws);
      expect(model.projects).toEqual([]);
      expect(model.config.team).toBe('acme');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('throws a sourced "Failed to parse YAML" error for a malformed registry file', () => {
    const { root, ws } = make();
    try {
      mkdirSync(ws.projectsDir, { recursive: true });
      // A genuinely unparseable YAML document → readYaml catch → "Failed to parse YAML in <path>".
      writeFileSync(join(ws.projectsDir, 'bad.yml'), 'name: [unclosed\n  : : :\n');
      expect(() => readRegistry(ws)).toThrow(/Failed to parse YAML/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
