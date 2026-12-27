/**
 * The PURE, SCOPE-AGNOSTIC {@link buildConnectionPanel} factory (Feature (a) + (c)).
 *
 * The load-bearing proof here is REUSE: the EXACT same factory emits the connection-panel for a
 * PROJECT data-repo (`scope: 'project'`, Feature (a)) AND a WORKSPACE registry-repo
 * (`scope: 'workspace'`, Feature (c)) — only `scope` + `caps` differ, the affordance shape is
 * identical. The factory also encodes the rules: an affordance is available iff its cap is set;
 * type-to-confirm is on disconnect ONLY; an unavailable affordance carries the readOnlyReason.
 */

import { describe, expect, it } from 'vitest';
import {
  buildConnectionPanel,
  INTENT_CONNECT,
  INTENT_CHANGE,
  INTENT_DISCONNECT,
  CONNECTION_INTENTS,
} from '../src/render/actions/contract.js';
import type {
  ConnectionCaps,
  ConnectionFacts,
  ConnectionScope,
} from '../src/render/actions/contract.js';

const FACTS: ConnectionFacts = {
  host: 'github',
  owner: 'acme',
  repo: 'jobs',
  branch: 'main',
  visibility: 'private',
  status: 'connected',
  access: 'ok',
};

const ALL_CAPS: ConnectionCaps = { canConnect: true, canChange: true, canDisconnect: true };

const aff = (panel: ReturnType<typeof buildConnectionPanel>, intent: string) =>
  panel.affordances.find((a) => a.intent === intent)!;

describe('buildConnectionPanel — intent vocabulary + shape', () => {
  it('emits a connection-panel node carrying the scope, facts, and all three affordances', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(panel.kind).toBe('connection-panel');
    expect(panel.scope).toBe('project');
    expect(panel.connection).toEqual(FACTS);
    expect(panel.affordances.map((a) => a.intent)).toEqual([
      INTENT_CONNECT,
      INTENT_CHANGE,
      INTENT_DISCONNECT,
    ]);
    // The intent consts ARE the closed vocabulary.
    expect(CONNECTION_INTENTS).toEqual([INTENT_CONNECT, INTENT_CHANGE, INTENT_DISCONNECT]);
  });

  it('every affordance action is POST + serialisable (no functions in the action)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    for (const a of panel.affordances) {
      expect(a.action.method).toBe('POST');
      // round-trips through JSON (a serialisable host contract — no behaviour in the package).
      expect(() => JSON.parse(JSON.stringify(a.action))).not.toThrow();
    }
  });

  it('type-to-confirm is on DISCONNECT only (the one destructive intent), matching owner/repo', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(aff(panel, INTENT_CONNECT).action.confirm).toBeUndefined();
    expect(aff(panel, INTENT_CHANGE).action.confirm).toBeUndefined();
    const dc = aff(panel, INTENT_DISCONNECT).action.confirm;
    expect(dc).toBeDefined();
    expect(dc!.kind).toBe('type-to-confirm');
    expect(dc!.match).toBe('acme/jobs');
    expect(dc!.label).toContain('acme/jobs');
  });

  it('connect/change carry host/owner/repo/branch fields; disconnect collects none', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const names = aff(panel, INTENT_CONNECT).action.fields.map((f) => f.name);
    expect(names).toEqual(['host', 'owner', 'repo', 'branch']);
    expect(aff(panel, INTENT_CHANGE).action.fields.map((f) => f.name)).toEqual(names);
    expect(aff(panel, INTENT_DISCONNECT).action.fields).toEqual([]);
  });

  it('wires per-intent POST endpoints from routes when provided (else omits endpoint)', () => {
    const withRoutes = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: ALL_CAPS,
      routes: { connect: '/c', change: '/ch', disconnect: '/d' },
    });
    expect(aff(withRoutes, INTENT_CONNECT).action.endpoint).toBe('/c');
    expect(aff(withRoutes, INTENT_CHANGE).action.endpoint).toBe('/ch');
    expect(aff(withRoutes, INTENT_DISCONNECT).action.endpoint).toBe('/d');

    const noRoutes = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(aff(noRoutes, INTENT_CONNECT).action.endpoint).toBeUndefined();
  });
});

