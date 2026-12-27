/**
 * Least-privilege grants + secrets-by-name (FR-014, FR-015, acceptance #7),
 * ordering/applicability (FR-019), manifest discovery (FR-011/FR-012,
 * acceptance #6), and failure isolation (FR-017, acceptance #9).
 *
 * The secrets provider is a small in-test fake — no real env/IO.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  grantFromManifest,
  grantFromNeeds,
  buildGrants,
  GrantEnforcer,
  ScopedSecrets,
  secretRef,
  type SecretsProvider,
  orderPlugins,
  applies,
  selectApplicablePlugins,
  Isolator,
  contain,
  parseManifest,
  validateManifest,
  isPluginPackageName,
  KernelError,
  type EverPlugin,
  type EverManifest,
} from '../src/index.js';

/** A fake secrets backend — no process.env, no IO. */
function fakeSecrets(values: Record<string, string>): SecretsProvider {
  return {
    get: vi.fn((name: string) => values[name]),
    has: (name: string) => name in values,
  };
}

describe('grants — least privilege (FR-014, acceptance #7)', () => {
  it('a grant equals the manifest needs — no more', () => {
    const manifest: EverManifest = {
      name: 'ever-plugin-acme',
      needs: { net: ['api.acme.com'], secrets: ['ACME_KEY'], fs: ['./data'] },
    };
    const grant = grantFromManifest(manifest);
    expect(grant.net).toEqual(['api.acme.com']);
    expect(grant.secrets).toEqual([{ name: 'ACME_KEY' }]);
    expect(grant.fs).toEqual(['./data']);
  });

  it('an empty needs yields an empty (closed) grant', () => {
    const grant = grantFromNeeds('p', undefined);
    expect(grant).toEqual({ plugin: 'p', net: [], secrets: [], fs: [] });
  });

  it('buildGrants maps each manifest by name', () => {
    const map = buildGrants([
      { name: 'ever-plugin-a', needs: { net: ['a.com'] } },
      { name: 'ever-plugin-b' },
    ]);
    expect(map.get('ever-plugin-a')?.net).toEqual(['a.com']);
    expect(map.get('ever-plugin-b')?.net).toEqual([]);
  });
});

describe('GrantEnforcer — deny undeclared access (FR-014, edge case)', () => {
  const grant = {
    plugin: 'ever-plugin-acme',
    net: ['api.acme.com'],
    secrets: [secretRef('ACME_KEY')],
    fs: ['./data'],
  };

  it('permits a declared net host and denies an undeclared one', () => {
    const enf = new GrantEnforcer(grant, fakeSecrets({ ACME_KEY: 's3cr3t' }));
    expect(enf.assertNet('api.acme.com')).toBe('api.acme.com');
    try {
      enf.assertNet('evil.example.com');
      expect.unreachable('undeclared host must throw');
    } catch (err) {
      expect((err as KernelError).code).toBe('UNDECLARED_RESOURCE');
      expect((err as KernelError).plugin).toBe('ever-plugin-acme');
    }
  });

  it('permits a declared fs scope (and subpaths) and denies others', () => {
    const enf = new GrantEnforcer(grant, fakeSecrets({}));
    expect(enf.assertFs('./data')).toBe('./data');
    expect(enf.assertFs('./data/cache.json')).toBe('./data/cache.json');
    expect(() => enf.assertFs('./secrets')).toThrow(KernelError);
  });

  it('resolves a declared secret by name and denies an undeclared one (FR-015)', async () => {
    const provider = fakeSecrets({ ACME_KEY: 's3cr3t' });
    const enf = new GrantEnforcer(grant, provider);

    await expect(enf.secret('ACME_KEY').resolve()).resolves.toBe('s3cr3t');
    // undeclared name: denied (resolves undefined, provider never consulted)
    await expect(enf.secret('OTHER_KEY').resolve()).resolves.toBeUndefined();
    expect(provider.get).not.toHaveBeenCalledWith('OTHER_KEY');
  });
});

describe('ScopedSecrets — by-name boundary (FR-015)', () => {
  it('only granted names resolve; undeclared returns undefined without hitting the provider', async () => {
    const provider = fakeSecrets({ A: '1', B: '2' });
    const scoped = new ScopedSecrets(provider, ['A']);

    expect(scoped.grants('A')).toBe(true);
    expect(scoped.grants('B')).toBe(false);
    await expect(scoped.handle('A').resolve()).resolves.toBe('1');
    await expect(scoped.handle('B').resolve()).resolves.toBeUndefined();
    expect(provider.get).not.toHaveBeenCalledWith('B');
  });
});

