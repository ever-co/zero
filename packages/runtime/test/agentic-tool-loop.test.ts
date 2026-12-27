/**
 * Budgeted render-time tool loop + the agentic primitives (027-agentic-primitives, §16b / §9.1).
 *
 * Exercises the REAL `ToolLoop`, the §58 gate, the stop-condition constructors, Skills progressive
 * disclosure, the unstorage-backed MemoryStore, and the render-time assembly. Every external (the
 * model stepper, the policy gate, the storage driver) is an in-process fake — no model, no network,
 * no MCP, no filesystem. The loop ALWAYS ends in a structured Output and is ALWAYS bounded (FR-013/15).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  ToolLoop,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  DEFAULT_STOP,
  DEFAULT_STEP_BUDGET,
  ALLOW_ALL_GATE,
  clearGate,
  denyAllGate,
  isAllowed,
  isValidSkillManifest,
  validateSkillManifest,
  disclosureMetadata,
  activateSkill,
  openBundled,
  createMemoryStore,
  normalizeMemoryPath,
  memoryIsGrounding,
  assembleAgenticGenOpts,
  needsToolLoop,
  runAgenticRender,
  toolsBySource,
  allToolsHaveKnownSource,
  isValidStepCount,
  isStopCondition,
  resolveStopCondition,
} from '../src/index.js';
import type {
  ModelStep,
  ModelStepper,
  PolicyGate,
  SkillRef,
  ToolDef,
  ToolSet,
  UnstorageLike,
} from '../src/index.js';

/** A scripted model stepper — returns the queued steps in order, then a terminal output. */
function scriptedStepper(steps: ModelStep[], finalOutput: unknown = { type: 'Page' }): ModelStepper {
  let i = 0;
  return {
    async step() {
      if (i < steps.length) return steps[i++]!;
      return { toolCalls: [], output: finalOutput };
    },
  };
}

function tool(name: string, execute?: ToolDef['execute']): ToolDef {
  const def: ToolDef = {
    name,
    inputSchema: { '~standard': { version: 1, vendor: 'test', validate: (v) => ({ value: v }) } } as ToolDef['inputSchema'],
    source: 'plugin',
  };
  if (execute) def.execute = execute;
  return def;
}

