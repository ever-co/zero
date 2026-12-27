/**
 * 054-server-sandbox-providers — the sandbox backend IS a census row (FR-017; 053
 * FR-001/FR-002/FR-004; §73.2).
 *
 * `@ever-zero/plugin-sandbox-agentos` ships the 053 manifest-enrichment fields (`category 'sandbox'`,
 * `kind 'provider'`, `selectionKey 'sandbox'`, `provides ['ever.sandbox']`, least-privilege
 * `needs: {}` in the self-hosted default) — so `describeProjectPlugins` enumerates it from the
 * STATIC manifest alone (no plugin execution), `enabled` derives from the `sandbox: agentos`
 * selection (bare-string AND object form), and the 053 dashboard/SaaS surface renders it.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  describeProjectPluginsSync,
  readEverYmlSync,
  selectionFromDoc,
} from '../src/index.js';

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Materialize a project whose node_modules carries the REAL agentos manifest shape (no module exec). */
function makeProject(everYml: string): string {
  const root = mkdtempSync(join(tmpdir(), 'ever-054-census-'));
  tempDirs.push(root);
  writeFileSync(join(root, 'ever.yml'), everYml);
  const pkgDir = join(root, 'node_modules', '@ever-zero', 'plugin-sandbox-agentos');
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: '@ever-zero/plugin-sandbox-agentos',
      version: '0.0.0-fixture',
      type: 'module',
      main: './index.js',
      ever: {
        name: '@ever-zero/plugin-sandbox-agentos',
        provides: ['ever.sandbox'],
        category: 'sandbox',
        kind: 'provider',
        selectionKey: 'sandbox',
        needs: {},
      },
    }),
  );
  // A module that THROWS on import — the census must never execute it (§73.2, 053 I1).
  writeFileSync(join(pkgDir, 'index.js'), "throw new Error('census must not import me');");
  return root;
}

const SELF_HOSTED_YML = `plugins:\n  - "@ever-zero/plugin-sandbox-agentos"\nsandbox: agentos\n`;
const MANAGED_YML = `plugins:\n  - "@ever-zero/plugin-sandbox-agentos"\nsandbox:\n  provider: agentos\n  config:\n    host: agentos.example-managed-host.dev\n  tokenName: AGENTOS_TOKEN\n`;

describe('the agentos sandbox plugin as a 053 census row (054 FR-017)', () => {
  it('is enumerated from the STATIC manifest with the enrichment fields — no execution', () => {
    const root = makeProject(SELF_HOSTED_YML);
    const selection = selectionFromDoc(readEverYmlSync(root));
    const plugins = describeProjectPluginsSync({ root, selection });
    const row = plugins.find((p) => p.name === '@ever-zero/plugin-sandbox-agentos');
    expect(row).toBeDefined();
    expect(row!.category).toBe('sandbox');
    expect(row!.kind).toBe('provider');
    expect(row!.selectionKey).toBe('sandbox');
    // Self-hosted default: least-privilege NOTHING — no net, no secrets (NFR-002/NFR-003).
    expect(row!.needs.network).toEqual([]);
    expect(row!.needs.secrets).toEqual([]);
  });

  it('`sandbox: agentos` (bare string) makes it the SELECTED winner of the sandbox layer', () => {
    const root = makeProject(SELF_HOSTED_YML);
    const selection = selectionFromDoc(readEverYmlSync(root));
    expect(selection.selectedFor('sandbox')).toBe('agentos');
    const plugins = describeProjectPluginsSync({ root, selection });
    const row = plugins.find((p) => p.name === '@ever-zero/plugin-sandbox-agentos')!;
    expect(row.enabled).toBe(true);
    expect(row.selectedForLayers).toContain('sandbox');
  });

  it('the managed OBJECT form (`sandbox: { provider: agentos, … }`) selects the same winner', () => {
    const root = makeProject(MANAGED_YML);
    const doc = readEverYmlSync(root);
    const selection = selectionFromDoc(doc);
    expect(selection.selectedFor('sandbox')).toBe('agentos');
    const plugins = describeProjectPluginsSync({ root, selection });
    const row = plugins.find((p) => p.name === '@ever-zero/plugin-sandbox-agentos')!;
    expect(row.enabled).toBe(true);
    // The by-name token reference never surfaces a value through the census (NFR-002).
    expect(JSON.stringify(row)).not.toContain('tok-');
  });
});
