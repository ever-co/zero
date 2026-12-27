/**
 * Config deep-merge waterfall (FR-007, acceptance #4) + declarative selection
 * (FR-008): which provider token wins per layer, discriminator matching.
 */
import { describe, it, expect } from 'vitest';
import {
  deepMerge,
  runConfigWaterfall,
  type ConfigTapFn,
  Selection,
  isSelected,
  discriminatorsFor,
  pluginNameDiscriminators,
  providerRef,
  type Tap,
} from '../src/index.js';

describe('deepMerge (config waterfall leaf semantics)', () => {
  it('merges nested plain objects recursively', () => {
    const out = deepMerge({ render: { budget: 1 } }, { render: { theme: 'dark' } });
    expect(out).toEqual({ render: { budget: 1, theme: 'dark' } });
  });

  it('REPLACES arrays and scalars (last writer wins for a leaf)', () => {
    expect(deepMerge({ a: [1, 2] }, { a: [3] })).toEqual({ a: [3] });
    expect(deepMerge({ a: 1 }, { a: 2 })).toEqual({ a: 2 });
  });

  it('does not mutate its inputs (pure)', () => {
    const target = { nested: { x: 1 } };
    const source = { nested: { y: 2 } };
    const out = deepMerge(target, source);
    expect(target).toEqual({ nested: { x: 1 } });
    expect(source).toEqual({ nested: { y: 2 } });
    expect(out).toEqual({ nested: { x: 1, y: 2 } });
  });

  it('ignores undefined values in the source', () => {
    expect(deepMerge({ a: 1 }, { a: undefined })).toEqual({ a: 1 });
  });

  it('replaces (not merges) when one side is a non-plain object (e.g. array vs object)', () => {
    expect(deepMerge({ a: { x: 1 } }, { a: [1] as unknown as Record<string, unknown> })).toEqual({
      a: [1],
    });
  });
});

describe('runConfigWaterfall (FR-007, acceptance #4)', () => {
  const t = (plugin: string, fn: ConfigTapFn): Tap<ConfigTapFn> => ({ plugin, fn });

  it('deep-merges each plugin partial in order', () => {
    const taps = [
      t('a', () => ({ render: { budget: 100 } })),
      t('b', () => ({ render: { theme: 'dark' } })),
      t('c', () => ({ deploy: { target: 'vercel' } })),
    ];
    const out = runConfigWaterfall(taps, {}, { NODE_ENV: 'test' });
    expect(out).toEqual({
      render: { budget: 100, theme: 'dark' },
      deploy: { target: 'vercel' },
    });
  });

  it('passes env to each tap and lets later taps see accumulated config', () => {
    const seen: unknown[] = [];
    const taps = [
      t('a', () => ({ a: 1 })),
      t('b', (cfg, env) => {
        seen.push({ cfg: { ...cfg }, env });
        return { b: 2 };
      }),
    ];
    const out = runConfigWaterfall(taps, {}, { mode: 'dev' });
    expect(out).toEqual({ a: 1, b: 2 });
    expect(seen[0]).toEqual({ cfg: { a: 1 }, env: { mode: 'dev' } });
  });

  it('contains a throwing config() via the guard without aborting the merge', () => {
    const guard = <R>(_p: string, _ph: string, run: () => R): R | undefined => {
      try {
        return run();
      } catch {
        return undefined;
      }
    };
    const taps = [
      t('a', () => ({ a: 1 })),
      t('bad', () => {
        throw new Error('boom');
      }),
      t('c', () => ({ c: 3 })),
    ];
    const out = runConfigWaterfall(taps, {}, {}, guard);
    expect(out).toEqual({ a: 1, c: 3 });
  });
});