describe('ToolLoop — the budgeted render loop (027 §16b.3)', () => {
  it('runs call → execute-tools → feed-results → output, ending in a structured Output (FR-015)', async () => {
    const exec = vi.fn(async () => ({ rows: 3 }));
    const tools: ToolSet = { query: tool('query', exec) };
    const stepper = scriptedStepper(
      [{ toolCalls: [{ name: 'query', input: { sql: 'select 1' } }] }],
      { type: 'Page', props: { rows: 3 } },
    );
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run('prompt', { tools, stopWhen: stepCountIs(10) });

    expect(exec).toHaveBeenCalledOnce();
    expect(result.termination).toBe('output');
    expect(result.output).toEqual({ type: 'Page', props: { rows: 3 } });
    expect(result.steps).toBe(2); // one tool step, one output step
  });

  it('is bounded: stops at the trajectory budget and still returns a structured Output (FR-013)', async () => {
    // A stepper that ALWAYS wants another tool call — without a budget it would thrash forever.
    const tools: ToolSet = { loopy: tool('loopy', async () => 'again') };
    const neverStops: ModelStepper = {
      async step() {
        return { toolCalls: [{ name: 'loopy', input: {} }] };
      },
    };
    const loop = new ToolLoop(neverStops, ALLOW_ALL_GATE);
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(3) });

    expect(result.termination).toBe('budget');
    expect(result.steps).toBe(3); // capped at the budget — never unbounded
    // The output is still a structured object (empty when none was captured), never free-form.
    expect(typeof result.output).toBe('object');
  });

  it('a denied tool DEGRADES (its result is omitted) rather than crashing (FR-014/FR-021)', async () => {
    const denyGate: PolicyGate = { async check() { return { allow: false, reason: 'banned' }; } };
    const exec = vi.fn(async () => 'secret');
    const tools: ToolSet = { danger: tool('danger', exec) };
    const stepper = scriptedStepper(
      [{ toolCalls: [{ name: 'danger', input: {} }] }],
      { type: 'Page' },
    );
    const loop = new ToolLoop(stepper, denyGate);
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });

    // the tool was gated OUT — execute never ran — but the render did not crash.
    expect(exec).not.toHaveBeenCalled();
    expect(result.termination).toBe('output');
  });

  it('a tool WITHOUT execute is a stop signal (the model emits the call, the loop ends)', async () => {
    const tools: ToolSet = { finalize: tool('finalize') }; // no execute
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'finalize', input: {} }] }]);
    const loop = new ToolLoop(stepper);
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(result.termination).toBe('tool-without-execute');
  });

  it('hasToolCall(name) stops once the named tool is requested', async () => {
    const tools: ToolSet = { commit: tool('commit', async () => 'ok') };
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'commit', input: {} }] }]);
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run('p', { tools, stopWhen: hasToolCall('commit') });
    expect(result.termination).toBe('stop-signal');
  });

  it('prepareStep restricts the active tool set per step (§16b.3 context engineering)', async () => {
    const allowed = vi.fn(async () => 'a');
    const blocked = vi.fn(async () => 'b');
    const tools: ToolSet = { allowed: tool('allowed', allowed), blocked: tool('blocked', blocked) };
    // The model asks for BOTH, but prepareStep only activates 'allowed' this step.
    const stepper = scriptedStepper([
      { toolCalls: [{ name: 'allowed', input: {} }, { name: 'blocked', input: {} }] },
    ]);
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    await loop.run('p', {
      tools,
      stopWhen: stepCountIs(5),
      prepareStep: () => ({ activeTools: ['allowed'] }),
    });
    expect(allowed).toHaveBeenCalledOnce();
    expect(blocked).not.toHaveBeenCalled(); // restricted out of the active set
  });
});

describe('stop conditions (027 §9.1)', () => {
  it('constructs the three terminators with the documented default budget', () => {
    expect(stepCountIs(5)).toEqual({ kind: 'stepCount', n: 5 });
    expect(hasToolCall('x')).toEqual({ kind: 'hasToolCall', name: 'x' });
    expect(isLoopFinished()).toEqual({ kind: 'isLoopFinished' });
    expect(DEFAULT_STEP_BUDGET).toBe(20);
    expect(DEFAULT_STOP).toEqual({ kind: 'stepCount', n: 20 });
  });
});

describe('the §58 gate hook (027 §58, FR-014/021)', () => {
  it('allows everything through ALLOW_ALL_GATE; an undefined gate is an allow', async () => {
    expect(await clearGate(ALLOW_ALL_GATE, { kind: 'tool', tool: 't' })).toEqual({ allow: true });
    expect(await clearGate(undefined, { kind: 'tool', tool: 't' })).toEqual({ allow: true });
  });

  it('a gate that THROWS fails closed (deny), never an accidental allow (P6)', async () => {
    const boom: PolicyGate = { async check() { throw new Error('gate down'); } };
    const d = await clearGate(boom, { kind: 'memory', op: 'write', path: '/memory/x' });
    expect(d.allow).toBe(false);
    expect(d.reason).toContain('gate-error');
  });
});

