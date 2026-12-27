/**
 * 052-domains FR-008 — the registry-mirror WIRING that was implemented + tested but never engaged by
 * a shipped runtime path (the audit gap). Two legs:
 *
 *   1. `withDefaultProviderBindings(root, undefined, { workspace })` DEFAULT-binds `ever.domains` to a
 *      mirror-wired provider in WORKSPACE mode (and OMITS that default in single-project / cwd mode) —
 *      so `0 ui ./workspace` serves a Domains page whose provider engages the registry mirror.
 *   2. driving that mirror-wired default provider through the real add → verify → attach flow (over a
 *      programmable DNS resolver so verify is deterministic and creds-free) lands the verified NAME in
 *      the project's `projects/<id>.yml` `deploy.domains` as a reviewable Git diff — the `git diff`
 *      the quickstart §4 claims. Before the fix the shipped provider was constructed WITHOUT
 *      `workspace`, so the diff never landed.
 */

import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

import { withDefaultProviderBindings } from '../src/command/ui-command.js';
import { createDefaultDomainsProvider } from '../src/surface/default-domains-provider.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { DnsResolver } from '@ever-zero/core';

let root: string;
let ws: ResolvedWorkspace;

/** Seed a minimal ever-workspace on disk with one project entry, and its ResolvedWorkspace shape. */
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ever-domains-mirror-'));
  const projectsDir = join(root, 'projects');
  await mkdir(projectsDir, { recursive: true });
  await writeFile(join(root, 'ever.yml'), 'plugins: []\n', 'utf8');
  await writeFile(
    join(projectsDir, 'acme-careers.yml'),
    'name: acme-careers\ndataRepo:\n  host: github\n  owner: acme\n  repo: acme-careers\n',
    'utf8',
  );
  ws = { root, configPath: join(root, 'ever.yml'), projectsDir, stateDir: join(root, '.ever') };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A tiny programmable DNS fake: publish the exact TXT record the provider minted so verify matches. */
function fakeResolver(): DnsResolver & { publishTxt(name: string, value: string): void } {
  const txt = new Map<string, string[]>();
  return {
    publishTxt(name: string, value: string): void {
      txt.set(name, [value]);
    },
    async resolveTxt(name: string): Promise<readonly string[]> {
      return txt.get(name) ?? [];
    },
    async resolveCname(): Promise<string | null> {
      return null;
    },
  };
}

describe('withDefaultProviderBindings — the ever.domains default engages the mirror in workspace mode', () => {
  it('WORKSPACE mode ⇒ an `ever.domains` default binding is present (mirror-wired)', () => {
    const bindings = withDefaultProviderBindings(root, undefined, { workspace: ws }) as Record<
      string,
      unknown
    >;
    expect(bindings['ever.domains']).toBeDefined();
    expect(bindings['ever.deployments']).toBeDefined();
  });

  it('single-project / cwd mode (no workspace) ⇒ NO `ever.domains` default (byte-identical to before)', () => {
    const bindings = withDefaultProviderBindings(root, undefined) as Record<string, unknown>;
    expect('ever.domains' in bindings).toBe(false);
    expect(bindings['ever.deployments']).toBeDefined();
  });

  it('a host-supplied `ever.domains` binding still WINS over the mirror default (Principle 8)', () => {
    const hosted = { list: async () => [] };
    const bindings = withDefaultProviderBindings(root, { 'ever.domains': hosted }, {
      workspace: ws,
    }) as Record<string, unknown>;
    expect(bindings['ever.domains']).toBe(hosted);
  });
});

describe('the mirror-wired default provider lands the verified name in the project entry (FR-008, quickstart §4)', () => {
  it('add → verify → attach writes `deploy.domains` into projects/acme-careers.yml (the git diff)', async () => {
    const resolver = fakeResolver();
    // The SAME provider `withDefaultProviderBindings` binds in workspace mode — constructed here with
    // the programmable resolver so verify is deterministic (creds-free), wiring `{ file, workspace }`.
    const provider = createDefaultDomainsProvider({
      file: join(root, '.ever', 'domains.json'),
      workspace: ws,
      dnsResolver: resolver,
    });

    const added = await provider.add('careers.acme.com', { method: 'dns-txt' });
    expect(added.status).toBe('pending');
    // Publish the EXACT challenge the provider minted (the user "adding the DNS record").
    resolver.publishTxt(added.challenge.recordName, added.challenge.recordValue);

    const verified = await provider.verify('careers.acme.com');
    expect(verified.status).toBe('verified');

    await provider.attach('careers.acme.com', ['acme-careers']);

    // The registry mirror wrote the verified NAME into the project entry's deploy.domains (FR-008).
    const entry = parseYaml(
      await readFile(join(ws.projectsDir, 'acme-careers.yml'), 'utf8'),
    ) as { deploy?: { domains?: unknown } };
    expect(entry.deploy?.domains).toEqual(['careers.acme.com']);
  });

  it('add --method dns-cname mints a CNAME challenge (FR-002 — the CLI --method leg)', async () => {
    const provider = createDefaultDomainsProvider({
      file: join(root, '.ever', 'domains.json'),
      workspace: ws,
      dnsResolver: fakeResolver(),
    });
    const cname = await provider.add('cname.acme.com', { method: 'dns-cname' });
    expect(cname.challenge.method).toBe('dns-cname');
  });
});
