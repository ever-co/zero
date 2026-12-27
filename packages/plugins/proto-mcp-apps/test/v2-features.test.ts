/**
 * v2-features.test.ts — deeper behavioral coverage for the THREE v2 features of spec 025:
 *
 *   1. the MCP-Apps `ui://` agent projection — resource SHAPE (FR-001, FR-002, FR-003)
 *   2. `_meta.ui` CSP/permissions derivation, restrictive + fail-closed (FR-004–FR-006, NFR-003)
 *   3. tool ↔ UI wiring — `_meta.ui.resourceUri` + visibility, end-to-end to the callback boundary
 *      (FR-007, FR-008)
 *
 * These exercise actual behavior (no mocks beyond the upstream-seam stubs in fixtures: the render
 * kit, the projector relay, and Ever Zero's grounding/permission `policy`). They complement — not
 * duplicate — the per-module unit tests by asserting composition and the gaps left between modules:
 * exact resource-object key presence under `exactOptionalPropertyTypes`, de-dup/port preservation
 * in the CSP, canonical permission ordering, the `_meta.ui` display-prefs branch, and the full
 * wire → visibility → reject-at-boundary path.
 */

import { describe, expect, it } from 'vitest';

import { projectMcpApp } from '../src/project-ui-resource.js';
import { buildMetaUi } from '../src/meta-ui/meta-ui.js';
import { deriveCsp, FailClosedCspError } from '../src/meta-ui/derive-csp.js';
import { derivePermissions } from '../src/meta-ui/derive-permissions.js';
import { wireTools, toToolMeta } from '../src/tools/wire-tools.js';
import { decideVisibility } from '../src/tools/visibility-policy.js';
import { createAppCallbackHandler, AppVisibilityError } from '../src/bridge/app-callback.js';
import { MCP_APP_MIME } from '../src/types.js';
import type { GroundingContext, Permission, Tool, Visibility } from '../src/types.js';

import {
  clipboardGrounding,
  clipboardInput,
  grounding,
  input,
  makePolicyStub,
  modelOnlyTool,
  mutateTool,
  readTool,
} from './fixtures/index.js';

/* ============================================================ FEATURE 1: ui:// resource shape */

