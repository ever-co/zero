/**
 * @ever-zero/proto-mcp-apps — shared test fixtures (plan, grounding, kit, tools, policy stub).
 *
 * Mirrors quickstart §3–§7: a `grounded-plan` whose component reads sources A (`api.acme.test`) /
 * B (`data.acme.test`) and images from `img.acme.test`; an `unresolvable-source-plan` that fails
 * closed; a `clipboard-plan` that declares `clipboard-write`; a `tools` set (read / mutate /
 * model-only); and stubs for the upstream seams (kit / projector relay / policy) the plugin
 * consumes via @ever-zero/core interface TYPES (plan "stubbed in tests").
 */

import type {
  GroundingContext,
  McpAppsProjectionInput,
  PolicyRunner,
  RenderKit,
  Tool,
  UIPlan,
} from '../../src/types.js';

/* ------------------------------------------------------------------ the plan + kit */

/** A deterministic UI plan — the SAME shape the human-HTML / JSON / Markdown projections consume. */
export const groundedPlan: UIPlan = {
  catalogId: 'kit-html',
  catalogVersion: '1.0.0',
  meta: { intent: 'jobs-board', dataVersion: 'v42', seed: 'seed-1' },
  root: { component: 'JobsBoard', props: { title: 'Open roles' } },
};

/** The render kit stub — exposes `renderInertHtml`, the no-iframe stack lowering (§58). */
export const kit: RenderKit = {
  id: 'kit-html',
  version: '1.0.0',
  renderInertHtml: (plan: UIPlan): string =>
    [
      '<!doctype html>',
      '<html lang="en"><head><meta charset="utf-8"><title>MCP App</title></head>',
      '<body data-mcp-ui-bridge="ext-apps">',
      `<div id="mcp-app-root" data-intent="${plan.meta?.intent ?? ''}"></div>`,
      '</body></html>',
    ].join(''),
};

/* ------------------------------------------------------------------ grounding fixtures */

/** Component reads A + B for data, images from img.acme.test; needs no device capability. */
export const grounding: GroundingContext = {
  sources: {
    connect: ['api.acme.test', 'data.acme.test'],
    resource: ['img.acme.test'],
    frame: [],
    baseUri: [],
  },
  declaredPermissions: [],
  dataVersion: 'v42',
  intent: 'jobs-board',
};

/** A grounding whose connect source cannot be resolved to a concrete origin → fail-closed (D3). */
export const unresolvableGrounding: GroundingContext = {
  sources: {
    connect: ['*'], // wildcard cannot be narrowed to a grounded origin — MUST fail closed (NFR-003)
    resource: [],
    frame: [],
    baseUri: [],
  },
  declaredPermissions: [],
  dataVersion: 'v42',
  intent: 'jobs-board',
};

/** A grounding that declares the clipboard-write capability (quickstart §4). */
export const clipboardGrounding: GroundingContext = {
  sources: {
    connect: ['api.acme.test'],
    resource: [],
    frame: [],
    baseUri: [],
  },
  declaredPermissions: ['clipboard-write'],
  dataVersion: 'v42',
  intent: 'profile-editor',
};

/* ------------------------------------------------------------------ projection inputs */

export const input: McpAppsProjectionInput = { plan: groundedPlan, grounding, kit, seed: 'seed-1' };

export const unresolvableInput: McpAppsProjectionInput = {
  plan: groundedPlan,
  grounding: unresolvableGrounding,
  kit,
  seed: 'seed-1',
};

export const clipboardInput: McpAppsProjectionInput = {
  plan: { ...groundedPlan, meta: { intent: 'profile-editor', dataVersion: 'v42', seed: 'seed-1' } },
  grounding: clipboardGrounding,
  kit,
  seed: 'seed-1',
};

/* ------------------------------------------------------------------ tools (quickstart §5) */

export const readTool: Tool = { name: 'list_jobs', nature: { mutates: false } };
export const mutateTool: Tool = { name: 'update_profile', nature: { mutates: true } };
export const modelOnlyTool: Tool = {
  name: 'internal_reindex',
  nature: { mutates: false, modelOnly: true },
};

/* ------------------------------------------------------------------ upstream seam stubs */

/** A spy-able policy stub standing in for Ever Zero's grounding/permission stack (FR-011). */
export function makePolicyStub(): PolicyRunner & { readonly calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    async run(call) {
      calls.push(call);
      return { content: [{ type: 'text', text: `ran ${call.tool}` }] };
    },
  };
}