describe('Skills — progressive disclosure (027 §16b.1)', () => {
  const valid: SkillRef = {
    id: 'query-postgres',
    manifest: { name: 'query-postgres', description: 'Query a Postgres database with SQL.' },
    async loadBody() {
      return { instructions: 'BODY', bundled: [{ path: 'run.sh', kind: 'script', open: async () => new TextEncoder().encode('#!/bin/sh') }] };
    },
  };

  it('validates the Agent-Skills front-matter (name pattern + description bounds, FR-004)', () => {
    expect(isValidSkillManifest(valid.manifest)).toBe(true);
    expect(isValidSkillManifest({ name: 'BadCaps', description: 'x' })).toBe(false);
    expect(isValidSkillManifest({ name: 'ok', description: '' })).toBe(false);
    expect(isValidSkillManifest({ name: 'ok', description: 'x'.repeat(1025) })).toBe(false);
  });

  it('level-1 disclosure puts ONLY name+description in the prompt (the body is lazy)', () => {
    const meta = disclosureMetadata([valid]);
    expect(meta).toBe('query-postgres: Query a Postgres database with SQL.');
    expect(meta).not.toContain('BODY'); // the body is NOT loaded at level 1
  });

  it('activateSkill loads the body (level 2) under the gate; deny degrades to undefined (FR-021)', async () => {
    const body = await activateSkill(valid, ALLOW_ALL_GATE);
    expect(body?.instructions).toBe('BODY');
    const denied = await activateSkill(valid, { async check() { return { allow: false }; } });
    expect(denied).toBeUndefined();
  });

  it('openBundled runs a level-3 resource only when the gate allows (FR-014)', async () => {
    const body = await valid.loadBody();
    const bytes = await openBundled(valid, body, 'run.sh', ALLOW_ALL_GATE);
    expect(new TextDecoder().decode(bytes!)).toBe('#!/bin/sh');
    const denied = await openBundled(valid, body, 'run.sh', { async check() { return { allow: false }; } });
    expect(denied).toBeUndefined();
    // a missing resource is undefined, never a throw.
    expect(await openBundled(valid, body, 'nope.sh', ALLOW_ALL_GATE)).toBeUndefined();
  });
});

describe('Memory — gated unstorage CRUD (027 §16b.2)', () => {
  function fakeStorage(): UnstorageLike {
    const m = new Map<string, string>();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => { m.set(k, v); },
      removeItem: (k) => { m.delete(k); },
      getKeys: (base) => [...m.keys()].filter((k) => !base || k.startsWith(base)),
    };
  }

  it('round-trips read/write/delete and is NOT a grounding source (FR-007/009)', async () => {
    const store = createMemoryStore(fakeStorage(), { gate: ALLOW_ALL_GATE });
    expect(memoryIsGrounding).toBe(false);
    await store.write('/memory/notes.md', 'hello');
    expect(await store.read('/memory/notes.md')).toBe('hello');
    await store.delete('/memory/notes.md');
    expect(await store.read('/memory/notes.md')).toBeNull();
  });

  it('a denied gate degrades every op (read→null, write→no-op, list→[]), never a crash (FR-014/021)', async () => {
    const store = createMemoryStore(fakeStorage(), { gate: { async check() { return { allow: false }; } } });
    await store.write('/memory/x', 'v');
    expect(await store.read('/memory/x')).toBeNull();
    expect(await store.list('/memory')).toEqual([]);
  });
});

