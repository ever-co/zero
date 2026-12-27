/**
 * 051 "Ever Zero Secrets" page projection (T017; FR-015, NFR-002):
 *  • provider switcher + masked key-value list + the SecretMeta table + the value-free
 *    SecretDescriptor form render from value-free inputs;
 *  • NO secret value can appear in the rendered IR — every key-value row is `masked: true` and its
 *    `value` is ALREADY the redacted placeholder (048 FR-014);
 *  • the page uses ONLY 048-added (`nav`/`table`/`key-value`) + pre-existing base kinds — no kind
 *    is invented or redefined (walked against the CATALOG).
 */

import { describe, expect, it } from 'vitest';

import {
  renderSecrets,
  providerSwitcherSection,
  maskedSecretsKeyValue,
  secretsTable,
  descriptorFormSection,
  SECRETS_ROUTE,
  SECRETS_TITLE,
} from '../src/render/render-secrets.js';
import type { SecretsBackendInfo } from '../src/render/render-secrets.js';
import { isNodeKind, walkNodes, MASKED_VALUE_PLACEHOLDER } from '../src/render/kit/catalog.js';
import type { DashboardNode, KeyValueNode, SectionNode, TableNode } from '../src/render/kit/catalog.js';
import type { RenderedView } from '../src/render/render-dashboard.js';

const metas = [
  { name: 'DATABASE_URL', updatedAt: '2026-07-01T00:00:00Z' },
  { name: 'AI_GATEWAY_API_KEY', scope: { project: 'acme', environment: 'production' } },
];
const descriptors = [
  { name: 'GITHUB_TOKEN', label: 'GitHub token', group: 'git', help: 'a fine-grained PAT' },
  { name: 'OPTIONAL_KEY', optional: true },
];
const everBackend: SecretsBackendInfo = { source: 'plugin', selected: 'ever', canList: true };

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

describe('the populated projection (FR-015)', () => {
  const view = renderSecrets(metas, descriptors, everBackend);

  it('renders the stable route, title, cached tier and the four regions', () => {
    expect(view.route).toBe(SECRETS_ROUTE);
    expect(view.title).toBe(SECRETS_TITLE);
    expect(findKind<SectionNode>(view, 'section').length).toBeGreaterThanOrEqual(2); // switcher + form
    expect(findKind<KeyValueNode>(view, 'key-value')).toHaveLength(1);
    expect(findKind<TableNode>(view, 'table')).toHaveLength(1);
  });

  it('the provider switcher offers the documented selections and badges the active backend', () => {
    const switcher = providerSwitcherSection(everBackend);
    const labels = switcher.body
      .filter((n) => n.kind === 'action')
      .map((n) => (n as { label: string }).label);
    expect(labels.some((l) => l.includes('Ever Zero Secrets'))).toBe(true);
    expect(labels.some((l) => l.includes('GitHub'))).toBe(true);
    expect(labels.some((l) => l.includes('Doppler'))).toBe(true);
    const badge = switcher.body.find((n) => n.kind === 'badge') as { text: string; tone: string };
    expect(badge.text).toContain('ever');
    expect(badge.tone).toBe('ok');
  });

  it('every key-value row is masked and carries ONLY the placeholder — never a value (NFR-002)', () => {
    const [kv] = findKind<KeyValueNode>(view, 'key-value');
    expect(kv!.rows).toHaveLength(2);
    for (const row of kv!.rows) {
      expect(row.masked).toBe(true);
      expect(row.value).toBe(MASKED_VALUE_PLACEHOLDER);
    }
  });

  it('the table lists SecretMeta (name/updatedAt/scope) — value-free by construction', () => {
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([
      { name: 'DATABASE_URL', updatedAt: '2026-07-01T00:00:00Z', scope: '—' },
      { name: 'AI_GATEWAY_API_KEY', updatedAt: '—', scope: 'acme / production' },
    ]);
  });

  it('the descriptor form renders label/required/group/help WITHOUT a value (FR-008)', () => {
    const form = descriptorFormSection(descriptors);
    const serialized = JSON.stringify(form);
    expect(serialized).toContain('GitHub token');
    expect(serialized).toContain('a fine-grained PAT');
    expect(serialized).toContain('optional');
    expect(serialized).not.toContain('value":"sk-'); // no secret-shaped value anywhere
  });

  it('a secret VALUE physically cannot appear: the projection takes no value input', () => {
    // Serialize the whole IR — none of the "values" a caller might hold appear anywhere.
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('postgres://');
    expect(serialized).not.toContain('sk-');
    expect(serialized).toContain(MASKED_VALUE_PLACEHOLDER);
  });
});

describe('kind discipline (FR-015 — no invented/redefined kind)', () => {
  it('every node kind in the populated AND empty renders is a registered catalog kind', () => {
    const views = [
      renderSecrets(metas, descriptors, everBackend),
      renderSecrets([], [], { source: 'unbound', canList: false }),
    ];
    for (const view of views) {
      walkNodes(view.nodes, (n) => {
        expect(isNodeKind(n.kind)).toBe(true);
      });
    }
  });

  it('helpers emit exactly the shared 048 kinds: key-value / table / section+badge+action', () => {
    expect(maskedSecretsKeyValue(metas).kind).toBe('key-value');
    expect(secretsTable(metas, 'empty').kind).toBe('table');
    expect(providerSwitcherSection(everBackend).kind).toBe('section');
  });
});