describe('v2 / feature 1 — the ui:// agent projection resource shape', () => {
  it('emits ONLY the `text` content key in text delivery — no stray `blob` key present (FR-002)', () => {
    const resource = projectMcpApp(input, { delivery: 'text' });
    // exactOptionalPropertyTypes: the unused content field must be ABSENT, not undefined-valued, so
    // two projections are byte-identical and the host sees exactly one delivery channel.
    expect(Object.prototype.hasOwnProperty.call(resource, 'text')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(resource, 'blob')).toBe(false);
  });

  it('emits ONLY the `blob` content key in blob delivery — no stray `text` key present (FR-002)', () => {
    const resource = projectMcpApp(input, { delivery: 'blob' });
    expect(Object.prototype.hasOwnProperty.call(resource, 'blob')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(resource, 'text')).toBe(false);
  });

  it('the resource carries metadata ONLY under `_meta.ui` — never the deprecated `ui/resourceUri` key (FR-007)', () => {
    const resource = projectMcpApp(input);
    expect(Object.keys(resource._meta)).toEqual(['ui']);
    expect(JSON.stringify(resource)).not.toContain('ui/resourceUri');
  });

  it('the full resource object matches the SEP-1865 UiResource shape (FR-002, FR-004)', () => {
    const resource = projectMcpApp(input);
    expect(resource.uri).toMatch(/^ui:\/\//);
    expect(resource.mimeType).toBe(MCP_APP_MIME);
    expect(resource._meta.ui).toMatchObject({
      csp: {
        connectDomains: expect.any(Array),
        resourceDomains: expect.any(Array),
        frameDomains: expect.any(Array),
        baseUriDomains: expect.any(Array),
      },
      permissions: expect.any(Array),
    });
  });

  it('two distinct-but-equal input objects key to the SAME deterministic ui:// URI (FR-012)', () => {
    // Build a fresh, structurally-equal input object (not a reference to the fixture) — the URI is a
    // pure function of (intent, data-version, kit, seed), so equal inputs MUST yield an equal URI.
    const clone = {
      plan: { ...input.plan },
      grounding: {
        ...input.grounding,
        sources: { ...input.grounding.sources },
      },
      kit: { ...input.kit },
      seed: input.seed,
    };
    expect(projectMcpApp(clone).uri).toBe(projectMcpApp(input).uri);
  });

  it('the projected ui:// resource embeds the CSP derived from the SAME grounding (FR-004, FR-005)', () => {
    // End-to-end: the resource's _meta.ui.csp equals the standalone derivation of its grounding.
    const resource = projectMcpApp(input);
    expect(resource._meta.ui.csp).toEqual(deriveCsp(grounding));
    expect(resource._meta.ui.csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
  });

  it('a clipboard-declaring plan surfaces clipboard-write in the projected resource (FR-006)', () => {
    const resource = projectMcpApp(clipboardInput);
    expect(resource._meta.ui.permissions).toEqual(['clipboard-write']);
  });
});

/* ============================================================ FEATURE 2: _meta.ui CSP/permissions */

describe('v2 / feature 2 — _meta.ui CSP derivation (restrictive, grounded, fail-closed)', () => {
  it('de-duplicates a repeated grounded origin within an axis (FR-005)', () => {
    const dup: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, connect: ['api.acme.test', 'api.acme.test'] },
    };
    expect(deriveCsp(dup).connectDomains).toEqual(['api.acme.test']);
  });

  it('preserves a non-default port when normalising a full origin to a host (FR-005)', () => {
    const ported: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, connect: ['https://api.acme.test:8443'] },
    };
    // URL.host keeps the explicit port; the CSP host directive must carry it (never widen).
    expect(deriveCsp(ported).connectDomains).toEqual(['api.acme.test:8443']);
  });

  it('preserves grounded source ORDER per axis (deterministic _meta — FR-012)', () => {
    const ordered: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, connect: ['z.acme.test', 'a.acme.test', 'm.acme.test'] },
    };
    expect(deriveCsp(ordered).connectDomains).toEqual(['z.acme.test', 'a.acme.test', 'm.acme.test']);
  });

  it('fails closed on a full origin with no host (e.g. a scheme-only value) (NFR-003)', () => {
    const bad: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, resource: ['https://'] },
    };
    expect(() => deriveCsp(bad)).toThrow(FailClosedCspError);
  });

  it('fails closed on a bare value carrying a path segment (not a concrete origin) (NFR-003)', () => {
    const bad: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, connect: ['api.acme.test/data'] },
    };
    expect(() => deriveCsp(bad)).toThrow(FailClosedCspError);
  });
});

describe('v2 / feature 2 — _meta.ui permissions (least authority, canonical order)', () => {
  it('returns declared permissions in the canonical order regardless of declared order (FR-006, FR-012)', () => {
    // Declared OUT of canonical order — derivation must re-sort to camera→microphone→geolocation→
    // clipboard-write so the projected _meta is byte-reproducible.
    const scrambled: GroundingContext = {
      ...clipboardGrounding,
      declaredPermissions: ['clipboard-write', 'geolocation', 'camera'] as Permission[],
    };
    expect(derivePermissions(scrambled)).toEqual(['camera', 'geolocation', 'clipboard-write']);
  });

  it('de-duplicates a repeated declared permission (least authority — FR-006)', () => {
    const dup: GroundingContext = {
      ...clipboardGrounding,
      declaredPermissions: ['camera', 'camera'] as Permission[],
    };
    expect(derivePermissions(dup)).toEqual(['camera']);
  });
});