describe('render-time assembly (027 §16b, FR-002/017)', () => {
  it('assembles GenOpts; a render with no contributions is zero-cost (empty opts, no loop)', () => {
    expect(assembleAgenticGenOpts({})).toEqual({});
    expect(needsToolLoop({})).toBe(false);
  });

  it('a render WITH tools always gets a stopWhen so the loop is bounded (FR-013)', () => {
    const tools: ToolSet = { t: tool('t', async () => 1) };
    const opts = assembleAgenticGenOpts({ tools });
    expect(opts.tools).toBe(tools);
    expect(opts.stopWhen).toEqual(DEFAULT_STOP);
    expect(needsToolLoop(opts)).toBe(true);
  });

  it('config.enabled === false short-circuits to no primitives (FR-002)', () => {
    const tools: ToolSet = { t: tool('t', async () => 1) };
    expect(assembleAgenticGenOpts({ tools }, { enabled: false })).toEqual({});
  });

  it('runAgenticRender returns undefined when no tools are present (the plain path, FR-002)', async () => {
    const stepper = scriptedStepper([]);
    const out = await runAgenticRender({ prompt: 'p', stepper, contributions: {} });
    expect(out).toBeUndefined();
  });

  it('runAgenticRender drives the bounded loop when tools are present', async () => {
    const tools: ToolSet = { q: tool('q', async () => 'r') };
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'q', input: {} }] }], { type: 'Page' });
    const out = await runAgenticRender({
      prompt: 'p',
      stepper,
      contributions: { tools, gate: ALLOW_ALL_GATE },
    });
    expect(out?.termination).toBe('output');
  });

  it('toolsBySource groups the three tool sources (§16b.3, FR-012)', () => {
    const tools: ToolSet = {
      a: { ...tool('a'), source: 'plugin' },
      b: { ...tool('b'), source: 'capability' },
      c: { ...tool('c'), source: 'wired' },
    };
    const grouped = toolsBySource(tools);
    expect(grouped.plugin.map((t) => t.name)).toEqual(['a']);
    expect(grouped.capability.map((t) => t.name)).toEqual(['b']);
    expect(grouped.wired.map((t) => t.name)).toEqual(['c']);
  });
});

// ---------------------------------------------------------------------------
// Additive improvements (027) — guards, error budgeting, traversal-safety, telemetry
// ---------------------------------------------------------------------------

describe('stop-condition guards + resolver (027 §9.1, M0 parity)', () => {
  it('isValidStepCount accepts positive integers only', () => {
    expect(isValidStepCount(1)).toBe(true);
    expect(isValidStepCount(20)).toBe(true);
    expect(isValidStepCount(0)).toBe(false);
    expect(isValidStepCount(-3)).toBe(false);
    expect(isValidStepCount(1.5)).toBe(false);
    expect(isValidStepCount(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('isStopCondition validates the three discriminated terminators', () => {
    expect(isStopCondition(stepCountIs(5))).toBe(true);
    expect(isStopCondition(hasToolCall('x'))).toBe(true);
    expect(isStopCondition(isLoopFinished())).toBe(true);
    expect(isStopCondition({ kind: 'stepCount' })).toBe(false); // missing n
    expect(isStopCondition({ kind: 'nope' })).toBe(false);
    expect(isStopCondition(null)).toBe(false);
    expect(isStopCondition(42)).toBe(false);
  });

  it('resolveStopCondition falls back to DEFAULT_STOP, else passes through', () => {
    expect(resolveStopCondition(undefined)).toEqual(DEFAULT_STOP);
    expect(resolveStopCondition(stepCountIs(7))).toEqual({ kind: 'stepCount', n: 7 });
  });
});

describe('gate helpers (027 §58)', () => {
  it('denyAllGate denies everything with an attributable reason', async () => {
    const gate = denyAllGate('kill-switch');
    const d = await gate.check({ kind: 'tool', tool: 't' });
    expect(d.allow).toBe(false);
    expect(d.reason).toBe('kill-switch');
    expect(isAllowed(d)).toBe(false);
    expect(isAllowed({ allow: true })).toBe(true);
  });

  it('a denyAllGate degrades the whole tool loop (no tool runs, still structured output)', async () => {
    const exec = vi.fn(async () => 'secret');
    const tools: ToolSet = { danger: tool('danger', exec) };
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'danger', input: {} }] }], { type: 'Page' });
    const loop = new ToolLoop(stepper, denyAllGate());
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(exec).not.toHaveBeenCalled();
    expect(result.gateDenials).toBe(1);
    expect(result.termination).toBe('output');
  });
});

