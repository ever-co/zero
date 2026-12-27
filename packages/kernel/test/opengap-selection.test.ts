/**
 * @ever-zero/kernel — selection-match coverage for the opt-in OpenGap compatibility plugin (045 T040;
 * FR-001, FR-017; Principle 8).
 *
 * This is a CO-LOCATED, ADDITIVE assertion only — it adds NO kernel source. The kernel's selection
 * match (`Selection.isExtensionEnabledForPlugin` / `pluginNameDiscriminators` at
 * `packages/kernel/src/config/select.js`) is already GENERIC: it reduces ANY plugin name to its
 * name-tokens and matches them against the `ever.yml` `extensions:` selection. The opt-in
 * integration plugin `@ever-zero/plugin-opengap` (spec 045) is selected by exactly the same mechanism as
 * every other plugin — there is no special-casing in the kernel (the standard name appears nowhere in
 * `@ever-zero/kernel` source). These tests prove the generic match resolves the plugin's name-tokens when
 * the operator names it and leaves it absent when they do not, so the plugin registers ONCE at boot
 * only when selected (Principle 8).
 *
 * The plugin name and its tokens are used here purely as test DATA — the kernel knows nothing about
 * the standard; it only knows how to tokenize and match any plugin name declaratively.
 *
 * @ever-zero/kernel · packages/kernel/test/opengap-selection.test.ts
 */
import { describe, it, expect } from 'vitest';

import { Selection, pluginNameDiscriminators } from '../src/config/select.js';

/** The opt-in plugin's package name + the canonical tokens ever.yml may name it by (test DATA). */
const PLUGIN_NAME = '@ever-zero/plugin-opengap';
const CANONICAL_TOKEN = 'opengap';

describe('045 T040 — generic selection match resolves the opt-in plugin when (and only when) selected', () => {
  it('the generic tokenizer reduces the plugin name to its short token (no kernel special-casing)', () => {
    const tokens = pluginNameDiscriminators(PLUGIN_NAME);
    // `@ever-zero/plugin-opengap` → base `plugin-opengap`, trailing-dash `opengap`, prefix-stripped `opengap`.
    expect(tokens).toContain('plugin-opengap');
    expect(tokens).toContain(CANONICAL_TOKEN);
  });

  it('an ever.yml `extensions: ["opengap"]` selection enables the plugin at boot', () => {
    const sel = new Selection({ providers: {}, extensions: [CANONICAL_TOKEN] });
    expect(sel.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(true);
  });

  it('the full package suffix `plugin-opengap` also selects the plugin', () => {
    const sel = new Selection({ providers: {}, extensions: ['plugin-opengap'] });
    expect(sel.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(true);
  });

  it('a non-empty selection that does NOT name the plugin gates it OUT (absent when unselected)', () => {
    const sel = new Selection({ providers: {}, extensions: ['graphql'] });
    expect(sel.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(false);
  });

  it('an absent/empty `extensions:` keeps the all-enabled default (no opt-in narrowing applied)', () => {
    // Empty selection ⇒ every plugin registers, exactly as before any selection existed (default).
    const sel = new Selection({ providers: {}, extensions: [] });
    expect(sel.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(true);
  });

  it('the match is resolved once at boot from declarative data only (no plugin code imported here)', () => {
    // Two distinct selections, same plugin — the kernel answer is pure-data deterministic.
    const enabled = new Selection({ providers: {}, extensions: [CANONICAL_TOKEN] });
    const disabled = new Selection({ providers: {}, extensions: ['ui'] });
    expect(enabled.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(true);
    expect(disabled.isExtensionEnabledForPlugin(PLUGIN_NAME)).toBe(false);
  });
});
