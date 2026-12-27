/**
 * The "Plugins / Integrations" page projection (053-plugin-management T030;
 * FR-010/FR-011/FR-018/FR-026; NFR-002/NFR-008).
 *
 * Projects the shared `InstalledPlugin[]` census (from `@ever-zero/plugin-admin` via
 * `ctx.resolve(PluginAdminProviderRef)`) into a `RenderedView` using EXISTING kit kinds ONLY —
 * no kind invented or redefined (NFR-008, Constitution Principles 3/6):
 *
 *   - plugins GROUPED BY CATEGORY: a `section` per category, each carrying a `table` (name /
 *     kind / enabled / layer / needs summary) with `rowHref` → `/plugins/<name>`;
 *   - the KIND-DRIVEN AFFORDANCE (FR-018 — derived, never hard-coded per plugin): a PROVIDER row
 *     renders a SINGLE-SELECT `button-link` (`◉ Select …`, variant `outline` — one wins per
 *     layer, §32); an EXTENSION row renders a CHECKBOX-style `button-link` (`☑/☐ …`, variant
 *     `ghost` — accumulate, §32); `library`/`docs` rows render NO toggle (excluded, FR-022);
 *   - the FIRST-RUN EMPTY STATE (FR-026): an empty census renders the `table` with the 048
 *     `emptyText` "No plugins installed — run `0 add <name>`." — never a blank table, never a
 *     "not provisioned" error;
 *   - a plugin DETAIL view: `status-badge` health, tone `badge` chips for category/kind, a
 *     `detail-list` of provides/contributes/needs, the schema-driven config section (the schema
 *     path when the plugin ships one; an honest unvalidated warning otherwise), and the SECRETS
 *     SUB-FORM binding NAMES only (051 `SecretDescriptor` rows — label/required/group/help;
 *     never a value, NFR-002);
 *   - the NO-HOT-TOGGLE notice (FR-020/NFR-004): every view states changes apply on next boot.
 */

import type { InstalledPlugin, SecretDescriptor } from '@ever-zero/plugin-admin';

import type {
  AlertNode,
  BadgeNode,
  ButtonLinkNode,
  DashboardNode,
  DetailListNode,
  SectionNode,
  StatusBadgeNode,
  TableNode,
} from './kit/catalog.js';
import { RenderTier } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';

/** The stable page routes (Principle 11, NFR-010). */
export const PLUGINS_ROUTE = '/plugins';
export const PLUGIN_DETAIL_ROUTE_PATTERN = /^\/plugins\/([^/]+)$/;

/** The page title / nav label (FR-010). */
export const PLUGINS_TITLE = 'Plugins';

/**
 * The honest first-run empty state (FR-026; 048 FR-015 `table.emptyText`) — the shipped default
 * copy of the empty-state clarification, routed to Governance.
 */
export const PLUGINS_EMPTY_TEXT = 'No plugins installed — run `0 add <name>`.';

/** One-line needs summary for the census table (canonical read — never the raw block, FR-012). */
function needsSummary(p: InstalledPlugin): string {
  const parts: string[] = [];
  if (p.needs.network.length > 0) parts.push(`net:${p.needs.network.length}`);
  if (p.needs.filesystem.length > 0) parts.push(`fs:${p.needs.filesystem.length}`);
  if (p.needs.secrets.length > 0) parts.push(`secrets:${p.needs.secrets.length}`);
  const legs = Object.keys(p.needs.legs);
  if (legs.length > 0) parts.push(`legs:${legs.join('+')}`);
  return parts.length > 0 ? parts.join(' ') : '—';
}

/** The census table for one category group (048 `table`; rows are primitives only). */
function categoryTable(plugins: readonly InstalledPlugin[]): TableNode {
  return {
    kind: 'table',
    columns: [
      { key: 'name', label: 'Plugin' },
      { key: 'kind', label: 'Kind' },
      { key: 'enabled', label: 'Enabled' },
      { key: 'layer', label: 'Layer' },
      { key: 'needs', label: 'Needs' },
    ],
    rows: plugins.map((p) => ({
      name: p.name,
      kind: p.kind,
      enabled: p.enabled,
      layer: p.selectedForLayers.join(', ') || (p.selectionKey ?? '—'),
      needs: needsSummary(p),
    })),
    rowHref: plugins.map((p) => `${PLUGINS_ROUTE}/${encodeURIComponent(p.name)}`),
    emptyText: PLUGINS_EMPTY_TEXT,
  };
}