describe('Selection surface (FR-008, NFR-006)', () => {
  it('reads provider layer selections and enabled extensions', () => {
    const sel = new Selection({
      providers: { git: 'github', model: 'ai-sdk' },
      extensions: ['graphql'],
      secrets: { github: 'env:GITHUB_TOKEN' },
    });
    expect(sel.selectedFor('git')).toBe('github');
    expect(sel.selectedFor('model')).toBe('ai-sdk');
    expect(sel.selectedFor('cache')).toBeUndefined();
    expect(sel.isExtensionEnabled('graphql')).toBe(true);
    expect(sel.isExtensionEnabled('rest')).toBe(false);
    expect(sel.selectedProviders()).toEqual([
      ['git', 'github'],
      ['model', 'ai-sdk'],
    ]);
  });

  it('exposes secrets BY NAME only — never values (FR-015)', () => {
    const sel = new Selection({
      providers: {},
      extensions: [],
      secrets: { github: 'env:GITHUB_TOKEN' },
    });
    expect(sel.secretNames()).toEqual(['github']);
    // the ref is a by-name env pointer, never an inlined secret value
    expect(sel.secretRef('github')).toBe('env:GITHUB_TOKEN');
    expect(sel.secretRef('missing')).toBeUndefined();
  });

  it('tolerates missing optional selection keys', () => {
    const sel = new Selection({ providers: {}, extensions: [] });
    expect(sel.secretNames()).toEqual([]);
    expect(sel.extensions()).toEqual([]);
  });
});

describe('discriminatorsFor / isSelected', () => {
  it('reduces a scoped/dashed plugin name + ref id to its discriminating tokens', () => {
    const ref = providerRef('ever.git.github');
    const ds = discriminatorsFor(ref, '@ever-zero/git-github');
    expect(ds).toContain('ever.git.github'); // full ref id
    expect(ds).toContain('github'); // ref tail
    expect(ds).toContain('git-github'); // pkg base
  });

  it('strips the ever-plugin- prefix to the bare capability name', () => {
    const ref = providerRef('ever.shop');
    const ds = discriminatorsFor(ref, 'ever-plugin-acme');
    expect(ds).toContain('acme');
  });

  it('isSelected matches an ever.yml value against ref tail or plugin discriminator', () => {
    const ref = providerRef('ever.git.github');
    const sel = new Selection({ providers: { git: 'github' }, extensions: [] });
    expect(isSelected(sel, 'git', ref, '@ever-zero/git-github')).toBe(true);

    const other = providerRef('ever.git.gitlab');
    expect(isSelected(sel, 'git', other, '@ever-zero/git-gitlab')).toBe(false);
  });

  it('isSelected is false when the layer is unselected', () => {
    const ref = providerRef('ever.git.github');
    const sel = new Selection({ providers: {}, extensions: [] });
    expect(isSelected(sel, 'git', ref, '@ever-zero/git-github')).toBe(false);
  });
});

describe('pluginNameDiscriminators (extensions gating tokens)', () => {
  it('reduces a scoped/dashed plugin name to its name tokens (no ref needed)', () => {
    const ds = pluginNameDiscriminators('@ever-zero/protocol-graphql');
    expect(ds).toContain('protocol-graphql'); // pkg base
    expect(ds).toContain('graphql'); // dash tail / bare capability
  });

  it('strips an ever-plugin- prefix to the bare capability name', () => {
    expect(pluginNameDiscriminators('ever-plugin-acme')).toContain('acme');
  });
});

describe('Selection.isExtensionEnabledForPlugin (FR-008 register gate)', () => {
  it('defaults to ALL enabled when no extensions are selected (prior behavior)', () => {
    const sel = new Selection({ providers: {}, extensions: [] });
    expect(sel.hasExtensionSelection()).toBe(false);
    expect(sel.isExtensionEnabledForPlugin('@ever-zero/protocol-rest')).toBe(true);
    expect(sel.isExtensionEnabledForPlugin('@ever-zero/protocol-graphql')).toBe(true);
  });

  it('enables ONLY plugins whose name matches a listed extension when selected', () => {
    const sel = new Selection({ providers: {}, extensions: ['graphql'] });
    expect(sel.hasExtensionSelection()).toBe(true);
    expect(sel.isExtensionEnabledForPlugin('@ever-zero/protocol-graphql')).toBe(true);
    expect(sel.isExtensionEnabledForPlugin('@ever-zero/protocol-rest')).toBe(false);
  });

  it('matches an ever-plugin- prefixed package by its bare capability name', () => {
    const sel = new Selection({ providers: {}, extensions: ['acme'] });
    expect(sel.isExtensionEnabledForPlugin('ever-plugin-acme')).toBe(true);
    expect(sel.isExtensionEnabledForPlugin('@ever-zero/protocol-rest')).toBe(false);
  });
});
