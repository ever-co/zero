/**
 * @ever-zero/kernel — resolve-once-at-boot of the always-on layout seam + observability emit (036; T026/T041).
 *
 * The layout is resolved ONCE at boot, BEFORE provider/runtime selection, and frozen for the
 * process lifetime (the contract: "resolved once at boot, before provider/runtime selection").
 * U5 wires the kernel layer that:
 *   - calls the U4 read-only recognizer ONCE and folds it through the U3 pure assembler,
 *   - emits one `ever.layout.binding` event per bound concept on the EXISTING ObservabilityPoint
 *     (no new telemetry channel; the sinks accumulated on `ever.observability` receive it),
 *   - returns the frozen `ProjectLayout` + `LayoutResolution` (configName + overridden concepts),
 *   - is always-on: there is no `providers:`/`layout:`-as-selection entry that picks it, and it
 *     never calls a model / opens the network (creds-free, offline-deterministic).
 *
 * These tests drive `resolveProjectLayout` directly against committed static fixtures + a scripted
 * observability sink, then assert the boot integration in root-still-works / select-layout-intake.
 *
 * NATIVE spec => GENERIC phrasing only (no product names).
 *
 * @ever-zero/kernel · packages/kernel/test/layout-resolve.test.ts
 */
import { describe, it, expect } from 'vitest';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveProjectLayout } from '../src/lifecycle/layout-resolve.js';
import { Selection } from '../src/config/select.js';
import { Registry } from '../src/registry/registry.js';
import { extensionPoint } from '../src/registry/token.js';
import type {
  ObservabilityContribution,
  Event,
  LayoutOverrides,
  Concept,
} from '@ever-zero/core';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures', 'layout');
const fx = (name: string): string => join(fixtures, name);

const ObservabilityPoint = extensionPoint<ObservabilityContribution>('ever.observability');

/** A scripted observability sink that records every event it is handed (no network, no model). */
function recordingSink(): { sink: ObservabilityContribution; events: Event[] } {
  const events: Event[] = [];
  return {
    events,
    sink: { name: 'test-recorder', emit: (e: Event) => void events.push(e) },
  };
}

function emptySelection(layout?: LayoutOverrides): Selection {
  return new Selection({ providers: {}, extensions: [], ...(layout ? { layout } : {}) });
}

describe('resolveProjectLayout — resolved ONCE, always-on (T026)', () => {
  it('produces a frozen ProjectLayout + LayoutResolution from a single read-only scan', async () => {
    const registry = new Registry();
    const resolution = await resolveProjectLayout({
      root: fx('greenfield-dotever'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: false,
    });

    expect(resolution.layout.root).toBe(fx('greenfield-dotever'));
    expect(resolution.layout.detected).toContain('ever');
    expect(resolution.layout.resolve('instructions')?.paths).toEqual(['.ever/instructions.md']);
    // Frozen for the process lifetime.
    expect(Object.isFrozen(resolution.layout)).toBe(true);
    expect(Object.isFrozen(resolution)).toBe(true);
    // No ever.yml override ⇒ no config name, no overridden concepts.
    expect(resolution.configName).toBeUndefined();
    expect(resolution.overridden).toEqual([]);
  });

  it('is always-on: needs NO `providers:`/`layout:`-as-selection entry to run', async () => {
    const registry = new Registry();
    // A bare empty selection (no runtime:, no providers:, no layout:) still resolves a layout.
    const resolution = await resolveProjectLayout({
      root: fx('absent-layout-target'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: false,
    });
    // greenfield fallback even with zero signals on disk.
    expect(resolution.layout.resolve('memory')?.source).toBe('default');
    expect(resolution.layout.resolve('memory')?.paths).toEqual(['.ever/memory/']);
  });
});

describe('resolveProjectLayout — observability emit on the EXISTING point (T041)', () => {
  it('emits one ever.layout.binding event per bound concept to every obs sink', async () => {
    const registry = new Registry();
    const a = recordingSink();
    const b = recordingSink();
    registry.contribute(ObservabilityPoint, a.sink);
    registry.contribute(ObservabilityPoint, b.sink);

    const resolution = await resolveProjectLayout({
      root: fx('greenfield-dotever'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: false,
    });

    // Every bound concept produced exactly one event, delivered to BOTH sinks. Count the actual
    // bound concepts off the resolution (every concept whose `resolve()` returns a binding).
    const allConcepts: Concept[] = [
      'instructions', 'memory', 'skills', 'tools', 'agents',
      'hooks', 'workflows', 'knowledge', 'channels', 'schedules',
    ];
    const bound = allConcepts.filter((c) => resolution.layout.resolve(c) !== undefined);
    expect(bound.length).toBeGreaterThan(0);
    expect(a.events.length).toBe(bound.length);
    expect(b.events.length).toBe(a.events.length);
    // Exactly one event per bound concept (no duplicates).
    expect(new Set(a.events.map((e) => e.concept)).size).toBe(bound.length);

    // The event shape is the pure ever.layout.binding projection (no new channel).
    const inst = a.events.find((e) => e.concept === 'instructions');
    expect(inst).toBeDefined();
    expect(inst?.name).toBe('ever.layout.binding');
    expect(inst?.path).toBe('.ever/instructions.md');
    expect(inst?.source).toBe('dotever');
    expect(inst?.overridden).toBe(false);
  });

  it('resolves cleanly (and emits nothing extra) when no obs sink is registered', async () => {
    const registry = new Registry();
    const resolution = await resolveProjectLayout({
      root: fx('greenfield-dotever'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: false,
    });
    expect(resolution.layout.resolve('instructions')).toBeDefined();
  });
});

describe('resolveProjectLayout — ever.yml layout: override is threaded (T026/FR-006)', () => {
  it('applies a host-parsed override and records the overridden concept + config name', async () => {
    const registry = new Registry();
    const rec = recordingSink();
    registry.contribute(ObservabilityPoint, rec.sink);

    const layout: LayoutOverrides = { memory: 'custom-memory/' };
    const resolution = await resolveProjectLayout({
      root: fx('greenfield-dotever'),
      selection: emptySelection(layout),
      registry,
      runtimePluginEnabled: false,
    });

    const mem = resolution.layout.resolve('memory');
    expect(mem?.paths).toEqual(['custom-memory/']);
    expect(mem?.source).toBe('config');
    expect(resolution.overridden).toContain('memory');
    expect(resolution.configName).toBe('ever.yml');

    // The overridden concept's event reports overridden:true on the existing point.
    const memEvent = rec.events.find((e) => e.concept === 'memory');
    expect(memEvent?.overridden).toBe(true);
    expect(memEvent?.source).toBe('config');
  });
});

describe('resolveProjectLayout — filesystem convention gated on runtime plugin (T026)', () => {
  it('does NOT recognize an agent/ subtree when no runtime plugin is enabled (OSS-only default)', async () => {
    const registry = new Registry();
    const resolution = await resolveProjectLayout({
      root: fx('agent-layout'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: false,
    });
    expect(resolution.layout.detected).not.toContain('filesystem');
  });

  it('recognizes the agent/ subtree when a runtime plugin IS enabled', async () => {
    const registry = new Registry();
    const resolution = await resolveProjectLayout({
      root: fx('agent-layout'),
      selection: emptySelection(),
      registry,
      runtimePluginEnabled: true,
    });
    expect(resolution.layout.detected).toContain('filesystem');
  });
});
