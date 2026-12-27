/**
 * @ever-zero/kernel — ever.yml `layout:` intake on the declarative selection surface (036; T027).
 *
 * The host (the CLI) parses `ever.yml` and hands the kernel a `DeclarativeSelection`; the kernel
 * NEVER opens `ever.yml` itself (FR-012). U5 extends the selection surface with an optional
 * `layout?: LayoutOverrides` map + a `Selection.layout()` accessor, exactly as `providers:` /
 * `extensions:` already flow. These tests prove the intake is additive (absent ⇒ undefined, no
 * behavior change) and that the override map round-trips through `Selection` unmodified for the
 * resolver to consume at boot.
 *
 * NATIVE spec => GENERIC phrasing only (no product names).
 *
 * @ever-zero/kernel · packages/kernel/test/select-layout-intake.test.ts
 */
import { describe, it, expect } from 'vitest';
import { Selection, type DeclarativeSelection } from '../src/config/select.js';
import type { LayoutOverrides } from '@ever-zero/core';

describe('Selection.layout() — ever.yml `layout:` intake (FR-006, FR-012)', () => {
  it('returns undefined when no `layout:` key is present (additive, default = auto-detect)', () => {
    const sel = new Selection({ providers: {}, extensions: [] });
    expect(sel.layout()).toBeUndefined();
  });

  it('round-trips the parsed `layout:` override map unmodified for the resolver', () => {
    const layout: LayoutOverrides = {
      memory: 'memory/',
      instructions: { from: 'repo-root', path: 'SOUL.md' },
      skills: ['.ever/', 'skills/'],
    };
    const raw: DeclarativeSelection = { providers: {}, extensions: [], layout };
    const sel = new Selection(raw);
    expect(sel.layout()).toEqual(layout);
    // Same logical content the host parsed — the kernel passes it straight to detect().
    expect(sel.layout()?.memory).toBe('memory/');
  });

  it('does not disturb the existing provider/extension/secret accessors', () => {
    const sel = new Selection({
      providers: { git: 'github' },
      extensions: ['graphql'],
      secrets: { github: 'env:GITHUB_TOKEN' },
      layout: { memory: 'memory/' },
    });
    expect(sel.selectedFor('git')).toBe('github');
    expect(sel.isExtensionEnabled('graphql')).toBe(true);
    expect(sel.secretRef('github')).toBe('env:GITHUB_TOKEN');
    expect(sel.layout()).toEqual({ memory: 'memory/' });
  });

  it('an empty `layout: {}` is a present-but-empty override map (still additive)', () => {
    const sel = new Selection({ providers: {}, extensions: [], layout: {} });
    expect(sel.layout()).toEqual({});
  });
});
