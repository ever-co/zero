/**
 * Positive + negative TYPE fixtures for the 038 channel contribution point + provider mirror (T008).
 *
 * `ChannelKindPoint` is an `ExtensionPoint<ChannelKind>` — a CONTRIBUTION ("many accumulate, all
 * run"), NOT a provider ("one wins"). `ChannelProviderRef` is a `ProviderRef<ChannelProvider>`. This
 * file is a compile-time contract checked by `tsc --noEmit -p tsconfig.test.json`, NOT executed by
 * Vitest (it is `.test-d.ts`, excluded from the runner). Each `@ts-expect-error` MUST keep erroring —
 * if a non-`ChannelKind` ever became assignable to the point, or the point became confusable with the
 * provider ref, the negative would stop erroring and `tsc` would fail, which is the guard the spec
 * wants (data-model "ChannelKindPoint", FR-003; cardinality vs FR-002).
 *
 * `ChannelKind` / `ChannelProvider` are imported from @ever-zero/core (via @ever-zero/plugin re-exports), never
 * forked (Principle 12) — the item type the authoritative vendored contract registers.
 */

import {
  definePlugin,
  ChannelKindPoint,
  ChannelProviderRef,
  SkillPoint,
  type Registrar,
  type ExtensionPoint,
  type ProviderRef,
  type ChannelKind,
  type ChannelProvider,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// POSITIVE: these MUST type-check.
// ---------------------------------------------------------------------------

declare const reg: Registrar;

// ChannelKindPoint is an ExtensionPoint over ChannelKind.
const _cp: ExtensionPoint<ChannelKind> = ChannelKindPoint;
void _cp;

// ChannelProviderRef is a ProviderRef over ChannelProvider.
const _pr: ProviderRef<ChannelProvider> = ChannelProviderRef;
void _pr;

// A valid generic kind (transport shape only) joins the point.
const httpKind: ChannelKind = {
  name: 'http',
  manifest: { allowAnonymous: false, secrets: ['INGEST_SIGNING_SECRET'] },
  authStrategies: [{ kind: 'shared-secret', authenticate: () => ({ result: 'reject' }) }],
  normalize: () => ({
    channel: 'http',
    sender: { verified: false, kind: 'human' },
    conversation: 'c-1',
    parts: [{ type: 'text', text: 'hi' }],
    raw: {},
    receivedAt: '2026-06-21T00:00:00.000Z',
  }),
  replier: () => ({ reply: () => undefined }),
};
reg.get(ChannelKindPoint).add(httpKind);

// A plugin contributes a kind through register(reg) (the authoring path).
void definePlugin({
  name: 'ever-plugin-channel',
  register(r) {
    r.get(ChannelKindPoint).add(httpKind);
  },
});

// ---------------------------------------------------------------------------
// NEGATIVE: each of these MUST fail to type-check.
// ---------------------------------------------------------------------------

// A bare object missing required ChannelKind members is not a ChannelKind.
// @ts-expect-error `{ name }` alone is missing manifest/authStrategies/normalize/replier
reg.get(ChannelKindPoint).add({ name: 'http' });

// A SkillContribution is not a ChannelKind.
// @ts-expect-error a { skill } is not a ChannelKind
reg.get(ChannelKindPoint).add({ skill: {} });

// A ChannelKind may not be added to an unrelated point (SkillPoint).
// @ts-expect-error a ChannelKind is not a SkillContribution
reg.get(SkillPoint).add(httpKind);

// The provider ref is NOT an extension point — assigning it to ExtensionPoint<ChannelKind> fails.
// @ts-expect-error a ProviderRef<ChannelProvider> is not an ExtensionPoint<ChannelKind>
const _bad: ExtensionPoint<ChannelKind> = ChannelProviderRef;
void _bad;

// The extension point is NOT a provider ref — assigning it to ProviderRef<ChannelProvider> fails.
// @ts-expect-error an ExtensionPoint<ChannelKind> is not a ProviderRef<ChannelProvider>
const _bad2: ProviderRef<ChannelProvider> = ChannelKindPoint;
void _bad2;
