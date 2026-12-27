/**
 * E2E: the INJECTED skill-registry `fetcher` seam (the realized `TODO(M2)`).
 *
 * `installSkill` ships creds-free with NO fetcher → the SKILL.md carries the level-1 front-matter +
 * the disclosure STUB and `bodyPending` stays `true` (the default, asserted in install.test.ts and
 * re-asserted here). When a {@link SkillFetcher} is injected, the installer pulls the skill's
 * disclosure level-2 body + level-3 bundled files and writes them to disk, flipping
 * `bodyPending=false`.
 *
 * This drives the seam against a LOCAL fake skill-registry HTTP server (`node:http`) — no creds, no
 * network egress. The fetcher uses the global `fetch()` (Node ≥18) to GET the registry, and the
 * install writes through a REAL Node-FS sink into an OS temp dir, so we assert the body + bundled
 * file genuinely land on DISK (not just an in-memory map).
 */
import { afterAll, beforeAll, afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { installSkill, SKILLS_ROOT, SKILL_FILE } from '../src/install.js';
import type {
  SkillFileSink,
  SkillFetcher,
  FetchedSkillBody,
} from '../src/install.js';
import type { SkillCatalogEntry } from '../src/skills-catalog.js';

/* ── A REAL Node-FS sink (so writes truly land on disk) ──────────────────────────────────────── */
function nodeSink(root: string): SkillFileSink {
  return {
    resolve: (...segments) => path.resolve(root, ...segments),
    exists: async (p) => {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    },
    mkdir: async (p) => {
      await fs.mkdir(p, { recursive: true });
    },
    writeFile: async (p, contents) => {
      await fs.writeFile(p, contents, 'utf8');
    },
  };
}

/* ── A LOCAL fake skill-registry HTTP server: GET /skills/<name> → { body, files } ──────────────
 * Mirrors what a real Ever Zero registry returns for disclosure levels 2 + 3. Tiny payloads (cost-free,
 * local). 404 for an unknown skill so we can exercise the registry-MISS degrade-to-stub path. */
const LEVEL2_BODY = [
  '# query-postgres',
  '',
  'Build a parameterized, read-only SQL query from the natural-language need, run it through the',
  'wired data source, and shape the rows for the structured Output. **Never** mutates.',
  '',
  '## Steps',
  '1. Read the schema (see `references/schema.md`).',
  '2. Draft parameterized SQL — never interpolate untrusted input.',
  '3. Run it and map the rows to the Output shape.',
].join('\n');

const LEVEL3_FILE = [
  '# Schema reference',
  '',
  'Disclosure level 3 — read on demand, never loaded into the prompt up front.',
  '',
  '- `users(id, email, created_at)`',
  '- `orders(id, user_id, total_cents)`',
].join('\n');

const REGISTRY: Record<string, FetchedSkillBody> = {
  'query-postgres': {
    body: LEVEL2_BODY,
    files: [{ path: 'references/schema.md', contents: LEVEL3_FILE, kind: 'reference' }],
  },
};

let server: Server;
let baseUrl = '';
const tmpDirs: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const m = /^\/skills\/([a-z0-9-]+)$/.exec(req.url ?? '');
    const payload = m ? REGISTRY[m[1]!] : undefined;
    if (!payload) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'unknown skill' }));
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function tmpSite(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-catalog-fetch-'));
  tmpDirs.push(dir);
  return dir;
}

/** The injected fetcher: GETs the LOCAL fake registry via global `fetch()` (no creds). */
function httpFetcher(): SkillFetcher {
  return {
    fetch: async (entry: SkillCatalogEntry): Promise<FetchedSkillBody | null> => {
      const r = await fetch(`${baseUrl}/skills/${entry.name}`);
      if (!r.ok) return null; // registry MISS → installer degrades to the stub
      return (await r.json()) as FetchedSkillBody;
    },
  };
}

