/**
 * Negative + positive TYPE fixtures for @ever-zero/plugin's phantom-typed tokens (FR-002, FR-020).
 *
 * This is a compile-time contract: it is checked by `tsc --noEmit`, NOT executed. Each
 * `@ts-expect-error` MUST stay erroring — if the phantom-typed encoding ever degrades to a
 * string-keyed lookup, the `@ts-expect-error` becomes unused and `tsc` fails the build. That is
 * exactly the guard the spec wants (acceptance #10, plan "type-level token identity is load-bearing").
 *
 * Note: `.test-d.ts` is included by tsconfig's `include: ["src"]`? No — it lives under `test/`.
 * The package's `typecheck` script type-checks the whole project (src + test) so these fixtures
 * participate in the negative-type CI gate (T048).
 */

import {
  definePlugin,
  defineToken,
  DataSourceRef,
  ProtocolPoint,
  ObservabilityPoint,
  type DataSource,
  type ProtocolContribution,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// POSITIVE: these MUST type-check.
// ---------------------------------------------------------------------------

// A provider impl matching the ref's capability type is accepted.
const ok = definePlugin({
  name: 'ever-plugin-fixture',
  enforce: 'post',
  apply: 'dev',
  provides: [{ ref: DataSourceRef, impl: { fetch: () => ({}) } satisfies DataSource }],
  register(reg) {
    // The accumulator is typed to ProtocolContribution; a matching item is accepted.
    reg.get(ProtocolPoint).add({ path: '/demo', build: () => undefined });
    // Another point, another item type — inferred independently.
    reg.get(ObservabilityPoint).add({ name: 'sink', emit: () => undefined });
  },
  hooks: {
    config: () => ({}),
    observe: () => undefined,
  },
});
void ok;

// A freshly minted token is usable wherever a ProviderRef<T> is expected.
const CustomRef = defineToken<DataSource>('ever.custom');
void definePlugin({
  name: 'ever-plugin-custom',
  provides: [{ ref: CustomRef, impl: { fetch: () => ({}) } }],
});

// A contribution item is correctly inferred from the point.
const item: ProtocolContribution = { path: '/x', build: () => undefined };
void item;

// ---------------------------------------------------------------------------
// NEGATIVE: each of these MUST fail to type-check (the proof tokens are not strings).
// ---------------------------------------------------------------------------

declare const reg: import('../src/index.js').Registrar;

// A bare string is NOT a valid extension point — tokens are imported, never strings (FR-002).
// @ts-expect-error string key is not an ExtensionPoint<T>
reg.get('protocol');

// A non-existent token does not type-check (it is not in scope as a value).
// @ts-expect-error NotARef is not defined / not a ProviderRef
void definePlugin({ name: 'bad', provides: [{ ref: NotARef, impl: {} }] });

// Passing a ProviderRef where an ExtensionPoint is expected must fail (provider ≠ point).
// @ts-expect-error DataSourceRef is a ProviderRef, not an ExtensionPoint
reg.get(DataSourceRef);

// Adding a wrong-shaped contribution to a typed point must fail — the accumulator is typed to
// the point's `T` (ProtocolContribution), so a mismatched item is a compile error.
// @ts-expect-error missing required `path`/`build` of ProtocolContribution
reg.get(ProtocolPoint).add({ nope: true });

// Adding a number where a typed contribution item is expected must fail.
// @ts-expect-error number is not a ProtocolContribution
reg.get(ProtocolPoint).add(42);

// NOTE on `provides`: the authoritative contract types `provides` as `ProviderRegistration[]`
// (= ProviderRegistration<unknown>[]), so the array does NOT correlate each `impl` to its `ref`'s
// `T` — `impl` collapses to `unknown` at the array element. The compile-time guarantee the spec
// requires (a *string/missing token* is a compile error, FR-002) lives in the `ref` field and in
// the typed `Registrar` path above, both exercised by the negatives in this file. We therefore do
// NOT assert an impl-vs-ref mismatch here, because the contract's array signature cannot deliver it.

// A plugin without a name must fail — `name` is the one required field (FR-021).
// @ts-expect-error missing required `name`
void definePlugin({ enforce: 'pre' });
