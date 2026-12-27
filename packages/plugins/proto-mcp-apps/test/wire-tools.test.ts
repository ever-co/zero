/**
 * wire-tools.test.ts — resourceUri current form; never the deprecated form (acceptance #4/#6).
 * FR-007, quickstart §5.
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { wireTools } from '../src/tools/wire-tools.js';
import { input, modelOnlyTool, mutateTool, readTool } from './fixtures/index.js';

describe('wireTools — current _meta.ui.resourceUri form', () => {
  it('emits { resourceUri, visibility } pointing at the resource (acceptance #4, FR-007)', () => {
    const resource = projectMcpApp(input);
    const wirings = wireTools(resource, [readTool]);
    expect(wirings[0]).toEqual({ resourceUri: resource.uri, visibility: ['model', 'app'] });
  });

  it('NEVER emits the deprecated _meta["ui/resourceUri"] form (acceptance #6, FR-007)', () => {
    const resource = projectMcpApp(input);
    const wirings = wireTools(resource, [readTool, mutateTool, modelOnlyTool]);
    expect(JSON.stringify(wirings)).not.toContain('ui/resourceUri');
  });

  it('applies the visibility policy per tool (FR-008)', () => {
    const resource = projectMcpApp(input);
    const [read, mutate, model] = wireTools(resource, [readTool, mutateTool, modelOnlyTool]);
    expect(read?.visibility).toEqual(['model', 'app']);
    expect(mutate?.visibility).toEqual(['model', 'app']);
    expect(model?.visibility).toEqual(['model']); // model-only is NOT app-callable
  });
});