describe('ordering & applicability (FR-019)', () => {
  const p = (name: string, extra: Partial<EverPlugin> = {}): EverPlugin => ({ name, ...extra });

  it('sorts pre → core → post, preserving discovery order within a tier', () => {
    const plugins = [
      p('post1', { enforce: 'post' }),
      p('core1'),
      p('pre1', { enforce: 'pre' }),
      p('core2'),
      p('pre2', { enforce: 'pre' }),
    ];
    expect(orderPlugins(plugins).map((x) => x.name)).toEqual([
      'pre1',
      'pre2',
      'core1',
      'core2',
      'post1',
    ]);
  });

  it('applies() honors no-filter, mode gate, and predicate gate', () => {
    expect(applies(p('a'), 'build', {}, {})).toBe(true); // no apply → always
    expect(applies(p('b', { apply: 'build' }), 'build', {}, {})).toBe(true);
    expect(applies(p('b', { apply: 'build' }), 'dev', {}, {})).toBe(false);
    const pred = p('c', { apply: (cfg) => cfg.flag === true });
    expect(applies(pred, 'dev', { flag: true }, {})).toBe(true);
    expect(applies(pred, 'dev', { flag: false }, {})).toBe(false);
  });

  it('selectApplicablePlugins filters by mode then orders', () => {
    const plugins = [
      p('devOnly', { apply: 'dev' }),
      p('always', { enforce: 'pre' }),
      p('buildOnly', { apply: 'build' }),
    ];
    const out = selectApplicablePlugins(plugins, 'dev', {}, {});
    expect(out.map((x) => x.name)).toEqual(['always', 'devOnly']);
  });
});

describe('manifest discovery (FR-011, FR-012, acceptance #6)', () => {
  it('recognizes the ever plugin name shapes', () => {
    expect(isPluginPackageName('@ever-zero/plugin-git')).toBe(true);
    expect(isPluginPackageName('ever-plugin-acme')).toBe(true);
    expect(isPluginPackageName('@ever-zero/git-github')).toBe(true);
    expect(isPluginPackageName('lodash')).toBe(false);
    expect(isPluginPackageName('@other/plugin-x')).toBe(false);
  });

  it('parses a manifest from package.json text WITHOUT executing the plugin', () => {
    const pkgText = JSON.stringify({
      name: 'ever-plugin-acme-shop',
      ever: {
        provides: ['ever.datasource'],
        contributes: ['ever.protocol'],
        needs: { net: ['api.acme-shop.com'], secrets: ['ACME_SHOP_KEY'] },
        configSchema: './ever.schema.json',
      },
    });
    const manifest = parseManifest(pkgText);
    expect(manifest).toEqual({
      name: 'ever-plugin-acme-shop',
      provides: ['ever.datasource'],
      contributes: ['ever.protocol'],
      needs: { net: ['api.acme-shop.com'], secrets: ['ACME_SHOP_KEY'] },
      configSchema: './ever.schema.json',
    });
  });

  it('returns undefined for a package with no ever field (not a plugin manifest)', () => {
    expect(parseManifest(JSON.stringify({ name: 'plain-pkg' }))).toBeUndefined();
  });

  it('throws a plain Error on malformed JSON (attributable by discovery)', () => {
    expect(() => parseManifest('{ not json')).toThrow();
  });

  it('validateManifest flags a secret that looks like a value, not a name (FR-015)', () => {
    const errs = validateManifest({
      name: 'ever-plugin-acme',
      needs: { secrets: ['env:SECRET_VALUE'] },
    });
    expect(errs.some((e) => /secrets entry/.test(e))).toBe(true);
  });

  it('validateManifest passes a well-formed manifest', () => {
    expect(
      validateManifest({ name: 'ever-plugin-acme', needs: { secrets: ['ACME_KEY'] } }),
    ).toEqual([]);
  });
});

describe('failure isolation (FR-017, acceptance #9)', () => {
  it('contains a plugin throw, attributes it, and lets siblings continue', () => {
    const isolator = new Isolator();
    const result = contain(isolator, 'ever-plugin-bad', 'build', () => {
      throw new Error('kaboom');
    });
    expect(result).toBeUndefined();
    expect(isolator.didFail('ever-plugin-bad')).toBe(true);
    expect(isolator.failedPlugins()).toEqual(['ever-plugin-bad']);
    const f = isolator.failures[0];
    expect(f.code).toBe('PLUGIN_PHASE_THROW');
    expect(f.plugin).toBe('ever-plugin-bad');
    expect(f.phase).toBe('build');
    expect((f.cause as Error).message).toBe('kaboom');
  });

  it('returns the value untouched when the guarded run succeeds', () => {
    const isolator = new Isolator();
    expect(contain(isolator, 'p', 'config', () => 42)).toBe(42);
    expect(isolator.failures).toHaveLength(0);
  });

  it('re-throws structural KernelErrors (TOKEN_REDECLARED) instead of containing them', () => {
    const isolator = new Isolator({ rethrowStructural: true });
    expect(() =>
      isolator.guard('p', 'resolve', () => {
        throw new KernelError('TOKEN_REDECLARED', 'dup', { token: 't', plugin: 'p' });
      }),
    ).toThrow(KernelError);
  });

  it('contains structural errors when rethrowStructural is false', () => {
    const isolator = new Isolator({ rethrowStructural: false });
    const out = isolator.guard('p', 'resolve', () => {
      throw new KernelError('PROVIDER_UNRESOLVED', 'unresolved', { token: 't' });
    });
    expect(out).toBeUndefined();
    expect(isolator.failures).toHaveLength(1);
  });
});
