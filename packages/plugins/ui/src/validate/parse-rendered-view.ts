/**
 * `parseRenderedView` + `serializeView` — the dependency-free, fail-closed validator/serialiser pair
 * for the dashboard's `RenderedView` IR (spec 048 FR-027/FR-029, §67; contract ui-json-api.ts §2,
 * vendored — source never imports from docs/specs).
 *
 * A platform fetches `GET /_ever/api/v1/view?route=…` (or receives the IR over its own transport)
 * and MUST validate the untrusted payload BEFORE lowering it to React/Solid (Principle 5 — never
 * trust unvalidated input). `parseRenderedView`:
 *   - is PURE: it never throws, executes, fetches, or mutates its input;
 *   - REJECTS any node with `kind: 'iframe'` (Principle 6 — fail closed, never lowered);
 *   - REJECTS any unknown node kind, carrying the offending kind in `issues` (the shipped default
 *     of the FR-029 unknown-kind clarification — REJECT, routed to Governance; a host can relax
 *     downstream once Governance rules);
 *   - validates the node tree structurally per kind (a `table` without `columns` is rejected), so
 *     `parseRenderedView(serializeView(v, kv).data)` round-trips deep-equal for every well-formed
 *     view (invariant I6).
 *
 * `ApiEnvelope` + `UI_API_VERSION` live here (beside `serializeView`, their producer); the HTTP
 * endpoint surface (`UI_API_PREFIX`, handlers) lives in `../server/api.ts`.
 */

import { isNodeKind } from '../render/kit/catalog.js';
import type { RenderedView } from '../render/render-dashboard.js';

/** The API contract version carried in every envelope. Bumped only on a breaking wire change. */
export const UI_API_VERSION = 'v1' as const;

/**
 * The uniform JSON response envelope (048 FR-022, invariant I3). Every JSON endpoint returns this
 * shape so a consumer can branch on `apiVersion` + `kitVersion` (the render-kit `CATALOG.version`)
 * before reading `data`.
 */
export interface ApiEnvelope<T> {
  /** The API contract version — always {@link UI_API_VERSION}. */
  readonly apiVersion: 'v1';
  /** The render-kit / IR catalog version (`CATALOG.version`) the `data` was produced against. */
  readonly kitVersion: string;
  /** The endpoint payload. */
  readonly data: T;
}

/** One validation problem: a JSON-pointer-ish `path` into the input + a human message. */
export interface ViewParseIssue {
  readonly path: string;
  readonly message: string;
}

/** A Standard-Schema-style parse result (mirrors the workspace validators' success/issue split). */
export type ViewParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ViewParseIssue[] };

/** Contract-named aliases (ui-json-api.ts spells these `ParseResult`/`ParseIssue`). */
export type ParseResult<T> = ViewParseResult<T>;
export type ParseIssue = ViewParseIssue;

/**
 * Serialise a {@link RenderedView} into an {@link ApiEnvelope} (048 FR-021/FR-022). The dual of
 * {@link parseRenderedView}; the server uses it for the `…/view` body. Pure + deterministic
 * (JSON-safe IR in, envelope out — the IR carries primitives only, so `JSON.stringify` is lossless).
 */
export function serializeView(view: RenderedView, kitVersion: string): ApiEnvelope<RenderedView> {
  return { apiVersion: UI_API_VERSION, kitVersion, data: view };
}

/* ── internal structural helpers (dependency-free by design — NFR-004) ───────────────────────── */

