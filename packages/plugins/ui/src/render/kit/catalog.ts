/**
 * The @ever-zero/plugin-ui render kit catalog — the typed node vocabulary the dashboard projects into (§67,
 * Appendix L.3). These are KIT-LAYER build inputs versioned with the package, NOT data-repo facts
 * (Principle 1, NFR-001): they live here, never in any ever-workspace repo.
 *
 * The framework's Tier-2 engine is json-render (a Zod catalog + streamable JSON IR, Solid default
 * renderer). To keep this catalog deterministic and dependency-light, it is expressed as a closed,
 * discriminated `DashboardNode` union (the IR) plus a `CATALOG` manifest of the node kinds. The
 * `RenderEngine` provider (json-render + Solid) projects this IR to inert HTML — the catalog is the
 * seam, so json-render churn (Appendix L.5) is absorbed in the engine, not here.
 *
 * TODO(M2): register this catalog with the resolved `RenderEngineRef` (json-render Zod catalog) so
 * the same IR streams through the framework's renderer; the node union is the stable contract.
 */

import type {
  ConnectionAffordance,
  ConnectionFacts,
  ConnectionScope,
} from '../actions/contract.js';

/** A node attribute value — primitives only (deterministic, serialisable; no functions/markup). */
export type NodeValue = string | number | boolean | null;

/** A page heading. */
export interface HeadingNode {
  readonly kind: 'heading';
  readonly level: 1 | 2 | 3;
  readonly text: string;
}

/** A short text/paragraph block. */
export interface TextNode {
  readonly kind: 'text';
  readonly text: string;
}

/** A stable, crawlable link (Principle 11) — internal route within the dashboard URL space. */
export interface LinkNode {
  readonly kind: 'link';
  readonly href: string;
  readonly label: string;
}

/** A labelled key/value row (settings, repo pointers). */
export interface FieldNode {
  readonly kind: 'field';
  readonly label: string;
  readonly value: NodeValue;
}

/** A list of child nodes (e.g. the project list). */
export interface ListNode {
  readonly kind: 'list';
  readonly items: DashboardNode[];
}

/** A card grouping a title + body nodes (one per project, the New-project affordance, etc.). */
export interface CardNode {
  readonly kind: 'card';
  readonly title: string;
  readonly body: DashboardNode[];
}

/** A status badge (project data-repo access, console liveness). */
export interface BadgeNode {
  readonly kind: 'badge';
  readonly tone: 'ok' | 'warn' | 'error' | 'neutral';
  readonly text: string;
}

/** The mount point for the streamed wterm console (a DOM terminal slot — NEVER an iframe). */
export interface ConsoleMountNode {
  readonly kind: 'console-mount';
  readonly projectName: string;
  readonly socketUrl: string;
}

/** A primary action (e.g. "New project") projected to a form/route — never inline script. */
export interface ActionNode {
  readonly kind: 'action';
  readonly label: string;
  /** The dashboard route that performs the action (a stable URL, not a JS handler). */
  readonly route: string;
}

/* ── Single-project layout kinds (v0.1.0, ADDITIVE — never remove the 9 above) ───────────────── */

/** A titled section grouping body nodes (the single-project page's labelled blocks). */
export interface SectionNode {
  readonly kind: 'section';
  readonly title?: string;
  readonly description?: string;
  readonly body: DashboardNode[];
}

/** A responsive grid laying out child nodes in 1–3 columns (the two-card single-project row). */
export interface GridNode {
  readonly kind: 'grid';
  readonly columns: 1 | 2 | 3;
  readonly items: DashboardNode[];
}

/** A definition list of label/value rows, each optionally linking out (a `<dl>`). */
export interface DetailListNode {
  readonly kind: 'detail-list';
  readonly rows: { readonly label: string; readonly value: NodeValue; readonly href?: string }[];
}

/** A lifecycle status badge (distinct from the access-tone {@link BadgeNode}). */
export interface StatusBadgeNode {
  readonly kind: 'status-badge';
  readonly status: 'active' | 'provisioning' | 'dangling' | 'archived';
  readonly label: string;
}

/** A prominent alert callout (e.g. a dangling data repo). */
export interface AlertNode {
  readonly kind: 'alert';
  readonly tone: 'info' | 'warn' | 'error';
  readonly title: string;
  readonly body?: string;
}

/** A link styled as a button — may target an EXTERNAL https/http URL (opens in a new tab). */
export interface ButtonLinkNode {
  readonly kind: 'button-link';
  readonly label: string;
  readonly href: string;
  readonly variant: 'default' | 'outline' | 'ghost';
  readonly external?: boolean;
}

/** A console-v2 affordance panel (plan / workers / hooks / checkpoints / MCP / commands). */
export interface ConsoleV2PanelNode {
  readonly kind: 'console-v2-panel';
  readonly panel: 'plan' | 'workers' | 'profile-hooks' | 'checkpoints' | 'mcp' | 'commands';
  readonly data: unknown;
}

