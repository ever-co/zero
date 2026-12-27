/**
 * The install helper `0 add <skill>` calls (§72.8 R1–R3) — pull a skill into `.ever/skills/`.
 */
import { describe, it, expect } from 'vitest';

import {
  installSkill,
  planSkillInstall,
  renderSkillMarkdown,
  isCatalogSkill,
  UnknownSkillError,
  SKILLS_ROOT,
  SKILL_FILE,
} from '../src/install.js';
import type { SkillFileSink } from '../src/install.js';
import { findSkill } from '../src/skills-catalog.js';
import { validateSkillManifest } from '@ever-zero/core';

/** An in-memory {@link SkillFileSink} so tests assert on writes without touching disk. */
function memorySink(root = '/site') {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const sink: SkillFileSink = {
    resolve: (...segs) => [root, ...segs].join('/'),
    exists: async (p) => files.has(p) || dirs.has(p),
    mkdir: async (p) => {
      dirs.add(p);
    },
    writeFile: async (p, c) => {
      files.set(p, c);
    },
  };
  return { sink, files, dirs };
}

describe('install helper — planSkillInstall (pure plan)', () => {
  it('R1: targets .ever/skills/<name>/SKILL.md and renders the level-1 front-matter', () => {
    const { sink } = memorySink();
    const plan = planSkillInstall('query-postgres', sink);
    expect(plan.path).toBe(`/site/${SKILLS_ROOT}/query-postgres/${SKILL_FILE}`);
    expect(plan.manifest).toEqual({
      name: 'query-postgres',
      description: findSkill('query-postgres')!.description,
    });
    expect(plan.markdown).toContain('name: query-postgres');
  });

  it('honors a custom siteRoot', () => {
    const { sink } = memorySink();
    const plan = planSkillInstall('seo-audit', sink, { siteRoot: 'apps/web' });
    expect(plan.path).toBe(`/site/apps/web/${SKILLS_ROOT}/seo-audit/${SKILL_FILE}`);
  });

  it('throws UnknownSkillError for a non-catalog name (fails loud, writes nothing)', () => {
    const { sink } = memorySink();
    expect(() => planSkillInstall('not-a-skill', sink)).toThrow(UnknownSkillError);
  });
});

describe('install helper — renderSkillMarkdown is a valid Agent-Skills artifact (NFR-008)', () => {
  it('emits parseable open-format front-matter whose manifest validates (FR-004)', () => {
    const entry = findSkill('i18n-content')!;
    const md = renderSkillMarkdown(entry);
    // front-matter block present, name + description carried verbatim (R1)
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain(`name: ${entry.name}`);
    // the description scalar is JSON-quoted so ':' / quotes are safe
    expect(md).toContain(`description: ${JSON.stringify(entry.description)}`);
    // the level-1 manifest reconstructed from the row validates against the open standard
    const v = validateSkillManifest({ name: entry.name, description: entry.description });
    expect(v.ok).toBe(true);
  });

  it('marks the level-2/3 body as the TODO(M2) registry-fetch seam', () => {
    const md = renderSkillMarkdown(findSkill('query-postgres')!);
    expect(md).toContain('TODO(M2)');
    expect(md).toContain('registry');
  });
});

describe('install helper — installSkill writes the skill (REAL) and is idempotent', () => {
  it('R2/R3: writes a FACT under .ever/skills/ and reports installed', async () => {
    const { sink, files, dirs } = memorySink();
    const res = await installSkill('query-postgres', sink);
    expect(res.status).toBe('installed');
    expect(res.name).toBe('query-postgres');
    expect(res.bodyPending).toBe(true); // levels 2/3 still the registry seam
    const path = `/site/${SKILLS_ROOT}/query-postgres/${SKILL_FILE}`;
    expect(files.get(path)).toContain('name: query-postgres');
    expect(dirs.has(`/site/${SKILLS_ROOT}/query-postgres`)).toBe(true);
    // R2/I2: only the SKILL.md fact is written — no baked code / extra files
    expect([...files.keys()]).toEqual([path]);
  });

  it('is idempotent: a second install skips with status "exists"', async () => {
    const { sink, files } = memorySink();
    await installSkill('seo-audit', sink);
    const before = new Map(files);
    const res = await installSkill('seo-audit', sink);
    expect(res.status).toBe('exists');
    expect(files).toEqual(before); // unchanged
  });

  it('force overwrites an existing skill with status "updated"', async () => {
    const { sink } = memorySink();
    await installSkill('seo-audit', sink);
    const res = await installSkill('seo-audit', sink, { force: true });
    expect(res.status).toBe('updated');
  });

  it('rejects an unknown skill before any write', async () => {
    const { sink, files } = memorySink();
    await expect(installSkill('nope', sink)).rejects.toBeInstanceOf(UnknownSkillError);
    expect(files.size).toBe(0);
  });
});

