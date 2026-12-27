/**
 * deployment-badges — the SINGLE lifecycle/url tone mapping for the Deployments surfaces
 * (049-deployments FR-014/FR-021).
 *
 * Both badges are the PRE-EXISTING tone-coded catalog `badge` kind (catalog.ts `BadgeNode
 * { tone; text }`) — NOT the closed-enum `status-badge` kind, which this feature MUST NOT redefine
 * or widen (049 I1). The catalog tone enum (`'ok' | 'warn' | 'error' | 'neutral'`) is used
 * VERBATIM: `queued`/`building` map to `neutral`, not an invented `info` tone.
 *
 * TWO BADGES, TWO AXES (FR-021): the build lifecycle (`status`) and the url knowledge
 * (`provisioning`/`url`) are rendered as SEPARATE badges so "building" and "url pending" are never
 * collapsed into one signal. An unknown url renders `pending (<reason>)` — never a fabricated link
 * (the honesty rule, NFR-006, Principle 11).
 */

import type { BadgeNode } from './kit/catalog.js';
import type { DeploymentRecordView } from './render-deployments.js';

/** The lifecycle → tone mapping (049 contract: ready=ok, error=error, everything else neutral). */
const LIFECYCLE_TONE: Record<string, BadgeNode['tone']> = {
  ready: 'ok',
  error: 'error',
  queued: 'neutral',
  building: 'neutral',
  canceled: 'neutral',
  unknown: 'neutral',
};

/** The build-LIFECYCLE badge (axis 1 of 2): tone-coded `status`, pre-existing `badge` kind. */
export function lifecycleBadge(d: DeploymentRecordView): BadgeNode {
  return {
    kind: 'badge',
    tone: LIFECYCLE_TONE[d.status] ?? 'neutral',
    text: `status: ${d.status}`,
  };
}

/**
 * The URL-KNOWLEDGE badge (axis 2 of 2): `provisioned`/known url ⇒ ok; `pending` ⇒ warn with the
 * typed reason — NEVER a fabricated link (NFR-006).
 */
export function urlBadge(d: DeploymentRecordView): BadgeNode {
  if (d.url !== undefined && d.url !== '') {
    return { kind: 'badge', tone: 'ok', text: `url: ${d.url}` };
  }
  const reason = d.provisioning?.status === 'pending' ? d.provisioning.reason : 'unknown';
  return { kind: 'badge', tone: 'warn', text: `url: pending (${reason})` };
}

/** The honest url CELL text for the list table (the same mapping, projected to a primitive). */
export function urlCellText(d: DeploymentRecordView): string {
  if (d.url !== undefined && d.url !== '') return d.url;
  const reason = d.provisioning?.status === 'pending' ? d.provisioning.reason : 'unknown';
  return `pending (${reason})`;
}