describe('buildConnectionPanel — affordances per caps', () => {
  const cases: Array<{ caps: ConnectionCaps; connect: boolean; change: boolean; disconnect: boolean }> = [
    { caps: { canConnect: true, canChange: true, canDisconnect: true }, connect: true, change: true, disconnect: true },
    { caps: { canConnect: true, canChange: false, canDisconnect: false }, connect: true, change: false, disconnect: false },
    { caps: { canConnect: false, canChange: true, canDisconnect: false }, connect: false, change: true, disconnect: false },
    { caps: { canConnect: false, canChange: false, canDisconnect: true }, connect: false, change: false, disconnect: true },
    { caps: { canConnect: false, canChange: false, canDisconnect: false }, connect: false, change: false, disconnect: false },
  ];

  for (const c of cases) {
    it(`caps ${JSON.stringify(c.caps)} → availability matches`, () => {
      const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: c.caps });
      expect(aff(panel, INTENT_CONNECT).available).toBe(c.connect);
      expect(aff(panel, INTENT_CHANGE).available).toBe(c.change);
      expect(aff(panel, INTENT_DISCONNECT).available).toBe(c.disconnect);
    });
  }

  it('an unavailable affordance carries the readOnlyReason; an available one does not', () => {
    const panel = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: { canConnect: true, canChange: false, canDisconnect: false, readOnlyReason: 'no permission' },
    });
    expect(aff(panel, INTENT_CONNECT).readOnlyReason).toBeUndefined();
    expect(aff(panel, INTENT_CHANGE).readOnlyReason).toBe('no permission');
    expect(aff(panel, INTENT_DISCONNECT).readOnlyReason).toBe('no permission');
  });
});

describe('buildConnectionPanel — SCOPE-AGNOSTIC reuse (Feature (a) project AND Feature (c) workspace)', () => {
  const workspaceFacts: ConnectionFacts = {
    host: 'github',
    owner: 'acme',
    repo: 'ever-workspace',
    branch: 'main',
    status: 'connected',
    access: 'ok',
  };

  // Strip the `scope` so we can prove the affordance shape is byte-identical across scopes.
  const shapeOf = (panel: ReturnType<typeof buildConnectionPanel>) => panel.affordances;

  it('the SAME factory + caps yields the SAME affordance shape for project and workspace scope', () => {
    const project = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const workspace = buildConnectionPanel({ scope: 'workspace', connection: FACTS, caps: ALL_CAPS });
    // Only the scope differs; the affordances are identical (the reuse proof).
    expect(project.scope).toBe('project');
    expect(workspace.scope).toBe('workspace');
    expect(shapeOf(workspace)).toEqual(shapeOf(project));
  });

  it('workspace scope (Feature (c)) builds a full panel over the registry-repo facts', () => {
    const panel = buildConnectionPanel({
      scope: 'workspace',
      connection: workspaceFacts,
      caps: ALL_CAPS,
      routes: { connect: '/ws/connect', change: '/ws/change', disconnect: '/ws/disconnect' },
    });
    expect(panel.scope).toBe('workspace');
    expect(panel.connection.repo).toBe('ever-workspace');
    // disconnect confirm matches the WORKSPACE repo path (scope-correct, not hardcoded).
    expect(aff(panel, INTENT_DISCONNECT).action.confirm!.match).toBe('acme/ever-workspace');
    expect(aff(panel, INTENT_CONNECT).action.endpoint).toBe('/ws/connect');
  });

  it('both scopes are deterministic (pure) — same input ⇒ deep-equal output', () => {
    const scopes: ConnectionScope[] = ['project', 'workspace'];
    for (const scope of scopes) {
      const a = buildConnectionPanel({ scope, connection: FACTS, caps: ALL_CAPS });
      const b = buildConnectionPanel({ scope, connection: FACTS, caps: ALL_CAPS });
      expect(a).toEqual(b);
    }
  });
});