type Issues = ViewParseIssue[];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A `NodeValue` — the IR's only attribute payload (primitives, deterministic, serialisable). */
function isNodeValue(v: unknown): boolean {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function issue(issues: Issues, path: string, message: string): void {
  issues.push({ path, message });
}

function requireString(issues: Issues, o: Record<string, unknown>, key: string, path: string): void {
  if (typeof o[key] !== 'string') issue(issues, `${path}.${key}`, `expected a string '${key}'`);
}

function optionalString(issues: Issues, o: Record<string, unknown>, key: string, path: string): void {
  if (o[key] !== undefined && typeof o[key] !== 'string') {
    issue(issues, `${path}.${key}`, `expected '${key}' to be a string when present`);
  }
}

function requireNodeValue(issues: Issues, o: Record<string, unknown>, key: string, path: string): void {
  if (!isNodeValue(o[key])) {
    issue(issues, `${path}.${key}`, `expected '${key}' to be a string | number | boolean | null`);
  }
}

function requireOneOf(
  issues: Issues,
  o: Record<string, unknown>,
  key: string,
  allowed: readonly (string | number)[],
  path: string,
): void {
  if (!allowed.includes(o[key] as string | number)) {
    issue(issues, `${path}.${key}`, `expected '${key}' to be one of ${allowed.map((a) => JSON.stringify(a)).join(' | ')}`);
  }
}

/** Validate an array of CHILD nodes (list/card/section/grid bodies), recursing per node. */
function validateChildren(issues: Issues, v: unknown, path: string): void {
  if (!Array.isArray(v)) {
    issue(issues, path, 'expected an array of nodes');
    return;
  }
  v.forEach((child, i) => validateNode(issues, child, `${path}[${i}]`));
}

/**
 * Validate one node structurally. Fail-closed on `iframe` and any unknown kind (FR-029); per-kind
 * shape checks mirror the catalog union (catalog.ts is the source of truth for the shapes).
 */
function validateNode(issues: Issues, node: unknown, path: string): void {
  if (!isRecord(node)) {
    issue(issues, path, 'expected a node object');
    return;
  }
  const kind = node['kind'];
  if (kind === 'iframe') {
    // Principle 6 — there is no iframe kind; a payload carrying one is rejected, never lowered.
    issue(issues, `${path}.kind`, "forbidden node kind 'iframe' (Principle 6 — fail closed)");
    return;
  }
  if (typeof kind !== 'string' || !isNodeKind(kind)) {
    issue(issues, `${path}.kind`, `unknown node kind '${String(kind)}' (fail closed — FR-029)`);
    return;
  }
  switch (kind) {
    case 'heading':
      requireOneOf(issues, node, 'level', [1, 2, 3], path);
      requireString(issues, node, 'text', path);
      return;
    case 'text':
      requireString(issues, node, 'text', path);
      return;
    case 'link':
      requireString(issues, node, 'href', path);
      requireString(issues, node, 'label', path);
      return;
    case 'field':
      requireString(issues, node, 'label', path);
      requireNodeValue(issues, node, 'value', path);
      return;
    case 'list':
      validateChildren(issues, node['items'], `${path}.items`);
      return;
    case 'card':
      requireString(issues, node, 'title', path);
      validateChildren(issues, node['body'], `${path}.body`);
      return;
    case 'badge':
      requireOneOf(issues, node, 'tone', ['ok', 'warn', 'error', 'neutral'], path);
      requireString(issues, node, 'text', path);
      return;
    case 'console-mount':
      requireString(issues, node, 'projectName', path);
      requireString(issues, node, 'socketUrl', path);
      return;
    case 'action':
      requireString(issues, node, 'label', path);
      requireString(issues, node, 'route', path);
      return;
    case 'section':
      optionalString(issues, node, 'title', path);
      optionalString(issues, node, 'description', path);
      validateChildren(issues, node['body'], `${path}.body`);
      return;
    case 'grid':
      requireOneOf(issues, node, 'columns', [1, 2, 3], path);
      validateChildren(issues, node['items'], `${path}.items`);
      return;
    case 'detail-list': {
      const rows = node['rows'];
      if (!Array.isArray(rows)) {
        issue(issues, `${path}.rows`, 'expected an array of rows');
        return;
      }
      rows.forEach((row, i) => {
        if (!isRecord(row)) return issue(issues, `${path}.rows[${i}]`, 'expected a row object');
        requireString(issues, row, 'label', `${path}.rows[${i}]`);
        requireNodeValue(issues, row, 'value', `${path}.rows[${i}]`);
        optionalString(issues, row, 'href', `${path}.rows[${i}]`);
      });
      return;
    }
    case 'status-badge':
      requireOneOf(issues, node, 'status', ['active', 'provisioning', 'dangling', 'archived'], path);
      requireString(issues, node, 'label', path);
      return;
    case 'alert':
      requireOneOf(issues, node, 'tone', ['info', 'warn', 'error'], path);
      requireString(issues, node, 'title', path);
      optionalString(issues, node, 'body', path);
      return;
    case 'button-link':
      requireString(issues, node, 'label', path);
      requireString(issues, node, 'href', path);
      requireOneOf(issues, node, 'variant', ['default', 'outline', 'ghost'], path);
      return;
    case 'console-v2-panel':
      requireOneOf(
        issues,
        node,
        'panel',
        ['plan', 'workers', 'profile-hooks', 'checkpoints', 'mcp', 'commands'],
        path,
      );
      return; // `data` is intentionally opaque (`unknown`) — panel payloads are host-defined.
    case 'connection-panel':
      // A structured-data LEAF: facts + affordances, not child nodes. Validate the envelope shape;
      // the facts' field-level schema is owned by actions/contract.ts (kept loose here on purpose).
      requireOneOf(issues, node, 'scope', ['project', 'workspace'], path);
      if (!isRecord(node['connection'])) issue(issues, `${path}.connection`, 'expected a connection facts object');
      if (!Array.isArray(node['affordances'])) issue(issues, `${path}.affordances`, 'expected an array of affordances');
      return;
    case 'nav': {
      const items = node['items'];
      if (!Array.isArray(items)) {
        issue(issues, `${path}.items`, 'expected an array of nav items');
        return;
      }
      items.forEach((item, i) => {
        if (!isRecord(item)) return issue(issues, `${path}.items[${i}]`, 'expected a nav item object');
        requireString(issues, item, 'href', `${path}.items[${i}]`);
        requireString(issues, item, 'label', `${path}.items[${i}]`);
        if (typeof item['active'] !== 'boolean') {
          issue(issues, `${path}.items[${i}].active`, "expected a boolean 'active'");
        }
        optionalString(issues, item, 'group', `${path}.items[${i}]`);
      });
      return;
    }
    case 'table': {
      const columns = node['columns'];
      if (!Array.isArray(columns)) {
        issue(issues, `${path}.columns`, 'expected an array of columns');
      } else {
        columns.forEach((col, i) => {
          if (!isRecord(col)) return issue(issues, `${path}.columns[${i}]`, 'expected a column object');
          requireString(issues, col, 'key', `${path}.columns[${i}]`);
          requireString(issues, col, 'label', `${path}.columns[${i}]`);
        });
      }
      const rows = node['rows'];
      if (!Array.isArray(rows)) {
        issue(issues, `${path}.rows`, 'expected an array of rows');
      } else {
        rows.forEach((row, i) => {
          if (!isRecord(row)) return issue(issues, `${path}.rows[${i}]`, 'expected a row record');
          for (const [k, v] of Object.entries(row)) {
            if (!isNodeValue(v)) {
              issue(issues, `${path}.rows[${i}].${k}`, 'expected a string | number | boolean | null cell');
            }
          }
        });
      }
      if (node['rowHref'] !== undefined) {
        const rowHref = node['rowHref'];
        if (!Array.isArray(rowHref) || rowHref.some((h) => h !== null && typeof h !== 'string')) {
          issue(issues, `${path}.rowHref`, "expected 'rowHref' to be an array of string | null");
        }
      }
      optionalString(issues, node, 'emptyText', path);
      return;
    }
    case 'key-value': {
      const rows = node['rows'];
      if (!Array.isArray(rows)) {
        issue(issues, `${path}.rows`, 'expected an array of rows');
        return;
      }
      rows.forEach((row, i) => {
        if (!isRecord(row)) return issue(issues, `${path}.rows[${i}]`, 'expected a row object');
        requireString(issues, row, 'key', `${path}.rows[${i}]`);
        requireNodeValue(issues, row, 'value', `${path}.rows[${i}]`);
        if (row['masked'] !== undefined && typeof row['masked'] !== 'boolean') {
          issue(issues, `${path}.rows[${i}].masked`, "expected 'masked' to be a boolean when present");
        }
      });
      return;
    }
    case 'log-stream':
      requireString(issues, node, 'streamId', path);
      requireString(issues, node, 'socketUrl', path);
      if (node['seed'] !== undefined) {
        const seed = node['seed'];
        if (!Array.isArray(seed) || seed.some((line) => typeof line !== 'string')) {
          issue(issues, `${path}.seed`, "expected 'seed' to be an array of strings");
        }
      }
      return;
    case 'metric':
      requireString(issues, node, 'label', path);
      requireNodeValue(issues, node, 'value', path);
      if (node['delta'] !== undefined) {
        const delta = node['delta'];
        if (!isRecord(delta)) {
          issue(issues, `${path}.delta`, 'expected a delta object');
        } else {
          requireNodeValue(issues, delta, 'value', `${path}.delta`);
          requireOneOf(issues, delta, 'direction', ['up', 'down', 'flat'], `${path}.delta`);
        }
      }
      return;
    default: {
      // Exhaustiveness: a NEW catalog kind must add a validation arm here (mirrors project-html.ts).
      const exhaustive: never = kind;
      issue(issues, `${path}.kind`, `unvalidated node kind '${String(exhaustive)}'`);
    }
  }
}

/**
 * Validate UNTRUSTED inbound JSON as a {@link RenderedView} (048 FR-027/FR-029, invariants I6/I7).
 * Pure — never throws, never executes/fetches/mutates. Rejects: a non-object; a missing/empty
 * `route`/`title`; a `tier` outside `'cached' | 'live'`; any `iframe`-kind node; any unknown kind
 * (offending kind carried in `issues`); any node failing its kind's structural shape.
 */
export function parseRenderedView(input: unknown): ViewParseResult<RenderedView> {
  const issues: Issues = [];
  try {
    if (!isRecord(input)) {
      return { ok: false, issues: [{ path: '$', message: 'expected a RenderedView object' }] };
    }
    if (typeof input['route'] !== 'string' || input['route'] === '') {
      issue(issues, '$.route', "expected a non-empty string 'route'");
    }
    if (typeof input['title'] !== 'string' || input['title'] === '') {
      issue(issues, '$.title', "expected a non-empty string 'title'");
    }
    if (input['tier'] !== 'cached' && input['tier'] !== 'live') {
      issue(issues, '$.tier', "expected tier 'cached' | 'live'");
    }
    if (!Array.isArray(input['nodes'])) {
      issue(issues, '$.nodes', 'expected an array of nodes');
    } else {
      input['nodes'].forEach((node, i) => validateNode(issues, node, `$.nodes[${i}]`));
    }
  } catch (err) {
    // Defensive: the validator must NEVER throw on hostile input (e.g. a poisoned getter).
    issue(issues, '$', `validation failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: input as unknown as RenderedView };
}