describe('install helper — isCatalogSkill routes 0 add (skill vs plugin)', () => {
  it('recognizes catalogued skills and rejects plugin names', () => {
    expect(isCatalogSkill('query-postgres')).toBe(true);
    expect(isCatalogSkill('posthog-setup')).toBe(true);
    expect(isCatalogSkill('ui')).toBe(false); // a plugin, not a skill
    expect(isCatalogSkill('rest')).toBe(false);
  });
});

describe('install helper — plan robustness + input validation', () => {
  it('exposes a sink-resolved dir alongside the SKILL.md path', () => {
    const { sink } = memorySink();
    const plan = planSkillInstall('query-postgres', sink);
    expect(plan.dir).toBe(`/site/${SKILLS_ROOT}/query-postgres`);
    expect(plan.path).toBe(`${plan.dir}/${SKILL_FILE}`);
  });

  it('the dir honors a custom siteRoot too', () => {
    const { sink } = memorySink();
    const plan = planSkillInstall('seo-audit', sink, { siteRoot: 'apps/web' });
    expect(plan.dir).toBe(`/site/apps/web/${SKILLS_ROOT}/seo-audit`);
  });

  it('rejects an empty / blank skill name with UnknownSkillError (no IO)', () => {
    const { sink } = memorySink();
    expect(() => planSkillInstall('', sink)).toThrow(UnknownSkillError);
    expect(() => planSkillInstall('   ', sink)).toThrow(UnknownSkillError);
  });

  it('mkdir uses the resolved dir (no string-slicing); works under a non-"/" path convention', async () => {
    // a sink that joins with "\\" — the old slice(SKILL_FILE.length+1) would have mis-stripped.
    const files = new Map<string, string>();
    const dirs = new Set<string>();
    const sink: SkillFileSink = {
      resolve: (...segs) => ['C:', ...segs].join('\\'),
      exists: async (p) => files.has(p) || dirs.has(p),
      mkdir: async (p) => {
        dirs.add(p);
      },
      writeFile: async (p, c) => {
        files.set(p, c);
      },
    };
    const res = await installSkill('query-postgres', sink);
    expect(res.status).toBe('installed');
    expect(dirs.has(`C:\\${SKILLS_ROOT}\\query-postgres`)).toBe(true);
    expect(files.has(`C:\\${SKILLS_ROOT}\\query-postgres\\${SKILL_FILE}`)).toBe(true);
  });
});

describe('install helper — dryRun previews without writing', () => {
  it('reports the would-be status but performs no IO', async () => {
    const { sink, files, dirs } = memorySink();
    const res = await installSkill('query-postgres', sink, { dryRun: true });
    expect(res.status).toBe('installed');
    expect(res.dryRun).toBe(true);
    expect(res.bodyPending).toBe(true);
    expect(files.size).toBe(0); // nothing written
    expect(dirs.size).toBe(0);
  });

  it('a real install defaults dryRun=false', async () => {
    const { sink } = memorySink();
    const res = await installSkill('query-postgres', sink);
    expect(res.dryRun).toBe(false);
  });

  it('dryRun reports "exists" for an already-installed skill, still no write', async () => {
    const { sink, files } = memorySink();
    await installSkill('seo-audit', sink);
    const snapshot = new Map(files);
    const res = await installSkill('seo-audit', sink, { dryRun: true });
    expect(res.status).toBe('exists');
    expect(res.dryRun).toBe(true);
    expect(files).toEqual(snapshot); // unchanged
  });
});

describe('install helper — renderSkillMarkdown options', () => {
  it('defaults to LF and is byte-identical to the no-options call', () => {
    const entry = findSkill('query-postgres')!;
    expect(renderSkillMarkdown(entry, {})).toBe(renderSkillMarkdown(entry));
    expect(renderSkillMarkdown(entry)).toContain('\n');
    expect(renderSkillMarkdown(entry)).not.toContain('\r\n');
  });

  it('can emit CRLF on request without changing content', () => {
    const entry = findSkill('seo-audit')!;
    const crlf = renderSkillMarkdown(entry, { eol: '\r\n' });
    expect(crlf).toContain('\r\n');
    // same logical lines, just re-joined
    expect(crlf.split('\r\n')).toEqual(renderSkillMarkdown(entry).split('\n'));
  });
});
