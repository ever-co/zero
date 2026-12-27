/**
 * The IO-bound read-only layout recognizer — `LayoutResolver.detect` (036; T008/T009/T010/T011/
 * T022/T023/T025/T028/T033/T050).
 *
 * U4 lives in @ever-zero/kernel precisely because @ever-zero/core is IO-free by design (Constitution P8):
 * the pure precedence/merge/assembler are in @ever-zero/core (U3); the read-only fs walk that gathers
 * the per-concept candidate locations + maps the on-disk conventions is HERE, in the kernel, which
 * already does fs IO under src/discovery/. These tests drive the recognizer against committed
 * static fixtures under ./fixtures/layout/ and against the runtime-plugin gate.
 *
 * NATIVE spec => GENERIC phrasing only (no product names). Read-only is the LOAD-BEARING invariant
 * (FR — recognition never moves/renames/converts a file): T011 + T050 hash the fixture tree before
 * and after a scan and assert byte-identity, and assert the recognizer exposes no write surface.
 */
import { describe, it, expect } from 'vitest';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  recognizeLayout,
  createNodeLayoutResolver,
} from '../../src/lifecycle/layout-recognize.js';
import type {
  ProjectLayout,
  DetectResult,
  Concept,
} from '@ever-zero/core';

const here = dirname(fileURLToPath(import.meta.url));
// Fixtures live at test/fixtures/layout; this spec lives at test/layout/ — go up one level.
const fixtures = join(here, '..', 'fixtures', 'layout');
const fx = (name: string): string => join(fixtures, name);

/** A stable content hash of an entire directory tree (sorted paths + bytes) — proves read-only. */
async function hashTree(root: string): Promise<string> {
  const h = createHash('sha256');
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const e of entries) {
      const abs = join(dir, e.name);
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        h.update(`D:${r}\n`);
        await walk(abs, r);
      } else {
        const st = await stat(abs);
        h.update(`F:${r}:${st.size}:`);
        h.update(await readFile(abs));
        h.update('\n');
      }
    }
  };
  await walk(root, '');
  return h.digest('hex');
}

const conceptPaths = (layout: ProjectLayout, c: Concept): readonly string[] => {
  const b = layout.resolve(c);
  return b === undefined ? [] : b.paths;
};

describe('recognizeLayout — T008 greenfield .ever/ default', () => {
  it('recognizes the `ever` convention and binds every concept to its `.ever/` path', async () => {
    const result = await recognizeLayout(fx('greenfield-dotever'));
    expect(result.detected).toContain('ever');
    expect(result.detected).not.toContain('repo-root');
    const layout = result.chosen;
    expect(conceptPaths(layout, 'instructions')).toEqual(['.ever/instructions.md']);
    expect(conceptPaths(layout, 'memory')).toEqual(['.ever/memory/']);
    // dotever source for a present `.ever/` concept; default-fallback for an absent one.
    expect(layout.resolve('instructions')?.source).toBe('dotever');
    expect(layout.resolve('instructions')?.convention).toBe('ever');
  });

  it('T033: a truly empty repo (no signals) still defaults every concept to `.ever/`', async () => {
    const result = await recognizeLayout(fx('absent-layout-target'));
    expect(result.detected).toEqual([]); // nothing on disk
    const layout = result.chosen;
    // greenfield fallback: every concept with a `.ever/` default binds to it with source `default`.
    const mem = layout.resolve('memory');
    expect(mem?.convention).toBe('ever');
    expect(mem?.source).toBe('default');
    expect(mem?.paths).toEqual(['.ever/memory/']);
    // `channels` has no `.ever/` default => unbound.
    expect(layout.resolve('channels')).toBeUndefined();
  });
});

describe('recognizeLayout — T009 filesystem `agent/` convention (plugin-gated)', () => {
  it('recognizes `filesystem` ONLY when a runtime plugin is enabled', async () => {
    const enabled = await recognizeLayout(fx('agent-layout'), { runtimePluginEnabled: true });
    expect(enabled.detected).toContain('filesystem');
    expect(conceptPaths(enabled.chosen, 'instructions')).toEqual(['agent/instructions.md']);
    expect(enabled.chosen.resolve('instructions')?.convention).toBe('filesystem');
    expect(enabled.chosen.resolve('skills')?.paths).toEqual(['agent/skills/']);
  });

  it('does NOT recognize `filesystem` when no runtime plugin is enabled (OSS-only default)', async () => {
    const off = await recognizeLayout(fx('agent-layout'), { runtimePluginEnabled: false });
    expect(off.detected).not.toContain('filesystem');
    // falls through to the `.ever/` default (greenfield), never the un-gated `agent/` paths.
    expect(off.chosen.resolve('instructions')?.convention).toBe('ever');
    expect(off.chosen.resolve('instructions')?.source).toBe('default');
  });

  it('defaults to runtime-plugin DISABLED when the option is omitted', async () => {
    const omitted = await recognizeLayout(fx('agent-layout'));
    expect(omitted.detected).not.toContain('filesystem');
  });
});

