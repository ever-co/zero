/**
 * The Domains page projection (052-domains, FR-010/FR-022, NFR-001/NFR-009/NFR-010).
 *
 * Projects a `Domain[]` pool into a `RenderedView` using EXISTING ever-048 kit kinds ONLY — a
 * `table` (with the honest `emptyText` first-run state, 048 FR-015) listing the pool, and per
 * domain a `section` carrying the PRE-EXISTING `status-badge` kind (`{ status; label }` — the
 * CLOSED lifecycle enum; the verification vocabulary rides in the LABEL so ownership never
 * conflates with deployment, NFR-010), the DNS record to publish through the 048 `key-value`
 * (masked-capable) kind, a Verify action, and an attach-to-project action. NO node kind is
 * invented or redefined (FR-022); the surface derives purely from data + the package kit
 * (Principle 1 — no UI code in any data/workspace repo) and contains no iframe (Principle 6).
 *
 * Routes are stable and addressable (NFR-009): `/domains` lists the pool; `/domains/<name>`
 * (percent-encoded) is the per-domain detail.
 */

import type { Domain, DomainVerificationStatus } from '@ever-zero/core';
import type {
  DashboardNode,
  KeyValueNode,
  SectionNode,
  StatusBadgeNode,
  TableNode,
} from './kit/catalog.js';
import { RenderTier } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';

/** The stable list route (NFR-009). */
export const DOMAINS_ROUTE = '/domains';

/** Matches the per-domain detail route `/domains/<name>`; capture group 1 is the (encoded) name. */
export const DOMAIN_DETAIL_PATTERN = /^\/domains\/([^/]+)$/;

/** The honest empty state (052 FR-020, 048 FR-032) — a usable first-run hint, never a blank table. */
export const DOMAINS_EMPTY_TEXT = 'no domains tracked — run `0 domains add <name>`';

/** The stable detail route for one domain (percent-encoded, NFR-009). */
export function domainDetailRoute(name: string): string {
  return `${DOMAINS_ROUTE}/${encodeURIComponent(name)}`;
}

/**
 * Map the verification lifecycle onto the CLOSED pre-existing `status-badge` enum (FR-022 — the
 * kind is REUSED with its real schema, never widened): `verified` reads as the healthy `active`
 * badge, `pending`/`verifying` as `provisioning` (a claim in flight), `failed` as `dangling` (a
 * record that did not resolve). The verification WORD itself is the badge LABEL, so the ownership
 * vocabulary (`pending|verifying|verified|failed`) stays visibly distinct from any
 * deployment-lifecycle status (NFR-010).
 */
export function domainStatusBadge(status: DomainVerificationStatus): StatusBadgeNode {
  const mapped: StatusBadgeNode['status'] =
    status === 'verified' ? 'active' : status === 'failed' ? 'dangling' : 'provisioning';
  return { kind: 'status-badge', status: mapped, label: status };
}

/** The DNS record to publish, through the 048 `key-value` (masked-capable) kind (FR-010). The
 *  challenge token is a PUBLIC proof artifact, not a credential (Principle 9) — rows are unmasked. */
function challengeKeyValue(domain: Domain): KeyValueNode {
  return {
    kind: 'key-value',
    rows: [
      { key: 'method', value: domain.challenge.method },
      { key: 'record name', value: domain.challenge.recordName },
      { key: 'record value', value: domain.challenge.recordValue },
    ],
  };
}

/** One domain's detail block: status-badge + the DNS record + the verify/attach actions. */
function domainSection(domain: Domain): SectionNode {
  const encoded = domainDetailRoute(domain.name);
  return {
    kind: 'section',
    title: domain.name,
    description:
      domain.status === 'verified'
        ? `ownership verified${domain.verifiedAt ? ` at ${domain.verifiedAt}` : ''}`
        : 'publish the DNS record below at your DNS host, then verify',
    body: [
      domainStatusBadge(domain.status),
      challengeKeyValue(domain),
      // Actions are stable routes, never inline script (the existing `action` kind). They target the
      // domain's OWN detail route (`/domains/<name>`, the single-segment DOMAIN_DETAIL_PATTERN) — a
      // REAL, reachable page — with instructive labels naming the CLI verb that performs the mutation.
      // (The former `${encoded}/verify` / `${encoded}/attach` targets were two-segment routes NO page
      // served, so both actions dead-ended; the CLI `0 domains verify|attach` is the mutation path.)
      { kind: 'action', label: `Verify — run \`0 domains verify ${domain.name}\``, route: encoded },
      {
        kind: 'action',
        label: `Attach to a project — run \`0 domains attach ${domain.name} <project>\``,
        route: encoded,
      },
    ],
  };
}

/** The pool table (048 `table`, FR-010): one row per domain, clickable through to the detail. */
function domainsTable(domains: ReadonlyArray<Domain>): TableNode {
  return {
    kind: 'table',
    columns: [
      { key: 'name', label: 'Domain' },
      { key: 'status', label: 'Status' },
      { key: 'method', label: 'Method' },
      { key: 'projects', label: 'Projects' },
    ],
    rows: domains.map((d) => ({
      name: d.name,
      status: d.status,
      method: d.challenge.method,
      projects: d.attachedProjectIds.length > 0 ? d.attachedProjectIds.join(', ') : '—',
    })),
    rowHref: domains.map((d) => domainDetailRoute(d.name)),
    emptyText: DOMAINS_EMPTY_TEXT,
  };
}

/**
 * Project the `/domains` list view: heading + the pool `table` (honest `emptyText` when empty) +
 * one detail `section` per domain (status-badge, DNS record `key-value`, verify/attach actions).
 * Deterministic from data — `cached` tier (FR-010, Principle 4).
 */
export function renderDomains(domains: ReadonlyArray<Domain>): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: 'Domains' },
    {
      kind: 'text',
      text:
        'Add an existing domain you already control, prove ownership by publishing a DNS record, ' +
        'then attach the verified name to projects. Nothing is registered or purchased.',
    },
    domainsTable(domains),
    ...domains.map(domainSection),
  ];
  return { route: DOMAINS_ROUTE, title: 'Domains', tier: RenderTier.Cached, nodes };
}

/**
 * Project the `/domains/<name>` detail view. An UNKNOWN name renders an honest alert + the add
 * hint — never a fabricated claim (NFR-006) and never a hard error.
 */
export function renderDomainDetail(name: string, domain: Domain | undefined): RenderedView {
  const route = domainDetailRoute(name);
  const nodes: DashboardNode[] = [{ kind: 'heading', level: 1, text: name }];
  if (domain) {
    nodes.push(domainSection(domain));
  } else {
    nodes.push({
      kind: 'alert',
      tone: 'info',
      title: 'This domain is not tracked.',
      body: `Run \`0 domains add ${name}\` to begin tracking it.`,
    });
  }
  nodes.push({ kind: 'link', href: DOMAINS_ROUTE, label: 'All domains' });
  return { route, title: name, tier: RenderTier.Cached, nodes };
}