describe('v2 / feature 2 — buildMetaUi composition (display prefs branch)', () => {
  it('omits `display` entirely when no preference is supplied (deterministic default — FR-012)', () => {
    const meta = buildMetaUi(grounding);
    expect(Object.prototype.hasOwnProperty.call(meta, 'display')).toBe(false);
  });

  it('omits `display` when an empty prefs object is supplied (no spurious key — FR-012)', () => {
    const meta = buildMetaUi(grounding, {});
    expect(Object.prototype.hasOwnProperty.call(meta, 'display')).toBe(false);
  });

  it('attaches `display` only when a real border/size preference exists (FR-004)', () => {
    const meta = buildMetaUi(grounding, { border: true });
    expect(meta.display).toEqual({ border: true });
  });

  it('composes csp + permissions from the SAME grounding (FR-004)', () => {
    const meta = buildMetaUi(clipboardGrounding);
    expect(meta.csp).toEqual(deriveCsp(clipboardGrounding));
    expect(meta.permissions).toEqual(['clipboard-write']);
  });

  it('fails closed (throws) before producing any _meta when grounding is unresolvable (NFR-003)', () => {
    const bad: GroundingContext = {
      ...grounding,
      sources: { ...grounding.sources, frame: ['*'] },
    };
    expect(() => buildMetaUi(bad)).toThrow(FailClosedCspError);
  });
});

/* ============================================================ FEATURE 3: tool ↔ UI wiring */

describe('v2 / feature 3 — tool ↔ UI wiring (resourceUri current form + visibility)', () => {
  it('produces exactly one wiring per tool, in input order, across mixed natures (FR-007, FR-008)', () => {
    const resource = projectMcpApp(input);
    const wirings = wireTools(resource, [readTool, mutateTool, modelOnlyTool]);
    expect(wirings).toHaveLength(3);
    expect(wirings.map((w) => w.visibility)).toEqual([
      ['model', 'app'], // read
      ['model', 'app'], // mutate (app present; approval enforced at the boundary)
      ['model'], // model-only — NOT app-callable
    ]);
    // Every wiring points at THIS resource's ui:// URI (current form).
    for (const w of wirings) expect(w.resourceUri).toBe(resource.uri);
  });

  it('toToolMeta emits the SEP-1865 `_meta.ui` block and never the deprecated key (FR-007)', () => {
    const resource = projectMcpApp(input);
    const [wiring] = wireTools(resource, [readTool]);
    const meta = toToolMeta(wiring!);
    expect(meta).toEqual({ ui: { resourceUri: resource.uri, visibility: ['model', 'app'] } });
    expect(Object.keys(meta)).toEqual(['ui']);
    expect(JSON.stringify(meta)).not.toContain('ui/resourceUri');
  });

  it('a mutating tool is app-visible but its wiring travels with approval gating (FR-008)', () => {
    // The wiring carries ["model","app"]; the approval requirement lives in the policy decision,
    // which the callback boundary consults. Assert both halves are consistent.
    const decision = decideVisibility(mutateTool.nature);
    expect(decision.visibility).toEqual(['model', 'app']);
    expect(decision.requiresHostApproval).toBe(true);
  });

  it('END-TO-END: a model-only tool wired then called from the app is rejected at the boundary (FR-008, acceptance #5)', async () => {
    const resource = projectMcpApp(input);
    const tools: Tool[] = [readTool, modelOnlyTool];
    const wirings = wireTools(resource, tools);

    // Build the visibility lookup exactly as the contribution does (name → wired visibility).
    const byName = new Map<string, Visibility>();
    tools.forEach((t, i) => byName.set(t.name, wirings[i]!.visibility));

    const policy = makePolicyStub();
    const handle = createAppCallbackHandler(policy, { visibilityOf: (t) => byName.get(t) });

    // The read tool (model+app) routes through Ever Zero's grounding stack.
    await handle({ tool: readTool.name, args: {}, hostApproved: false });
    expect(policy.calls).toHaveLength(1);

    // The model-only tool is rejected at the boundary and NEVER reaches policy.run.
    await expect(
      handle({ tool: modelOnlyTool.name, args: {}, hostApproved: true }),
    ).rejects.toBeInstanceOf(AppVisibilityError);
    expect(policy.calls).toHaveLength(1); // unchanged — not silently executed
  });

  it('END-TO-END: an unknown (un-wired) tool is rejected at the boundary (edge case, FR-008)', async () => {
    const policy = makePolicyStub();
    const handle = createAppCallbackHandler(policy, { visibilityOf: () => undefined });
    await expect(
      handle({ tool: 'ghost_tool', args: {}, hostApproved: true }),
    ).rejects.toBeInstanceOf(AppVisibilityError);
    expect(policy.calls).toHaveLength(0);
  });
});