/* ── Git/connection surface kind (v0.2.0, ADDITIVE — never remove the 16 above) ──────────────── */

/**
 * The editable Git CONNECTION panel (Feature (a)/(c)) — a SINGLE, scope-agnostic node carrying the
 * connection facts + a list of host-bound affordances (connect / change / disconnect). Its body is
 * STRUCTURED DATA, not child nodes — so {@link childNodesOf} returns `[]` and the structural walk
 * (iframe guard, node counter) treats it as a leaf. The `affordances[].action` is a SERIALISABLE
 * {@link ConnectionAffordance | HostAction} (see `../actions/contract.ts`); behaviour is the host's,
 * never the package's. The same node serves a PROJECT data-repo (`scope: 'project'`) and a WORKSPACE
 * registry-repo (`scope: 'workspace'`).
 */
export interface ConnectionPanelNode {
  readonly kind: 'connection-panel';
  /** Which scope this panel describes: a single project's data-repo, or the workspace registry-repo. */
  readonly scope: ConnectionScope;
  /** The current connection facts (host/owner/repo/branch/visibility/status/access) — no secrets. */
  readonly connection: ConnectionFacts;
  /** The host-bound affordances (connect/change/disconnect), each with availability + a read-reason. */
  readonly affordances: readonly ConnectionAffordance[];
}

/* ── Surface-contribution kinds (v0.3.0, ADDITIVE — never remove the 17 above; spec 048 FR-012) ── */

/**
 * The redacted placeholder a masked {@link KeyValueNode} row presents. Rendered BY CONSTRUCTION for
 * every `masked: true` row in all three renderers — the row's `value` is ignored, so even a
 * misbuilt IR can never paint a secret (048 FR-014, NFR-005, Principle 9: secrets by name only).
 */
export const MASKED_VALUE_PLACEHOLDER = '••••••••';

/**
 * The dashboard navigation chrome (048 FR-010/FR-033) — the first-class multi-page affordance.
 * Derived from the page registry's `DashboardPage.nav` metadata (`render-nav.ts` `buildNav`) and
 * COMPOSED by `serve.ts` as the FIRST node of every served view (`composeNav` prepends it; the page
 * BODY is untouched). Items are inert internal links (Principle 11) — NEVER an iframe. A LEAF for
 * the structural walk: `items` are link descriptors, not child nodes.
 */
export interface NavNode {
  readonly kind: 'nav';
  readonly items: ReadonlyArray<{
    /** A stable, crawlable internal route (Principle 11) — percent-encoded where needed. */
    readonly href: string;
    readonly label: string;
    /** Whether this item is the active page (the current route). */
    readonly active: boolean;
    /** Optional `nav.group` for sectioned chrome. */
    readonly group?: string;
  }>;
}

/**
 * A data table — columns + rows of {@link NodeValue} (deployments list, plugin list, domain list;
 * the shared tabular kind 049–053 reuse, 048 FR-012/FR-015). Cells are primitives only. When `rows`
 * is empty the renderer presents `emptyText` (a usable first-run state, not a blank table). A LEAF:
 * rows are primitive records, not child nodes.
 */
export interface TableNode {
  readonly kind: 'table';
  readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  readonly rows: ReadonlyArray<Readonly<Record<string, NodeValue>>>;
  /** Optional per-row internal route for a clickable row (a stable URL, never a JS handler). */
  readonly rowHref?: ReadonlyArray<string | null>;
  /** Empty-state text when `rows` is empty (048 FR-015). */
  readonly emptyText?: string;
}

/**
 * A key/value list with per-row MASKING — the shared shape for env vars / secrets surfaces (048
 * FR-014). A `masked: true` row renders {@link MASKED_VALUE_PLACEHOLDER}, never its `value` — the
 * IR must not transport a secret value in the first place (secrets are referenced by name,
 * Principle 9 / NFR-005), and the renderers enforce the redaction by construction. A LEAF.
 */
export interface KeyValueNode {
  readonly kind: 'key-value';
  readonly rows: ReadonlyArray<{
    readonly key: string;
    /** The displayed value. For a masked row this must already be a redacted placeholder. */
    readonly value: NodeValue;
    /** When true the row is a secret-by-name reference; renderers present the placeholder. */
    readonly masked?: boolean;
  }>;
}

/**
 * A live log/console stream mount slot — an inert DOM target like {@link ConsoleMountNode}, NEVER
 * an iframe (Principle 6, 048 FR-016). The client wires it to the token-gated WebSocket exactly as
 * `console-mount` is wired. The hosting page's tier MUST be `'live'`. A LEAF.
 */
export interface LogStreamNode {
  readonly kind: 'log-stream';
  /** A stable id for the stream (e.g. a deployment id) the client uses to label the mount. */
  readonly streamId: string;
  /** The token-gated loopback socket URL (built via the page context's `socketUrl`). */
  readonly socketUrl: string;
  /** Optional initial/last-known lines rendered before the live stream attaches. */
  readonly seed?: readonly string[];
}

