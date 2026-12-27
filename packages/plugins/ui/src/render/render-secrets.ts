/**
 * The "Ever Zero Secrets" page projection (051-secrets-providers, FR-015/FR-020/FR-021, NFR-002).
 *
 * Projects value-free secrets data — `SecretMeta[]` (names + non-secret metadata) and
 * `SecretDescriptor[]` (the declarative form model) — into a `RenderedView` using EXISTING kit
 * kinds ONLY (FR-015; no kind invented or redefined):
 *
 *   - the PROVIDER SWITCHER: a `section` of `badge` chips (the active backend + its provenance)
 *     plus inert `action` links to the documented `secrets.provider:` selections — a tone+text
 *     chip uses the existing `badge` kind (the real `status-badge` is a closed lifecycle enum);
 *   - a masked `key-value` list — every row `masked: true`, its `value` ALREADY the redacted
 *     placeholder, so the IR never transports a secret value (048 FR-014, Principle 9);
 *   - a `table` of `SecretMeta` (name, updatedAt, scope) with the HONEST EMPTY STATE
 *     `table.emptyText` when the resolved winner cannot `list` (FR-020, 048 FR-032);
 *   - the value-free `SecretDescriptor[]` form (`detail-list` rows: label/required/group/help).
 *
 * NEVER a value: the projection takes NO value input by construction — a caller physically cannot
 * paint a secret through it (NFR-002, invariant I7).
 */

import type { SecretsDescriptor as SecretDescriptor, SecretsMeta as SecretMeta } from '@ever-zero/plugin';

import type {
  BadgeNode,
  DashboardNode,
  KeyValueNode,
  SectionNode,
  TableNode,
} from './kit/catalog.js';
import { MASKED_VALUE_PLACEHOLDER } from './kit/catalog.js';
import { RenderTier } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';

/** The stable page route (Principle 11). */
export const SECRETS_ROUTE = '/secrets';

/** The page title / nav label ("Ever Zero Secrets", FR-015/FR-019). */
export const SECRETS_TITLE = 'Ever Zero Secrets';

/**
 * The honest empty state when the resolved winner cannot `list` or the ref is unbound
 * (FR-020, 048 FR-032). [NEEDS CLARIFICATION FR-020 — this exact copy is the shipped provisional
 * default, routed to Governance.]
 */
export const SECRETS_EMPTY_TEXT = 'no secrets backend configured — select a provider';

/** What the page knows about the ACTIVE backend — provenance only, never a credential. */
export interface SecretsBackendInfo {
  /** Where the winner came from: a plugin backend, the host option, or the env default. */
  readonly source: 'plugin' | 'options' | 'env-default' | 'unbound';
  /** The `secrets.provider:` selection value, when one was declared. */
  readonly selected?: string;
  /** Whether the winner can `list` (drives real-data vs the honest empty state, FR-020). */
  readonly canList: boolean;
}

/** The documented backend selections the switcher offers (contracts/secrets-backends.ts). */
const SWITCHER_CHOICES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'ever', label: 'Ever Zero Secrets (OSS default — sealed local store, full CRUD)' },
  { id: 'github', label: 'GitHub Actions Secrets (write-only)' },
  { id: 'doppler', label: 'Doppler (full CRUD)' },
];

/**
 * The PROVIDER SWITCHER affordance (FR-015): the active backend as a `badge` chip + one inert
 * `action` link per documented selection (stable routes, never inline script — Principle 6/11).
 */