/**
 * The KIND-DRIVEN toggle affordance for one plugin (FR-018, §32): single-select for a provider,
 * checkbox for an extension, NONE for library/docs (FR-022). An inert `button-link` to the
 * detail route — a stable URL, never a JS handler (Principle 6/11).
 */
export function toggleAffordance(p: InstalledPlugin): ButtonLinkNode | undefined {
  const href = `${PLUGINS_ROUTE}/${encodeURIComponent(p.name)}`;
  if (p.kind === 'provider') {
    return {
      kind: 'button-link',
      label: `${p.enabled ? '◉' : '○'} Select ${p.name}${p.selectionKey !== undefined ? ` (one ${p.selectionKey} provider wins)` : ''}`,
      href,
      variant: 'outline',
    };
  }
  if (p.kind === 'extension') {
    return {
      kind: 'button-link',
      label: `${p.enabled ? '☑ Disable' : '☐ Enable'} ${p.name}`,
      href,
      variant: 'ghost',
    };
  }
  return undefined; // library/docs — not user-selectable (FR-022).
}

/** The pending-restart honesty note (FR-020, NFR-004 — never a false live toggle). */
function restartNotice(): AlertNode {
  return {
    kind: 'alert',
    tone: 'info',
    title: 'Changes apply on the next kernel boot.',
    body:
      'Provider/extension selection and options are resolved ONCE at boot (§75.3) — enable, ' +
      'disable, and configure write reviewable ever.yml diffs; re-run your command (or restart ' +
      '`0 ui`/`0 dev`) to apply them. Render-affecting changes also require a re-bake.',
  };
}

/** One category group: a titled `section` of the census table + the kind-driven affordances. */
function categorySection(category: string, plugins: readonly InstalledPlugin[]): SectionNode {
  const toggles = plugins
    .map((p) => toggleAffordance(p))
    .filter((n): n is ButtonLinkNode => n !== undefined);
  return {
    kind: 'section',
    title: category,
    body: [categoryTable(plugins), ...toggles],
  };
}

/**
 * Project the `/plugins` LIST view (FR-010/FR-026): plugins grouped by `category` (sorted for a
 * deterministic render), or the honest `emptyText` first-run table for an empty census.
 * Deterministic from the descriptors — `cached` tier (048 FR-008, Principle 4).
 */
export function projectPluginsList(plugins: readonly InstalledPlugin[]): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: PLUGINS_TITLE },
    {
      kind: 'text',
      text:
        'Every plugin installed in this project — grouped by category, with activation derived ' +
        'from the ever.yml selection surface (never the descriptive plugins: list). Providers ' +
        'single-select per layer; extensions accumulate.',
    },
  ];
  if (plugins.length === 0) {
    nodes.push(categoryTable([])); // the FR-026 empty state — never a blank table.
  } else {
    const byCategory = new Map<string, InstalledPlugin[]>();
    for (const p of plugins) {
      const list = byCategory.get(p.category) ?? [];
      list.push(p);
      byCategory.set(p.category, list);
    }
    for (const category of [...byCategory.keys()].sort()) {
      nodes.push(categorySection(category, byCategory.get(category)!));
    }
  }
  nodes.push(restartNotice());
  return { route: PLUGINS_ROUTE, title: PLUGINS_TITLE, tier: RenderTier.Cached, nodes };
}

/** The health badge: the REAL closed-enum `status-badge` (degraded ⇒ dangling; healthy ⇒ active). */
function healthBadge(p: InstalledPlugin): StatusBadgeNode {
  return p.degraded !== undefined
    ? { kind: 'status-badge', status: 'dangling', label: `degraded: ${p.degraded}` }
    : { kind: 'status-badge', status: 'active', label: p.enabled ? 'enabled' : 'installed (inactive)' };
}

/** Category/kind tone chips (the access-tone `badge`, distinct from the lifecycle badge). */
function axisBadges(p: InstalledPlugin): BadgeNode[] {
  return [
    { kind: 'badge', tone: 'neutral', text: `category: ${p.category}` },
    { kind: 'badge', tone: p.enabled ? 'ok' : 'warn', text: `kind: ${p.kind}` },
    ...(p.staticOnly
      ? [{ kind: 'badge', tone: 'warn', text: 'staticOnly census — capabilities may be under-reported' } as BadgeNode]
      : []),
  ];
}