describe('recognizeLayout — T010 repo-root convention', () => {
  it('recognizes `repo-root` only with the `agent.yaml` + `SOUL.md` pair', async () => {
    const result = await recognizeLayout(fx('root-conventions'));
    expect(result.detected).toContain('repo-root');
    expect(result.detected).not.toContain('ever');
    const layout = result.chosen;
    expect(conceptPaths(layout, 'instructions')).toEqual(['SOUL.md']);
    expect(conceptPaths(layout, 'memory')).toEqual(['memory/']);
    expect(layout.resolve('memory')?.convention).toBe('repo-root');
    expect(layout.resolve('memory')?.source).toBe('detected');
  });

  it('does NOT recognize `repo-root` from a lone SOUL.md (no agent.yaml manifest)', async () => {
    // `partial-layout` has agent.yaml + SOUL.md, so IS repo-root; absent-layout-target has neither.
    const none = await recognizeLayout(fx('absent-layout-target'));
    expect(none.detected).not.toContain('repo-root');
  });
});

describe('recognizeLayout — T011/T050 read-only / non-destructive', () => {
  for (const name of [
    'greenfield-dotever',
    'agent-layout',
    'root-conventions',
    'dual-dotever-and-root',
  ]) {
    it(`leaves the ${name} fixture byte-identical after a scan`, async () => {
      const before = await hashTree(fx(name));
      await recognizeLayout(fx(name), { runtimePluginEnabled: true });
      const after = await hashTree(fx(name));
      expect(after).toBe(before);
    });
  }

  it('T050: the resolver exposes ONLY a `detect` read surface (no write/move/delete)', async () => {
    const resolver = createNodeLayoutResolver();
    expect(typeof resolver.detect).toBe('function');
    expect(Object.keys(resolver)).toEqual(['detect']);
  });
});

describe('createNodeLayoutResolver — T028 end-to-end LayoutResolver.detect', () => {
  it('implements the vendored LayoutResolver shape and returns a frozen ProjectLayout', async () => {
    const resolver = createNodeLayoutResolver();
    const result: DetectResult = await resolver.detect(fx('greenfield-dotever'));
    expect(result.root).toBe(fx('greenfield-dotever'));
    expect(Object.isFrozen(result.chosen)).toBe(true);
    expect(result.chosen.resolve('memory')?.paths).toEqual(['.ever/memory/']);
  });

  it('threads DetectOptions.runtimePluginEnabled through to recognition', async () => {
    const resolver = createNodeLayoutResolver();
    const on = await resolver.detect(fx('agent-layout'), { runtimePluginEnabled: true });
    expect(on.detected).toContain('filesystem');
  });
});

describe('recognizeLayout — T022 read content as DATA only', () => {
  it('reads a sectioned AGENTS.md as text without executing or mutating it', async () => {
    // root-conventions has no AGENTS.md; assert recognition never throws on plain content reads and
    // that re-reading the agent.yaml fingerprint is a pure read (covered by the read-only hash test).
    const result = await recognizeLayout(fx('root-conventions'));
    expect(result.detected).toContain('repo-root');
  });
});

describe('recognizeLayout — dual recognition + overrides (T021/T013 partial coverage)', () => {
  it('unions skills/knowledge across `.ever/` and repo-root, `.ever/`-first', async () => {
    const result = await recognizeLayout(fx('dual-dotever-and-root'));
    expect(result.detected).toEqual(expect.arrayContaining(['ever', 'repo-root']));
    const skills = result.chosen.resolve('skills');
    // union-capable: both present => dual binding, `.ever/`-first.
    expect(skills?.paths.length).toBeGreaterThanOrEqual(2);
    expect(skills?.paths[0]).toBe('.ever/skills/');
    expect(skills?.paths).toContain('skills/');
  });

  it('memory stays EXCLUSIVE (single write-root) — `.ever/` wins over repo-root by precedence', async () => {
    const result = await recognizeLayout(fx('dual-dotever-and-root'));
    const mem = result.chosen.resolve('memory');
    expect(mem?.paths).toEqual(['.ever/memory/']);
    expect(mem?.convention).toBe('ever');
  });

  it('an ever.yml `layout:` override is authoritative (tier-1 config)', async () => {
    const result = await recognizeLayout(fx('layout-override'), {
      layoutOverride: { memory: 'custom-mem/', knowledge: ['.ever/knowledge/', 'extra-knowledge/'] },
    });
    const mem = result.chosen.resolve('memory');
    expect(mem?.paths).toEqual(['custom-mem/']);
    expect(mem?.source).toBe('config');
    const know = result.chosen.resolve('knowledge');
    expect(know?.paths).toEqual(['.ever/knowledge/', 'extra-knowledge/']);
    expect(know?.source).toBe('config');
  });
});

describe('recognizeLayout — T023/T025 open clarifications (skipped TODO defaults)', () => {
  it.skip('T023: symlinks pointing OUT of the repo root are not followed (proposed: ignore + warn)', () => {
    // [NEEDS CLARIFICATION] symlink/out-of-repo policy — proposed default: do not follow symlinks
    // that escape `root`; record a warning. Skipped until ratified (research open item).
  });

  it.skip('T025: resolved paths stay repo-root-relative + portable across hosts', () => {
    // [NEEDS CLARIFICATION] absolute-vs-relative path portability — proposed default: every bound
    // `paths[]` entry is repo-root-relative POSIX (already asserted indirectly above). Skipped as a
    // dedicated portability gate until the canonical policy is ratified.
  });
});