export function providerSwitcherSection(backend: SecretsBackendInfo): SectionNode {
  const activeBadge: BadgeNode = {
    kind: 'badge',
    tone: backend.canList ? 'ok' : 'warn',
    text:
      backend.source === 'plugin'
        ? `active backend: ${backend.selected ?? 'plugin'}`
        : backend.source === 'unbound'
          ? 'no backend bound'
          : `active backend: ${backend.source}`,
  };
  return {
    kind: 'section',
    title: 'Secrets backend',
    description:
      'Exactly one backend wins per environment — select it in ever.yml (`secrets.provider: <id>`).',
    body: [
      activeBadge,
      ...SWITCHER_CHOICES.map(
        (c): DashboardNode => ({
          kind: 'action',
          label: `${backend.selected === c.id ? '● ' : ''}${c.label}`,
          route: `${SECRETS_ROUTE}/provider/${c.id}`,
        }),
      ),
    ],
  };
}

/** The masked key-value list: EVERY row masked, its value pre-redacted (048 FR-014, NFR-002). */
export function maskedSecretsKeyValue(metas: ReadonlyArray<SecretMeta>): KeyValueNode {
  return {
    kind: 'key-value',
    rows: metas.map((m) => ({
      key: m.name,
      // The IR must not transport a secret value: the row's value IS the placeholder already.
      value: MASKED_VALUE_PLACEHOLDER,
      masked: true,
    })),
  };
}

/** The `SecretMeta` table (names + non-secret metadata only) with the honest empty state. */
export function secretsTable(metas: ReadonlyArray<SecretMeta>, emptyText: string): TableNode {
  return {
    kind: 'table',
    columns: [
      { key: 'name', label: 'Name' },
      { key: 'updatedAt', label: 'Updated' },
      { key: 'scope', label: 'Scope' },
    ],
    rows: metas.map((m) => ({
      name: m.name,
      updatedAt: m.updatedAt ?? '—',
      scope: m.scope
        ? [m.scope.project, m.scope.environment].filter(Boolean).join(' / ') || '—'
        : '—',
    })),
    emptyText,
  };
}

/** The value-free `SecretDescriptor[]` form model (FR-008): label/required/group/help — no value. */
export function descriptorFormSection(descriptors: ReadonlyArray<SecretDescriptor>): SectionNode {
  return {
    kind: 'section',
    title: 'Required secrets',
    description:
      descriptors.length > 0
        ? 'Declared by the installed plugins — set each BY NAME (`0 secret set <NAME> <value>`); values are never shown.'
        : 'No plugin declares a required secret.',
    body: descriptors.map(
      (d): DashboardNode => ({
        kind: 'detail-list',
        rows: [
          { label: 'name', value: d.name },
          { label: 'label', value: d.label ?? d.name },
          { label: 'required', value: d.required === false || d.optional === true ? 'optional' : 'required' },
          ...(d.group !== undefined ? [{ label: 'group', value: d.group }] : []),
          ...(d.help !== undefined ? [{ label: 'help', value: d.help }] : []),
        ],
      }),
    ),
  };
}

/**
 * Project the `/secrets` view (FR-015/FR-020/FR-021): heading + provider switcher + the masked
 * `key-value` list + the `SecretMeta` table (or the honest `emptyText` first-run state) + the
 * value-free descriptor form. Deterministic from value-free inputs — `cached` tier (048 FR-008).
 */
export function renderSecrets(
  metas: ReadonlyArray<SecretMeta>,
  descriptors: ReadonlyArray<SecretDescriptor>,
  backend: SecretsBackendInfo,
): RenderedView {
  const empty = !backend.canList;
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: SECRETS_TITLE },
    {
      kind: 'text',
      text:
        'Secrets are referenced BY NAME and resolved through the one selected backend — a value ' +
        'never lands in ever.yml and never crosses this page.',
    },
    providerSwitcherSection(backend),
    // The masked list renders only when there is real (value-free) data to mask.
    ...(metas.length > 0 ? [maskedSecretsKeyValue(metas)] : []),
    secretsTable(empty ? [] : metas, empty ? SECRETS_EMPTY_TEXT : 'no secrets stored yet — run `0 secret set <NAME> <value>`'),
    descriptorFormSection(descriptors),
  ];
  return { route: SECRETS_ROUTE, title: SECRETS_TITLE, tier: RenderTier.Cached, nodes };
}