/**
 * A single metric/KPI tile — label + value + optional signed delta (048 FR-012). Primitives only;
 * a metrics row composes from `grid` + `metric`. A LEAF.
 */
export interface MetricNode {
  readonly kind: 'metric';
  readonly label: string;
  readonly value: NodeValue;
  /** Optional signed change vs a prior period; `direction` drives the tone (up/down/flat). */
  readonly delta?: {
    readonly value: NodeValue;
    readonly direction: 'up' | 'down' | 'flat';
  };
}

/** The closed node union — the dashboard IR. By construction it contains NO iframe node (Principle 6). */
export type DashboardNode =
  | HeadingNode
  | TextNode
  | LinkNode
  | FieldNode
  | ListNode
  | CardNode
  | BadgeNode
  | ConsoleMountNode
  | ActionNode
  | SectionNode
  | GridNode
  | DetailListNode
  | StatusBadgeNode
  | AlertNode
  | ButtonLinkNode
  | ConsoleV2PanelNode
  | ConnectionPanelNode
  | NavNode
  | TableNode
  | KeyValueNode
  | LogStreamNode
  | MetricNode;

/** All node kinds, for catalog registration + exhaustiveness tests. */
export const NODE_KINDS = [
  'heading',
  'text',
  'link',
  'field',
  'list',
  'card',
  'badge',
  'console-mount',
  'action',
  'section',
  'grid',
  'detail-list',
  'status-badge',
  'alert',
  'button-link',
  'console-v2-panel',
  'connection-panel',
  'nav',
  'table',
  'key-value',
  'log-stream',
  'metric',
] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

/** The catalog manifest the `RenderEngine` registers (kit name + the node vocabulary). */
export interface DashboardCatalog {
  readonly kit: '@ever-zero/plugin-ui';
  readonly version: string;
  readonly nodes: readonly NodeKind[];
}

export const CATALOG: DashboardCatalog = {
  kit: '@ever-zero/plugin-ui',
  // 0.3.0: ADDITIVE addition of the five surface-contribution kinds `nav` / `table` / `key-value` /
  // `log-stream` / `metric` (spec 048 FR-012/FR-013 — the shared vocabulary specs 049–053 reuse).
  // All 17 prior kinds are unchanged.
  // 0.2.0: ADDITIVE addition of the 17th kind `connection-panel` (the editable Git connection
  // surface, Feature (a)/(c)). All 16 prior kinds are unchanged.
  version: '0.3.0',
  nodes: NODE_KINDS,
};

/** Fast membership check for {@link isNodeKind} — derived from {@link NODE_KINDS}. */
const NODE_KIND_SET: ReadonlySet<string> = new Set<string>(NODE_KINDS);

/** Type guard: is `value` a known {@link NodeKind}? Useful when validating an externally-built IR. */
export function isNodeKind(value: unknown): value is NodeKind {
  return typeof value === 'string' && NODE_KIND_SET.has(value);
}

/**
 * The child nodes of a container node (a `list`'s items / a `card`'s body), or an empty array for a
 * leaf. The single place that knows the IR's container kinds, so any structural walk (the iframe
 * guard, a future cache-key hash, a node counter) stays correct as the union evolves.
 */
export function childNodesOf(node: DashboardNode): readonly DashboardNode[] {
  if (node.kind === 'list') return node.items;
  if (node.kind === 'card') return node.body;
  if (node.kind === 'section') return node.body;
  if (node.kind === 'grid') return node.items;
  // `connection-panel` is a LEAF: its body is structured data (facts + affordances), not child
  // nodes, so the structural walk treats it as terminal (returns `[]` here).
  // The five 048 surface kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`) are ALL LEAVES
  // too: their bodies are primitive descriptors (link items / cell records / masked rows / seed
  // lines / a KPI value), never nested `DashboardNode`s — so no `childNodesOf` branch is needed
  // and `walkNodes`/`assertNoIframe` stay correct (048 FR-013 container note, FR-016).
  return [];
}

/**
 * Visit every node in `nodes`, depth-first, including nested list/card children. Returns `false` if
 * `visit` returns `false` for any node (short-circuiting the walk), otherwise `true`. An extension
 * seam for structural checks beyond {@link assertNoIframe}.
 */
export function walkNodes(
  nodes: readonly DashboardNode[],
  visit: (node: DashboardNode) => boolean | void,
): boolean {
  for (const node of nodes) {
    if (visit(node) === false) return false;
    if (!walkNodes(childNodesOf(node), visit)) return false;
  }
  return true;
}

/**
 * Guard: a rendered view must never include an isolation frame. There is no iframe node kind, so
 * this is a structural invariant; the function exists for tests + the policy gate to assert it.
 * Walks nested list/card children so a smuggled node anywhere in the tree is caught.
 */
export function assertNoIframe(nodes: readonly DashboardNode[]): void {
  walkNodes(nodes, (node) => {
    if ((node.kind as string) === 'iframe') {
      throw new Error('Principle 6 violation: an iframe node reached the dashboard IR.');
    }
  });
}
