/**
 * Runtime behavior tests for the agentic-primitive contribution points + authoring helpers (027).
 *
 * The TYPE-level contract (wrong-contribution-to-wrong-point is a compile error) is in
 * `agentic-points.test-d.ts`. These assert the RUNTIME surface: the new points carry stable ids,
 * accumulate exactly like the predefined points, and the `defineSkill`/`defineTool`/StopCondition
 * helpers are typed-identity / pure value builders that do no work (the same discipline as
 * `definePlugin`, §73). The placement helpers are likewise typed-identity / pure constants.
 */

import { describe, expect, it } from 'vitest';
import {
  definePlugin,
  defineSkill,
  defineTool,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  definePlacementOptIn,
  definePlacementPolicy,
  PLACEMENT_FLOOR,
  DEFAULT_EXECUTION_PLACEMENT,
  SkillPoint,
  ToolPoint,
  type Registrar,
  type SkillRef,
  type ToolDef,
  type SkillContribution,
  type ToolContribution,
  type StandardSchema,
} from '../src/index.js';

// A minimal fake accumulator that records what was added, per point id (mirrors the kernel).
function fakeRegistrar(store: Map<string, unknown[]>): Registrar {
  return {
    get: (point) => ({
      add: (item) => {
        const list = store.get(point.id) ?? [];
        list.push(item);
        store.set(point.id, list);
      },
    }),
  };
}

const anySchema = {} as unknown as StandardSchema<unknown>;

describe('agentic contribution points (ever.skill / ever.tool)', () => {
  it('expose stable, unique "ever.*" ids distinct from the other points', () => {
    expect(SkillPoint.id).toBe('ever.skill');
    expect(ToolPoint.id).toBe('ever.tool');
    expect(SkillPoint.id).not.toBe(ToolPoint.id);
  });

  it('carry the id and nothing else at runtime (phantom type is erased)', () => {
    expect(Object.keys(SkillPoint)).toEqual(['id']);
    expect(Object.keys(ToolPoint)).toEqual(['id']);
  });

  it('accumulate every contribution from multiple plugins (all kept, none overrides)', () => {
    const skillA = defineSkill({
      id: 'query-postgres',
      manifest: { name: 'query-postgres', description: 'Query Postgres.' },
      loadBody: async () => ({ instructions: 'a' }),
    });
    const skillB = defineSkill({
      id: 'understand-schema',
      manifest: { name: 'understand-schema', description: 'Understand the schema.' },
      loadBody: async () => ({ instructions: 'b' }),
    });
    const toolA = defineTool({ name: 'lookup', source: 'plugin', inputSchema: anySchema });

    const a = definePlugin({
      name: 'ever-plugin-skills',
      register(reg) {
        reg.get(SkillPoint).add({ skill: skillA });
        reg.get(SkillPoint).add({ skill: skillB });
      },
    });
    const b = definePlugin({
      name: 'ever-plugin-tools',
      register(reg) {
        reg.get(ToolPoint).add({ tool: toolA });
      },
    });

    const store = new Map<string, unknown[]>();
    for (const p of [a, b]) p.register?.(fakeRegistrar(store));

    const skills = (store.get(SkillPoint.id) ?? []) as SkillContribution[];
    const tools = (store.get(ToolPoint.id) ?? []) as ToolContribution[];
    expect(skills.map((s) => s.skill.id)).toEqual(['query-postgres', 'understand-schema']);
    expect(tools.map((t) => t.tool.name)).toEqual(['lookup']);
  });
});

describe('authoring helpers are typed identity / pure builders (do no work)', () => {
  it('defineSkill returns its argument unchanged (referential identity)', () => {
    const input: SkillRef = {
      id: 's',
      manifest: { name: 's', description: 'd' },
      loadBody: async () => ({ instructions: '' }),
    };
    expect(defineSkill(input)).toBe(input);
  });

  it('defineTool returns its argument unchanged and never invokes execute', () => {
    let called = false;
    const input: ToolDef = {
      name: 't',
      source: 'wired',
      inputSchema: anySchema,
      execute: () => {
        called = true;
        return null;
      },
    };
    expect(defineTool(input)).toBe(input);
    expect(called).toBe(false); // authoring runs nothing.
  });

  it('StopCondition builders produce the budget terminators (default stepCountIs(20))', () => {
    expect(stepCountIs(20)).toEqual({ kind: 'stepCount', n: 20 });
    expect(hasToolCall('finish')).toEqual({ kind: 'hasToolCall', name: 'finish' });
    expect(isLoopFinished()).toEqual({ kind: 'isLoopFinished' });
  });
});

describe('placement policy authoring (026)', () => {
  it('definePlacementOptIn / definePlacementPolicy are typed identity (no defaults injected)', () => {
    const optIn = { placement: 'client' as const, profile: 'strict' as const };
    expect(definePlacementOptIn(optIn)).toBe(optIn);

    const policy = {
      clientExecution: 'deny' as const,
      allowedExecutionProfiles: ['standard' as const],
      placementFloor: PLACEMENT_FLOOR,
    };
    expect(definePlacementPolicy(policy)).toBe(policy);
  });

  it('the default placement is server-edge and the floor is frozen + all-true (no-iframe, gate-first)', () => {
    expect(DEFAULT_EXECUTION_PLACEMENT).toBe('server-edge');
    expect(PLACEMENT_FLOOR).toEqual({
      noIframeEver: true,
      gateBeforeExecution: true,
      noClientExecOfUnclearedOutput: true,
      ladderNeverDowngradesIsolation: true,
    });
    expect(Object.isFrozen(PLACEMENT_FLOOR)).toBe(true);
  });
});