describe('buildConnectionPanel — selector fields (rc.5: host/owner/repo/branch as selects)', () => {
  const field = (panel: ReturnType<typeof buildConnectionPanel>, name: string) =>
    aff(panel, INTENT_CONNECT).action.fields.find((f) => f.name === name)!;

  it('all four connect/change fields are now `select` (not free text)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    for (const intent of [INTENT_CONNECT, INTENT_CHANGE]) {
      for (const f of aff(panel, intent).action.fields) {
        expect(f.kind).toBe('select');
      }
    }
  });

  it('host is a static select: GitHub the one enabled option, GitLab/Bitbucket disabled SOON options', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const host = field(panel, 'host');
    expect(host.kind).toBe('select');
    // GitHub is the (default/selected) enabled option.
    expect(host.options).toEqual([{ value: 'github', label: 'GitHub' }]);
    // GitLab + Bitbucket ship as disabledOptions (SOON markers).
    expect(host.disabledOptions).toEqual([
      { value: 'gitlab', label: 'GitLab — SOON' },
      { value: 'bitbucket', label: 'Bitbucket — SOON' },
    ]);
    // The host field is statically emitted — NOT host-filled.
    expect(host.asyncSource).toBeUndefined();
  });

  it('owner/repo/branch are host-filled selects: empty static options + the matching asyncSource marker', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(field(panel, 'owner').asyncSource).toBe('git-owners');
    expect(field(panel, 'repo').asyncSource).toBe('git-repos');
    expect(field(panel, 'branch').asyncSource).toBe('git-branches');
    for (const name of ['owner', 'repo', 'branch'] as const) {
      const f = field(panel, name);
      // The package supplies NO static options for these — the HOST fills them (stays headless).
      expect(f.options).toEqual([]);
      expect(f.disabledOptions).toBeUndefined();
    }
  });

  it('keeps the current connection value prefilled on each select (host/owner/repo/branch)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(field(panel, 'host').value).toBe('github');
    expect(field(panel, 'owner').value).toBe('acme');
    expect(field(panel, 'repo').value).toBe('jobs');
    expect(field(panel, 'branch').value).toBe('main');
  });

  it('a missing branch prefills the empty string (no undefined leaks into the field value)', () => {
    const noBranch: ConnectionFacts = { ...FACTS, branch: undefined };
    const panel = buildConnectionPanel({ scope: 'project', connection: noBranch, caps: ALL_CAPS });
    expect(field(panel, 'branch').value).toBe('');
  });

  it('required flags: host/owner/repo required, branch optional (unchanged from rc.4)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    expect(field(panel, 'host').required).toBe(true);
    expect(field(panel, 'owner').required).toBe(true);
    expect(field(panel, 'repo').required).toBe(true);
    expect(field(panel, 'branch').required).toBe(false);
  });

  it('the selector fields still round-trip through JSON (serialisable — no functions)', () => {
    const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps: ALL_CAPS });
    const action = aff(panel, INTENT_CONNECT).action;
    expect(JSON.parse(JSON.stringify(action))).toEqual(action);
  });
});

describe('ConnectionCaps.readOnlyKind (rc.5: state vs rbac classification)', () => {
  it('is OPTIONAL + advisory — omitting it is byte-identical to today (no behaviour change)', () => {
    const withoutKind = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: { canConnect: false, canChange: false, canDisconnect: false, readOnlyReason: 'r' },
    });
    // The factory does not read readOnlyKind; the panel shape is identical whether it is set or not.
    const withState = buildConnectionPanel({
      scope: 'project',
      connection: FACTS,
      caps: { canConnect: false, canChange: false, canDisconnect: false, readOnlyReason: 'r', readOnlyKind: 'state' },
    });
    expect(withState).toEqual(withoutKind);
  });

  it('accepts both classifications (`state` and `rbac`) — the host reads it to omit vs show-with-note', () => {
    for (const readOnlyKind of ['state', 'rbac'] as const) {
      const caps: ConnectionCaps = { canConnect: false, canChange: false, canDisconnect: false, readOnlyKind };
      const panel = buildConnectionPanel({ scope: 'project', connection: FACTS, caps });
      expect(panel.kind).toBe('connection-panel');
      // caps.readOnlyKind is advisory: it never appears in the serialisable affordance shape.
      expect(aff(panel, INTENT_CONNECT).action).not.toHaveProperty('readOnlyKind');
    }
  });
});
