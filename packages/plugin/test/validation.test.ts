/**
 * Runtime behavior tests for the ADDITIVE input-validation guards, immutability hardening, and the
 * new helper/constant exports added to @ever-zero/plugin's authoring helpers.
 *
 * Every helper in this package is a typed-identity / pure-value builder (the same discipline as
 * `definePlugin`, §73): it does NO work and returns its argument (or a fresh constant) unchanged for
 * well-formed input. These tests assert two things at once:
 *   1. Backward compatibility — a well-formed call still returns the SAME object (referential
 *      identity preserved) and injects no defaults, exactly as before.
 *   2. The new guards — a malformed call now throws a clear, attributed `TypeError` at the authoring
 *      site instead of silently producing an unusable token / skill / tool / placement policy.
 *
 * These guards only ever fire on input that the prior code would have turned into a latent runtime
 * failure far from the source; no previously-valid call changes behavior.
 */

import { describe, expect, it } from 'vitest';
import {
  definePlugin,
  defineToken,
  definePoint,
  defineSkill,
  defineTool,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  isStopTool,
  isValidSkillName,
  isValidSkillDescription,
  isConventionalTokenId,
  definePlacementOptIn,
  definePlacementPolicy,
  SKILL_NAME_PATTERN,
  SKILL_NAME_MAX,
  SKILL_DESCRIPTION_MAX,
  TOOL_SOURCES,
  DEFAULT_STEP_COUNT,
  defaultStopCondition,
  TOKEN_ID_PATTERN,
  PLACEMENT_FLOOR,
  EXECUTION_PLACEMENTS,
  PLACEMENT_OPT_IN_TARGETS,
  CLIENT_BOUNDARIES,
  CLIENT_EXECUTIONS,
  EXECUTION_PROFILE_NAMES,
  DataSourceRef,
  ProtocolPoint,
  type SkillRef,
  type ToolDef,
  type StandardSchema,
} from '../src/index.js';

const anySchema = {} as unknown as StandardSchema<unknown>;

// ---------------------------------------------------------------------------
// Tokens & points — usable-id guard + immutability + the advisory convention helper.
// ---------------------------------------------------------------------------

describe('defineToken / definePoint: usable-id guard + frozen result', () => {
  it('accepts any non-empty id and returns a frozen { id } object (unchanged behavior + hardening)', () => {
    const ref = defineToken<{ x: number }>('ever.test');
    expect(ref.id).toBe('ever.test');
    expect(Object.keys(ref)).toEqual(['id']); // still just the id at runtime.
    expect(Object.isFrozen(ref)).toBe(true); // hardened: the selection key cannot be mutated.

    const point = definePoint<{ y: number }>('ever.test.point');
    expect(Object.isFrozen(point)).toBe(true);
  });

  it('a non-conventional but non-empty id is still accepted (validation is advisory, not enforced)', () => {
    const ref = defineToken('Not.Conventional_Id');
    expect(ref.id).toBe('Not.Conventional_Id'); // accepted unchanged — no regression for custom ids.
  });

  it('rejects an empty or non-string id with a clear TypeError (token AND point)', () => {
    expect(() => defineToken('')).toThrow(/non-empty string/);
    expect(() => definePoint('')).toThrow(/non-empty string/);
    // @ts-expect-error deliberately passing a non-string to exercise the runtime guard.
    expect(() => defineToken(42)).toThrow(/non-empty string/);
  });
});

