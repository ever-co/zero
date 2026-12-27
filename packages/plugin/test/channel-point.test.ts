/**
 * @ever-zero/plugin contribution-point + mirror-token test for the 038 inbound-channel seam (T008).
 *
 * Channel KINDS register as CONTRIBUTIONS ("what else?" — many accumulate, all run), NOT as a
 * provider ("which one?" — one wins). This asserts the RUNTIME surface of `ChannelKindPoint`
 * (stable `ever.channel-kind` id, phantom-erased, accumulates exactly like the other points) and
 * the COSMETIC `ever.channel` provider mirror (surface-consistency only; the kernel resolves the
 * @ever-zero/core `ChannelProviderRef`). The TYPE-level contract (a non-`ChannelKind` is rejected at the
 * `.add` site; the point is `ExtensionPoint<ChannelKind>`, distinct from a provider ref) is proven
 * in `channel-point.test-d.ts`.
 *
 * The contribution item type is `ChannelKind` — the item type the authoritative vendored contract
 * `docs/specs/038-channels/contracts/channels.ts` registers via `definePoint<ChannelKind>(
 * 'ever.channel-kind')` (line 63/65) — imported from @ever-zero/core, never forked (Principle 12).
 */

import { describe, it, expect } from 'vitest';
import {
  ChannelKindPoint,
  ChannelProviderRef,
  SkillPoint,
  AgentProviderRef,
  AgentRuntimeRef,
  definePlugin,
  defineToken,
  definePoint,
  type Registrar,
  type ExtensionPoint,
  type ChannelKind,
  type ChannelProvider,
  type ProviderRef,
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

// A minimal, transport-neutral kind fixture (generic "http" shape; no product name).
function fakeKind(name: string): ChannelKind {
  return {
    name,
    manifest: { allowAnonymous: false, secrets: ['INGEST_SIGNING_SECRET'] },
    authStrategies: [{ kind: 'shared-secret', authenticate: () => ({ result: 'reject' }) }],
    normalize: () => ({
      channel: name,
      sender: { verified: false, kind: 'human' },
      conversation: 'c-1',
      parts: [{ type: 'text', text: 'hi' }],
      raw: {},
      receivedAt: '2026-06-21T00:00:00.000Z',
    }),
    replier: () => ({ reply: () => undefined }),
  };
}

describe('@ever-zero/plugin ChannelKindPoint (038, FR-003)', () => {
  it('is an extension point with the stable "ever.channel-kind" id', () => {
    expect(ChannelKindPoint).toBeDefined();
    expect(ChannelKindPoint.id).toBe('ever.channel-kind');
  });

  it('carries the id and nothing else at runtime (phantom type is erased) and is frozen', () => {
    expect(Object.keys(ChannelKindPoint)).toEqual(['id']);
    expect(Object.isFrozen(ChannelKindPoint)).toBe(true);
  });

  it('has an id distinct from the other points (e.g. ever.skill)', () => {
    expect(ChannelKindPoint.id).not.toBe(SkillPoint.id);
  });

  it('accumulates every kind from multiple plugins (all kept, none overrides)', () => {
    const a = definePlugin({
      name: 'ever-plugin-channel-http',
      register(reg) {
        reg.get(ChannelKindPoint).add(fakeKind('http'));
      },
    });
    const b = definePlugin({
      name: 'ever-plugin-channel-webhook',
      register(reg) {
        reg.get(ChannelKindPoint).add(fakeKind('chat-webhook'));
        reg.get(ChannelKindPoint).add(fakeKind('scheduled'));
      },
    });

    const store = new Map<string, unknown[]>();
    for (const p of [a, b]) p.register?.(fakeRegistrar(store));

    const kinds = (store.get(ChannelKindPoint.id) ?? []) as ChannelKind[];
    expect(kinds.map((k) => k.name)).toEqual(['http', 'chat-webhook', 'scheduled']);
  });

  it('is usable wherever an ExtensionPoint<ChannelKind> is expected (type-level + minted twin)', () => {
    const point: ExtensionPoint<ChannelKind> = ChannelKindPoint;
    expect(point.id).toBe('ever.channel-kind');
    const custom = definePoint<ChannelKind>('acme.channel-kind');
    expect(custom.id).toBe('acme.channel-kind');
  });
});

describe('@ever-zero/plugin ChannelProviderRef cosmetic mirror (038, DESIGN #3)', () => {
  it('is re-exported and phantom-typed like the other provider refs', () => {
    expect(ChannelProviderRef).toBeDefined();
    expect(typeof ChannelProviderRef.id).toBe('string');
    expect(ChannelProviderRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(ChannelProviderRef)).toBe(true);
  });

  it('mirrors the ever.* selection id convention (ever.channel)', () => {
    expect(ChannelProviderRef.id).toBe('ever.channel');
  });

  it('is additive — the existing seam mirror tokens still exist', () => {
    expect(AgentProviderRef.id).toBe('ever.agent');
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
  });

  it('is usable wherever a ProviderRef<ChannelProvider> is expected (type-level)', () => {
    const ref: ProviderRef<ChannelProvider> = ChannelProviderRef;
    expect(ref.id).toBe('ever.channel');
    const custom = defineToken<ChannelProvider>('acme.channel');
    expect(custom.id).toBe('acme.channel');
  });

  it('a provider ref is NOT an extension point (cardinality is distinct at the value level)', () => {
    expect(ChannelProviderRef.id).not.toBe(ChannelKindPoint.id);
  });
});