describe('installSkill — injected registry fetcher pulls levels 2 + 3 onto disk (E2E)', () => {
  afterEach(() => {
    /* temp dirs cleaned up in afterAll */
  });

  it('writes the REAL level-2 body + level-3 bundled file and flips bodyPending=false', async () => {
    const site = await tmpSite();
    const res = await installSkill('query-postgres', nodeSink(site), { fetcher: httpFetcher() });

    expect(res.status).toBe('installed');
    expect(res.bodyPending).toBe(false); // ← the realized TODO(M2): real body pulled
    expect(res.bundledFiles).toEqual(['references/schema.md']);

    // SKILL.md on disk: level-1 front-matter + the REAL level-2 body (no disclosure stub).
    const skillMd = await fs.readFile(
      path.join(site, SKILLS_ROOT, 'query-postgres', SKILL_FILE),
      'utf8',
    );
    expect(skillMd.startsWith('---\n')).toBe(true);
    expect(skillMd).toContain('name: query-postgres');
    expect(skillMd).toContain('Build a parameterized, read-only SQL query');
    expect(skillMd).not.toContain('TODO(M2)'); // the stub is GONE
    expect(skillMd).not.toContain('this body is a stub');

    // level-3 bundled file landed under the skill folder.
    const ref = await fs.readFile(
      path.join(site, SKILLS_ROOT, 'query-postgres', 'references', 'schema.md'),
      'utf8',
    );
    expect(ref).toBe(LEVEL3_FILE);
  });

  it('DEFAULT stays green: NO fetcher → stub body, bodyPending=true, no bundled files', async () => {
    const site = await tmpSite();
    const res = await installSkill('query-postgres', nodeSink(site));

    expect(res.status).toBe('installed');
    expect(res.bodyPending).toBe(true); // unchanged creds-free default
    expect(res.bundledFiles).toEqual([]);

    const skillMd = await fs.readFile(
      path.join(site, SKILLS_ROOT, 'query-postgres', SKILL_FILE),
      'utf8',
    );
    expect(skillMd).toContain('TODO(M2)'); // the stub is present
    // no references/ dir was created
    await expect(
      fs.access(path.join(site, SKILLS_ROOT, 'query-postgres', 'references')),
    ).rejects.toBeTruthy();
  });

  it('a registry MISS (404 → fetcher returns null) degrades to the stub, never throws', async () => {
    const site = await tmpSite();
    // seo-audit is a real catalog row, but the fake registry only serves query-postgres → 404.
    const res = await installSkill('seo-audit', nodeSink(site), { fetcher: httpFetcher() });

    expect(res.status).toBe('installed');
    expect(res.bodyPending).toBe(true); // degraded to the historical stub
    expect(res.bundledFiles).toEqual([]);

    const skillMd = await fs.readFile(
      path.join(site, SKILLS_ROOT, 'seo-audit', SKILL_FILE),
      'utf8',
    );
    expect(skillMd).toContain('TODO(M2)');
  });

  it('dryRun + fetcher: reports bodyPending=false but writes NOTHING to disk', async () => {
    const site = await tmpSite();
    const res = await installSkill('query-postgres', nodeSink(site), {
      fetcher: httpFetcher(),
      dryRun: true,
    });

    expect(res.dryRun).toBe(true);
    expect(res.bodyPending).toBe(false); // the would-be outcome
    expect(res.bundledFiles).toEqual(['references/schema.md']);
    // nothing landed on disk
    await expect(
      fs.access(path.join(site, SKILLS_ROOT, 'query-postgres')),
    ).rejects.toBeTruthy();
  });

  it('rejects a path-escaping bundled file from a hostile registry (no write outside the folder)', async () => {
    const site = await tmpSite();
    const hostile: SkillFetcher = {
      fetch: async () => ({
        body: '# pwned\n\nbody',
        files: [{ path: '../../escape.md', contents: 'nope' }],
      }),
    };
    await expect(
      installSkill('query-postgres', nodeSink(site), { fetcher: hostile }),
    ).rejects.toThrow(/invalid/);
    // the escape target was never written
    await expect(fs.access(path.join(site, '..', 'escape.md'))).rejects.toBeTruthy();
  });
});