describe('ToolLoop — error resilience + telemetry (027 §9.1)', () => {
  it('a THROWING tool degrades (counted, not crashing) and the loop continues', async () => {
    const boom = vi.fn(async () => { throw new Error('tool blew up'); });
    const tools: ToolSet = { boom: tool('boom', boom) };
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'boom', input: {} }] }], { type: 'Page' });
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(boom).toHaveBeenCalledOnce();
    expect(result.toolErrors).toBe(1);
    expect(result.termination).toBe('output'); // degraded, never threw
  });

  it('maxToolErrors terminates the loop once the error budget is exhausted', async () => {
    const boom = vi.fn(async () => { throw new Error('x'); });
    const tools: ToolSet = { boom: tool('boom', boom) };
    const alwaysCalls: ModelStepper = {
      async step() { return { toolCalls: [{ name: 'boom', input: {} }] }; },
    };
    const loop = new ToolLoop(alwaysCalls, ALLOW_ALL_GATE, { maxToolErrors: 2 });
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(50) });
    expect(result.termination).toBe('tool-error-budget');
    expect(result.toolErrors).toBe(3); // exceeds the budget of 2 → terminate
    expect(typeof result.output).toBe('object');
  });

  it('feedToolErrors surfaces an error-tagged result back to the model', async () => {
    const boom = tool('boom', async () => { throw new Error('kaboom'); });
    const tools: ToolSet = { boom };
    let seen: unknown[] = [];
    const stepper: ModelStepper = {
      async step({ toolResults }) {
        if (toolResults.length === 0) return { toolCalls: [{ name: 'boom', input: {} }] };
        seen = toolResults.map((r) => r);
        return { toolCalls: [], output: { type: 'Page' } };
      },
    };
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE, { feedToolErrors: true });
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(result.termination).toBe('output');
    expect(seen).toEqual([{ name: 'boom', output: { error: 'kaboom' }, isError: true }]);
  });

  it('a configurable defaultStepBudget bounds a run with no stopWhen', async () => {
    const tools: ToolSet = { loopy: tool('loopy', async () => 'again') };
    const neverStops: ModelStepper = {
      async step() { return { toolCalls: [{ name: 'loopy', input: {} }] }; },
    };
    const loop = new ToolLoop(neverStops, ALLOW_ALL_GATE, { defaultStepBudget: 4 });
    // omit stopWhen → falls back to the configured default budget (4).
    const result = await loop.run('p', { tools } as never);
    expect(result.termination).toBe('budget');
    expect(result.steps).toBe(4);
  });

  it('onStep observer fires per step and never affects loop control even if it throws', async () => {
    const calls: number[] = [];
    const tools: ToolSet = { q: tool('q', async () => 'r') };
    const stepper = scriptedStepper([{ toolCalls: [{ name: 'q', input: {} }] }], { type: 'Page' });
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE, {
      onStep: ({ step }) => { calls.push(step); throw new Error('observer boom'); },
    });
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(result.termination).toBe('output');
    expect(calls.length).toBeGreaterThan(0); // observed, but its throw was swallowed
  });

  it('telemetry counts tool calls across the run (additive ToolLoopResult fields)', async () => {
    const tools: ToolSet = { a: tool('a', async () => 1), b: tool('b', async () => 2) };
    const stepper = scriptedStepper(
      [{ toolCalls: [{ name: 'a', input: {} }, { name: 'b', input: {} }] }],
      { type: 'Page' },
    );
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run('p', { tools, stopWhen: stepCountIs(5) });
    expect(result.toolCalls).toBe(2);
    expect(result.toolErrors).toBe(0);
    expect(result.gateDenials).toBe(0);
  });
});