/** The facts `detail-list` (grounded from the descriptor — Principle 5). */
function factsList(p: InstalledPlugin): DetailListNode {
  return {
    kind: 'detail-list',
    rows: [
      { label: 'enabled', value: p.enabled },
      { label: 'layers', value: p.selectedForLayers.join(', ') || '—' },
      { label: 'selection key', value: p.selectionKey ?? '— (not selectable)' },
      { label: 'provides', value: p.provides.join(', ') || '—' },
      { label: 'contributes', value: p.contributes.join(', ') || '—' },
      { label: 'network', value: p.needs.network.join(', ') || '—' },
      {
        label: 'filesystem',
        value: p.needs.filesystem.map((f) => `${f.path} (${f.mode})`).join(', ') || '—',
      },
      ...(p.needs.storage !== undefined ? [{ label: 'storage', value: p.needs.storage }] : []),
    ],
  };
}

/** The schema-driven CONFIG section (FR-011): the schema when shipped; honest flag otherwise. */
function configSection(p: InstalledPlugin): SectionNode {
  const body: DashboardNode[] =
    p.configSchema !== undefined
      ? [
          {
            kind: 'detail-list',
            rows: [
              { label: 'config schema', value: p.configSchema },
              {
                label: 'configure',
                value: `0 plugin config ${p.name} --options '<json>' (validated against the schema BEFORE writing)`,
              },
            ],
          },
        ]
      : [
          {
            kind: 'alert',
            tone: 'warn',
            title: 'No config schema.',
            body:
              `${p.name} ships no configSchema — options written to plugins.${p.name}.options are ` +
              'accepted UNVALIDATED and flagged (the shipped accept-and-flag default).',
          },
          ...(p.unvalidated === true
            ? [
                {
                  kind: 'badge',
                  tone: 'warn',
                  text: 'options configured unvalidated',
                } as DashboardNode,
              ]
            : []),
        ];
  return { kind: 'section', title: 'Configuration', body };
}

/** The SECRETS SUB-FORM (FR-011/FR-019, NFR-002): 051 descriptors — NAMES only, never a value. */
export function secretsSubForm(descriptors: readonly SecretDescriptor[]): SectionNode {
  return {
    kind: 'section',
    title: 'Secrets',
    description:
      descriptors.length > 0
        ? 'Bound BY NAME through the secrets provider (051) — set values with `0 secret set <NAME> <value>`; no value is shown or stored in ever.yml.'
        : 'This plugin declares no secrets.',
    body: descriptors.map(
      (d): DashboardNode => ({
        kind: 'detail-list',
        rows: [
          { label: 'name', value: d.name },
          { label: 'label', value: d.label ?? d.name },
          {
            label: 'required',
            value: d.required === false || d.optional === true ? 'optional' : 'required',
          },
          ...(d.group !== undefined ? [{ label: 'group', value: `${d.group} (required only on this leg)` }] : []),
          ...(d.help !== undefined ? [{ label: 'help', value: d.help }] : []),
        ],
      }),
    ),
  };
}

/**
 * Project the `/plugins/<name>` DETAIL view (FR-011/FR-018): health + axis badges, the grounded
 * facts, the kind-driven toggle, the schema-driven config section, and the by-name secrets
 * sub-form. `cached` tier — deterministic from the descriptor.
 */
export function projectPluginDetail(plugin: InstalledPlugin, route: string): RenderedView {
  const toggle = toggleAffordance(plugin);
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: plugin.name },
    healthBadge(plugin),
    ...axisBadges(plugin),
    factsList(plugin),
    ...(toggle !== undefined ? [toggle] : []),
    configSection(plugin),
    secretsSubForm(plugin.secretDescriptors),
    restartNotice(),
  ];
  return { route, title: plugin.name, tier: RenderTier.Cached, nodes };
}

/** The honest not-found view for an unknown `/plugins/<name>` (never a crash, never invented). */
export function projectPluginNotFound(name: string, route: string): RenderedView {
  return {
    route,
    title: PLUGINS_TITLE,
    tier: RenderTier.Cached,
    nodes: [
      { kind: 'heading', level: 1, text: PLUGINS_TITLE },
      {
        kind: 'alert',
        tone: 'warn',
        title: `Plugin "${name}" is not installed.`,
        body: `Run \`0 add ${name}\` to install it, or see ${PLUGINS_ROUTE} for the census.`,
      },
    ],
  };
}