describe('isConventionalTokenId / TOKEN_ID_PATTERN (advisory convention)', () => {
  it('accepts dotted lowercase namespaces and flags ids that break the convention', () => {
    expect(isConventionalTokenId('ever.datasource')).toBe(true);
    expect(isConventionalTokenId('acme.payments.v2')).toBe(true);
    expect(isConventionalTokenId('Ever.Datasource')).toBe(false); // uppercase
    expect(isConventionalTokenId('has space')).toBe(false);
    expect(TOKEN_ID_PATTERN.test('ever.git')).toBe(true);
  });

  it('every predefined ref/point id follows the convention', () => {
    expect(isConventionalTokenId(DataSourceRef.id)).toBe(true);
    expect(isConventionalTokenId(ProtocolPoint.id)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// definePlugin — required-name guard (still referential identity for valid plugins).
// ---------------------------------------------------------------------------

describe('definePlugin: required-name guard (additive, identity preserved)', () => {
  it('returns the same object for a valid plugin (no regression)', () => {
    const input = { name: 'ever-plugin-ok' };
    expect(definePlugin(input)).toBe(input);
    expect(Object.keys(input)).toEqual(['name']); // no defaults injected.
  });

  it('throws for an empty name or a non-object argument', () => {
    expect(() => definePlugin({ name: '' })).toThrow(/non-empty `name`/);
    // @ts-expect-error null is not a EverPlugin — exercises the runtime guard.
    expect(() => definePlugin(null)).toThrow(/plugin object/);
  });
});

// ---------------------------------------------------------------------------
// defineSkill — malformed-skill guard + open Agent-Skills validators.
// ---------------------------------------------------------------------------

describe('defineSkill: malformed-skill guard (additive, identity preserved)', () => {
  const valid: SkillRef = {
    id: 'query-postgres',
    manifest: { name: 'query-postgres', description: 'Query a Postgres database.' },
    loadBody: async () => ({ instructions: '' }),
  };

  it('returns the same object for a well-formed skill', () => {
    expect(defineSkill(valid)).toBe(valid);
  });

  it('rejects a null / non-object skill argument (the top-level guard)', () => {
    // The `skill === null || typeof skill !== 'object'` arm — the message names what was received.
    expect(() => defineSkill(null as unknown as SkillRef)).toThrow(/requires a skill object \(got null\)/);
    expect(() => defineSkill(undefined as unknown as SkillRef)).toThrow(
      /requires a skill object \(got undefined\)/,
    );
    expect(() => defineSkill('nope' as unknown as SkillRef)).toThrow(
      /requires a skill object \(got string\)/,
    );
  });

  it('rejects a bad id / name / description / loadBody', () => {
    expect(() => defineSkill({ ...valid, id: '' })).toThrow(/non-empty string `id`/);
    expect(() => defineSkill({ ...valid, manifest: { name: 'Bad Name', description: 'd' } })).toThrow(
      /invalid manifest.name/,
    );
    expect(() => defineSkill({ ...valid, manifest: { name: 'ok', description: '' } })).toThrow(
      /invalid manifest.description/,
    );
    expect(() =>
      // @ts-expect-error loadBody must be a function — exercises the runtime guard.
      defineSkill({ ...valid, loadBody: undefined }),
    ).toThrow(/loadBody/);
  });
});

describe('skill validators mirror the open Agent-Skills constraints', () => {
  it('isValidSkillName follows /^[a-z0-9-]{1,64}$/', () => {
    expect(SKILL_NAME_PATTERN.source).toBe('^[a-z0-9-]{1,64}$');
    expect(SKILL_NAME_MAX).toBe(64);
    expect(isValidSkillName('query-postgres')).toBe(true);
    expect(isValidSkillName('a'.repeat(SKILL_NAME_MAX))).toBe(true);
    expect(isValidSkillName('Query')).toBe(false);
    expect(isValidSkillName('a'.repeat(SKILL_NAME_MAX + 1))).toBe(false);
    expect(isValidSkillName('')).toBe(false);
  });

  it('isValidSkillDescription is non-empty and ≤ 1024 chars', () => {
    expect(SKILL_DESCRIPTION_MAX).toBe(1024);
    expect(isValidSkillDescription('ok')).toBe(true);
    expect(isValidSkillDescription('x'.repeat(SKILL_DESCRIPTION_MAX))).toBe(true);
    expect(isValidSkillDescription('')).toBe(false);
    expect(isValidSkillDescription('x'.repeat(SKILL_DESCRIPTION_MAX + 1))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// defineTool — malformed-tool guard + isStopTool + TOOL_SOURCES.
// ---------------------------------------------------------------------------

describe('defineTool: malformed-tool guard (additive, identity preserved, never invokes execute)', () => {
  it('returns the same object and does not run execute', () => {
    let ran = false;
    const tool: ToolDef = {
      name: 't',
      source: 'plugin',
      inputSchema: anySchema,
      execute: () => {
        ran = true;
        return null;
      },
    };
    expect(defineTool(tool)).toBe(tool);
    expect(ran).toBe(false);
  });

  it('rejects a null / non-object tool argument (the top-level guard)', () => {
    // The `tool === null || typeof tool !== 'object'` arm — the message names what was received.
    expect(() => defineTool(null as unknown as ToolDef)).toThrow(/requires a tool object \(got null\)/);
    expect(() => defineTool(undefined as unknown as ToolDef)).toThrow(
      /requires a tool object \(got undefined\)/,
    );
    expect(() => defineTool(42 as unknown as ToolDef)).toThrow(/requires a tool object \(got number\)/);
  });

  it('rejects a bad name / missing inputSchema / unknown source / non-callable execute', () => {
    expect(() => defineTool({ name: '', source: 'plugin', inputSchema: anySchema })).toThrow(
      /non-empty string `name`/,
    );
    expect(() =>
      // @ts-expect-error inputSchema is required — exercises the runtime guard.
      defineTool({ name: 't', source: 'plugin' }),
    ).toThrow(/inputSchema/);
    expect(() =>
      // @ts-expect-error 'bogus' is not a ToolSource — exercises the runtime guard.
      defineTool({ name: 't', source: 'bogus', inputSchema: anySchema }),
    ).toThrow(/invalid `source`/);
    expect(() =>
      // @ts-expect-error execute must be callable when present.
      defineTool({ name: 't', source: 'wired', inputSchema: anySchema, execute: 'nope' }),
    ).toThrow(/non-callable `execute`/);
  });

  it('isStopTool narrows an execute-less tool as a stop signal', () => {
    const stop = defineTool({ name: 'finish', source: 'capability', inputSchema: anySchema });
    const callable = defineTool({
      name: 'run',
      source: 'plugin',
      inputSchema: anySchema,
      execute: async () => 1,
    });
    expect(isStopTool(stop)).toBe(true);
    expect(isStopTool(callable)).toBe(false);
  });

  it('TOOL_SOURCES enumerates exactly the three legal sources', () => {
    expect([...TOOL_SOURCES]).toEqual(['plugin', 'capability', 'wired']);
  });
});

// ---------------------------------------------------------------------------
// StopCondition builders — budget guard + the default constant.
// ---------------------------------------------------------------------------

describe('StopCondition builders: budget guard + defaults', () => {
  it('stepCountIs accepts a non-negative integer and rejects fractional / negative / NaN', () => {
    expect(stepCountIs(20)).toEqual({ kind: 'stepCount', n: 20 });
    expect(stepCountIs(0)).toEqual({ kind: 'stepCount', n: 0 });
    expect(() => stepCountIs(1.5)).toThrow(/non-negative integer/);
    expect(() => stepCountIs(-1)).toThrow(/non-negative integer/);
    expect(() => stepCountIs(Number.NaN)).toThrow(/non-negative integer/);
  });

  it('the default budget constant + value match stepCountIs(20)', () => {
    expect(DEFAULT_STEP_COUNT).toBe(20);
    expect(defaultStopCondition).toEqual({ kind: 'stepCount', n: 20 });
  });

  it('hasToolCall requires a non-empty name; isLoopFinished is constant', () => {
    expect(hasToolCall('finish')).toEqual({ kind: 'hasToolCall', name: 'finish' });
    expect(() => hasToolCall('')).toThrow(/non-empty tool name/);
    expect(isLoopFinished()).toEqual({ kind: 'isLoopFinished' });
  });
});

// ---------------------------------------------------------------------------
// Placement helpers — opt-in / policy guards + the runtime-mirror constants.
// ---------------------------------------------------------------------------

describe('placement helpers: guards + runtime-mirror constants', () => {
  it('definePlacementOptIn returns the same object for a valid opt-in (identity, no defaults)', () => {
    const optIn = { placement: 'client' as const, profile: 'strict' as const };
    expect(definePlacementOptIn(optIn)).toBe(optIn);
    expect(Object.keys(optIn)).toEqual(['placement', 'profile']); // nothing injected.
  });

  it('definePlacementOptIn accepts a profile-less client opt-in (profile is optional, no regression)', () => {
    const optIn = { placement: 'client' as const };
    expect(definePlacementOptIn(optIn)).toBe(optIn);
  });

  it('definePlacementOptIn rejects unknown placement / clientExecution / profile', () => {
    // @ts-expect-error 'cloud' is not a placement — exercises the runtime guard.
    expect(() => definePlacementOptIn({ placement: 'cloud' })).toThrow(/is not one of/);
    expect(() =>
      // @ts-expect-error 'allow-anything' is not a ClientExecution.
      definePlacementOptIn({ placement: 'client', clientExecution: 'allow-anything' }),
    ).toThrow(/clientExecution/);
    expect(() =>
      // @ts-expect-error 'sandbox-iframe' is not representable (no-iframe rule, FR-017).
      definePlacementOptIn({ placement: 'client', allowedExecutionProfiles: ['sandbox-iframe'] }),
    ).toThrow(/not a representable execution profile/);
  });

  it('definePlacementPolicy returns the same object and rejects a malformed policy', () => {
    const policy = {
      clientExecution: 'deny' as const,
      allowedExecutionProfiles: ['standard' as const],
      placementFloor: PLACEMENT_FLOOR,
    };
    expect(definePlacementPolicy(policy)).toBe(policy);

    // Each malformed policy is cast to the param type so the *runtime* guard is what's exercised
    // (the compile-time rejection of these exact shapes is asserted in the .test-d files).
    const noFloor = {
      clientExecution: 'deny',
      allowedExecutionProfiles: [],
    } as unknown as Parameters<typeof definePlacementPolicy>[0];
    expect(() => definePlacementPolicy(noFloor)).toThrow(/placementFloor/);

    const badExec = {
      clientExecution: 'nope',
      allowedExecutionProfiles: [],
      placementFloor: PLACEMENT_FLOOR,
    } as unknown as Parameters<typeof definePlacementPolicy>[0];
    expect(() => definePlacementPolicy(badExec)).toThrow(/clientExecution/);
  });

  it('the runtime-mirror constants enumerate the unions and are frozen (no iframe anywhere)', () => {
    expect([...EXECUTION_PLACEMENTS]).toEqual(['server-edge', 'server-sandbox', 'client']);
    expect([...PLACEMENT_OPT_IN_TARGETS]).toEqual([
      'server-edge',
      'server-sandbox',
      'client',
      'auto',
    ]);
    expect([...CLIENT_BOUNDARIES]).toEqual(['worker', 'worker-quickjs', 'worker-ses']);
    expect([...CLIENT_EXECUTIONS]).toEqual(['deny', 'allow-worker', 'allow-worker-quickjs']);
    expect([...EXECUTION_PROFILE_NAMES]).toEqual([
      'standard',
      'sandbox-worker',
      'sandbox-shadowrealm',
      'isolated-vm',
    ]);
    // The no-iframe rule by construction: no constant names an iframe.
    expect(EXECUTION_PROFILE_NAMES).not.toContain('sandbox-iframe' as never);
    expect(CLIENT_BOUNDARIES.every((b) => b.startsWith('worker'))).toBe(true);
    for (const c of [EXECUTION_PLACEMENTS, CLIENT_BOUNDARIES, CLIENT_EXECUTIONS, EXECUTION_PROFILE_NAMES]) {
      expect(Object.isFrozen(c)).toBe(true);
    }
  });
});