describe('Skills — manifest issue reporting + dedupe (027 §16b.1)', () => {
  it('validateSkillManifest surfaces the SPECIFIC failure reasons', () => {
    expect(validateSkillManifest({ name: 'ok-name', description: 'fine' })).toEqual([]);
    expect(validateSkillManifest({ name: '', description: 'x' })).toContain('name-empty');
    expect(validateSkillManifest({ name: 'BadCaps', description: 'x' })).toContain('name-pattern');
    expect(validateSkillManifest({ name: 'ok', description: '' })).toContain('description-empty');
    expect(validateSkillManifest({ name: 'ok', description: 'x'.repeat(1025) }))
      .toContain('description-too-long');
    // a malformed (non-string) manifest is reported, never throws.
    expect(validateSkillManifest({ name: 123 as never, description: null as never }).length)
      .toBeGreaterThan(0);
  });

  it('disclosureMetadata dedupes by name and drops invalid manifests', () => {
    const a: SkillRef = {
      id: 'a', manifest: { name: 'a', description: 'A' }, async loadBody() { return { instructions: '' }; },
    };
    const aDup: SkillRef = {
      id: 'a2', manifest: { name: 'a', description: 'A-again' }, async loadBody() { return { instructions: '' }; },
    };
    const bad: SkillRef = {
      id: 'bad', manifest: { name: 'BadCaps', description: 'x' }, async loadBody() { return { instructions: '' }; },
    };
    expect(disclosureMetadata([a, aDup, bad])).toBe('a: A'); // first wins, invalid dropped
  });

  it('activateSkill refuses an invalid manifest and degrades a throwing loadBody', async () => {
    const invalid: SkillRef = {
      id: 'x', manifest: { name: 'BadCaps', description: 'x' }, async loadBody() { return { instructions: 'B' }; },
    };
    expect(await activateSkill(invalid, ALLOW_ALL_GATE)).toBeUndefined();
    const throwing: SkillRef = {
      id: 'y', manifest: { name: 'y', description: 'Y' }, async loadBody() { throw new Error('io'); },
    };
    expect(await activateSkill(throwing, ALLOW_ALL_GATE)).toBeUndefined(); // degrade, no crash
  });
});

describe('Memory — traversal-safe path normalization (027 §16b.2, Principle 5)', () => {
  it('normalizeMemoryPath strips the /memory prefix and resolves "." / empty segments', () => {
    expect(normalizeMemoryPath('/memory/notes.md')).toBe('notes.md');
    expect(normalizeMemoryPath('memory/sub/a.md')).toBe('sub/a.md');
    expect(normalizeMemoryPath('/memory/./a//b.md')).toBe('a/b.md');
    expect(normalizeMemoryPath('/memory/')).toBe('');
  });

  it('a "../" traversal can NEVER escape the /memory scope', () => {
    expect(normalizeMemoryPath('/memory/../../etc/passwd')).toBe('etc/passwd');
    expect(normalizeMemoryPath('/memory/a/../../b.md')).toBe('b.md');
    expect(normalizeMemoryPath('../../../secret')).toBe('secret');
  });

  it('a throwing storage driver degrades every op instead of crashing (FR-021)', async () => {
    const boom: UnstorageLike = {
      getItem() { throw new Error('driver down'); },
      setItem() { throw new Error('driver down'); },
      removeItem() { throw new Error('driver down'); },
      getKeys() { throw new Error('driver down'); },
    };
    const store = createMemoryStore(boom, { gate: ALLOW_ALL_GATE });
    expect(await store.read('/memory/x')).toBeNull();
    await expect(store.write('/memory/x', 'v')).resolves.toBeUndefined();
    expect(await store.list('/memory')).toEqual([]);
  });
});

describe('render-time assembly — tool-source guard (027 §16b.3)', () => {
  it('allToolsHaveKnownSource validates the three canonical sources', () => {
    const ok: ToolSet = { a: { ...tool('a'), source: 'plugin' } };
    expect(allToolsHaveKnownSource(ok)).toBe(true);
    const bad: ToolSet = { b: { ...tool('b'), source: 'rogue' as never } };
    expect(allToolsHaveKnownSource(bad)).toBe(false);
    // toolsBySource skips an unknown source rather than crashing.
    const grouped = toolsBySource(bad);
    expect(grouped.plugin).toEqual([]);
  });
});
