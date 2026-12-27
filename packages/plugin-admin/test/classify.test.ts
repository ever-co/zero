/**
 * classifyCategory / classifyKind (053 T007; FR-016/FR-022/FR-030; invariants I4/I5/I11).
 *
 * Pins THE GUARD: an `ever: {}` code-only-declaring plugin (`git-*`, `proto-*`) is NOT mis-inferred
 * `library`/`docs` — it stays selectable via its recognizable name-prefix/selection-key; only a
 * manifest with NO configSchema AND NO recognizable match infers `library`/`docs`.
 */

import { describe, expect, it } from 'vitest';
import { classifyCategory, classifyKind, selectionKeyFor } from '../src/index.js';

describe('classifyKind — the FR-030 guard (invariant I11)', () => {
  it('keeps an ever:{} code-only GIT plugin selectable (provider via the git- prefix)', () => {
    const manifest = { name: '@ever-zero/git-github' }; // empty manifest — capabilities live in CODE
    expect(classifyKind(manifest)).toBe('provider');
    expect(selectionKeyFor(manifest)).toBe('git');
  });

  it('keeps an ever:{} code-only PROTO plugin selectable (extension via the proto- prefix)', () => {
    const manifest = { name: '@ever-zero/proto-graphql' };
    expect(classifyKind(manifest)).toBe('extension');
    expect(selectionKeyFor(manifest)).toBe('extensions');
  });

  it('a configSchema alone blocks the library inference (still selectable)', () => {
    const manifest = { name: '@ever-zero/somevendor-widgets', configSchema: './ever.schema.json' };
    expect(classifyKind(manifest)).not.toBe('library');
    expect(classifyKind(manifest)).not.toBe('docs');
  });

  it('infers library ONLY for a truly unrecognizable empty manifest', () => {
    expect(classifyKind({ name: '@ever-zero/catalog' })).toBe('library');
    expect(classifyKind({ name: '@ever-zero/ever-zero-docs' })).toBe('docs');
  });

  it('authored ever.kind always wins (I4) — and a library carries NO selectionKey (I5)', () => {
    const manifest = { name: '@ever-zero/deploy-container', kind: 'library' as const };
    expect(classifyKind(manifest)).toBe('library');
    // Despite the recognizable `deploy-` prefix, the authored library kind wins exclusion.
    expect(selectionKeyFor(manifest)).toBeUndefined();
  });

  it('provides ⇒ provider; only contributes ⇒ extension (§32)', () => {
    expect(classifyKind({ name: '@ever-zero/x', provides: ['ever.deploy'] })).toBe('provider');
    expect(classifyKind({ name: '@ever-zero/y', contributes: ['ever.protocol'] })).toBe('extension');
  });
});

describe('classifyCategory (FR-016)', () => {
  it('authored category wins; else name-prefix; else provides tail; else plugin', () => {
    expect(classifyCategory({ name: '@ever-zero/git-github', category: 'scm' })).toBe('scm');
    expect(classifyCategory({ name: '@ever-zero/git-github' })).toBe('git');
    expect(classifyCategory({ name: '@ever-zero/deploy-cloudflare' })).toBe('deploy');
    expect(classifyCategory({ name: '@ever-zero/proto-mcp' })).toBe('proto');
    expect(classifyCategory({ name: '@ever-zero/unknown-thing', provides: ['ever.cache'] })).toBe('cache');
    expect(classifyCategory({ name: '@ever-zero/unknown-thing' })).toBe('plugin');
  });
});
