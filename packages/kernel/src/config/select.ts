/**
 * Token selection from the ever.yml selection surface (D5; FR-008, NFR-006).
 *
 * The kernel reads ONLY the selection keys of `ever.yml` — `providers`,
 * `extensions`, `secrets` — never the full config schema (owned elsewhere). It
 * answers two questions the resolve/register phases need:
 *
 *   - which provider token wins per layer  (providers: { git: "github" })
 *   - which contributions are switched on   (extensions: ["graphql"])
 *
 * Secrets appear BY NAME only; no secret value is read here (FR-015). Selection
 * is declarative data the Agent edits as a reviewable diff (NFR-006).
 */

import type { ProviderRef } from '../registry/token.js';
import type { LayoutOverrides } from '@ever-zero/core';
import { isRiskTier } from '@ever-zero/core';
import type { CompliancePolicy } from '@ever-zero/core/onramp';

/** The selection surface of ever.yml (contracts/kernel-api.ts §108-113). */
export interface DeclarativeSelection {
  /** layer -> selected provider token id, e.g. { git: "github" }. */
  providers: Record<string, string>;
  /** switched-on contributions, e.g. ["graphql"]. */
  extensions: string[];
  /** name -> env reference, e.g. { github: "env:GITHUB_TOKEN" } — by NAME only. */
  secrets?: Record<string, string>;
  /**
   * The host-parsed `ever.yml` `layout:` override map (036). The host (the CLI), not the kernel,
   * parses `ever.yml` and hands these overrides in — exactly as it parses `providers:`/`extensions:`
   * (the kernel never opens `ever.yml`, FR-012). The always-on layout resolver consults this map
   * (tier-1 `config` precedence) once at boot. ABSENT ⇒ pure auto-detect (no override), strictly
   * additive — an `ever.yml` without a `layout:` key is a no-op here. This is NOT a winner-take-all
   * provider selection: the `ProjectLayoutRef`/`ever.layout` resolver is the single always-on
   * resolver; `layout:` only narrows WHERE each concept is recognized, never WHICH resolver runs.
   */
  layout?: LayoutOverrides;
  /**
   * The host-parsed `ever.yml` `compliance:` governance block (039). The host (the CLI), not the
   * kernel, parses `ever.yml` and hands this block in — exactly as it parses `providers:`/`layout:`
   * (the kernel never opens `ever.yml`, FR-012). The always-on governance resolver reads it ONCE at
   * boot, mapping the declared `risk_tier` through `TIER_POSTURE` into a coordinated
   * `GovernancePosture`. ABSENT ⇒ the safe default tier `standard` (FR-002), strictly additive — a
   * `ever.yml` without a `compliance:` key is a no-op here. This is NOT a winner-take-all provider
   * selection: the governance engine is ALWAYS-ON (a fixed default provider binds with no plugin),
   * `compliance:` only narrows WHAT posture it resolves to, never WHICH resolver runs. `kill_switch`,
   * `audit`, and the opaque-`frameworks` (047-owned) sub-blocks ride here too.
   */
  compliance?: CompliancePolicy;
}

/** A normalized, queryable view over a raw `DeclarativeSelection`. */
export class Selection {
  private readonly providersByLayer: ReadonlyMap<string, string>;
  private readonly enabledExtensions: ReadonlySet<string>;
  private readonly secretRefs: ReadonlyMap<string, string>;
  /** The host-parsed `ever.yml` `layout:` override map (036), or `undefined` when absent. */
  private readonly layoutOverrides: LayoutOverrides | undefined;
  /** The host-parsed `ever.yml` `compliance:` governance block (039), or `undefined` when absent. */
  private readonly compliancePolicy: CompliancePolicy | undefined;

  constructor(raw: DeclarativeSelection) {
    this.providersByLayer = new Map(Object.entries(raw.providers ?? {}));
    this.enabledExtensions = new Set(raw.extensions ?? []);
    this.secretRefs = new Map(Object.entries(raw.secrets ?? {}));
    this.layoutOverrides = raw.layout;
    // Reject an invalid `risk_tier` at construction (FR-016): an unknown value is never defaulted or
    // admitted — it is a hard config error surfaced at boot, before any governance resolve runs. A
    // bare `compliance:` (no `risk_tier`) is valid (⇒ the default tier `standard`, FR-002).
    if (
      raw.compliance?.risk_tier !== undefined &&
      !isRiskTier(raw.compliance.risk_tier)
    ) {
      throw new Error(
        `invalid compliance.risk_tier: ${JSON.stringify(raw.compliance.risk_tier)} ` +
          `(expected one of low|standard|high|critical; an unknown value is rejected, never defaulted — FR-016)`,
      );
    }
    this.compliancePolicy = raw.compliance;
  }

  /** The selected token id for a layer, e.g. `selectedFor('git') === 'github'`. */
  selectedFor(layer: string): string | undefined {
    return this.providersByLayer.get(layer);
  }

  /** All (layer, selectedTokenId) pairs the operator chose. */
  selectedProviders(): ReadonlyArray<readonly [layer: string, tokenId: string]> {
    return [...this.providersByLayer.entries()];
  }

  /** Whether a contribution/extension is switched on. */
  isExtensionEnabled(name: string): boolean {
    return this.enabledExtensions.has(name);
  }

  /** All switched-on extension names. */
  extensions(): readonly string[] {
    return [...this.enabledExtensions];
  }

  /**
   * Project the selection surface into a `Config`-shaped seed an `apply` PREDICATE can read at boot
   * (FR-019). The kernel evaluates a plugin's `apply` predicate BEFORE the config waterfall runs, so a
   * plugin that decides opt-in from `ever.yml` selection — e.g. an opt-in runtime/materialize guest
   * whose `apply` reads `runtime:`/`materialize:`/`extensions:` — would otherwise see an EMPTY config
   * and gate itself OUT despite being selected. This surfaces the operator's selection (the same data
   * the resolve phase decides on) to the predicate, additively:
   *
   *   - each selected provider layer is mirrored at the top level AND under `providers`
   *     (`runtime: "flue"` AND `providers: { runtime: "flue" }`) — both spellings opt-in plugins read;
   *   - `extensions` carries the switched-on contribution tokens (the `extensions:` opt-in gate);
   *   - `secrets` carries by-NAME refs only (never a value, FR-015), for parity with the merged config.
   *
   * STRICTLY ADDITIVE: a plugin with no `apply`, a mode-gated `apply`, or a predicate reading keys not
   * in the selection is unaffected (those keys stay `undefined`, exactly as before). This is the seed
   * for APPLICABILITY ONLY — the config waterfall still seeds from `{}`, so the merged `Config` handed
   * to providers/hooks is unchanged.
   */
  toApplyConfig(): Record<string, unknown> {
    const cfg: Record<string, unknown> = {};
    const providers: Record<string, string> = {};
    for (const [layer, token] of this.providersByLayer) {
      providers[layer] = token;
      // Mirror the layer at the top level too (a predicate may read `cfg.runtime` directly).
      if (!(layer in cfg)) cfg[layer] = token;
    }
    if (Object.keys(providers).length > 0) cfg.providers = providers;
    if (this.enabledExtensions.size > 0) cfg.extensions = [...this.enabledExtensions];
    if (this.secretRefs.size > 0) cfg.secrets = Object.fromEntries(this.secretRefs);
    return cfg;
  }

  /**
   * Whether the operator narrowed the extension surface at all. When `false`,
   * the `extensions:` key was absent/empty in `ever.yml`, which the kernel reads
   * as "every contribution is enabled" — the default that preserves the
   * pre-selection behavior. When `true`, only the named extensions register
   * their contributions (see {@link isExtensionEnabledForPlugin}).
   */
  hasExtensionSelection(): boolean {
    return this.enabledExtensions.size > 0;
  }

  /**
   * Whether the plugin named `pluginName` is enabled by the `extensions:`
   * selection, so its `register()` contributions should be accumulated at boot.
   *
   *  - No selection (`extensions:` absent/empty) ⇒ ALWAYS `true`: every plugin's
   *    contributions register, exactly as before any selection existed (default
   *    = all enabled). This keeps an ever.yml without an `extensions:` list a
   *    no-op gate.
   *  - A non-empty selection ⇒ `true` only when one of the plugin's
   *    discriminating name tokens (its scoped/dashed trailing segment, with a
   *    `ever-plugin-`/`plugin-` prefix stripped — the same tokens `ever.yml`
   *    names) appears in the enabled set. So `extensions: ["graphql"]` enables
   *    `@ever-zero/protocol-graphql` (and `ever-plugin-graphql`) and gates everything
   *    else OUT.
   */
  isExtensionEnabledForPlugin(pluginName: string): boolean {
    if (this.enabledExtensions.size === 0) return true; // default = all enabled
    for (const token of pluginNameDiscriminators(pluginName)) {
      if (this.enabledExtensions.has(token)) return true;
    }
    return false;
  }

  /** The by-name env reference for a secret, e.g. `"env:GITHUB_TOKEN"`. Never a value. */
  secretRef(name: string): string | undefined {
    return this.secretRefs.get(name);
  }

  /** All secret names referenced in selection (names only, FR-015). */
  secretNames(): readonly string[] {
    return [...this.secretRefs.keys()];
  }

  /**
   * The host-parsed `ever.yml` `layout:` override map (036), or `undefined` when the `layout:` key
   * was absent. The always-on layout resolver consults this once at boot as the tier-1 `config`
   * precedence input; `undefined` ⇒ pure auto-detect. ADDITIVE: pre-036 selections (no `layout:`)
   * return `undefined`, leaving recognition behavior unchanged. A present-but-empty `layout: {}`
   * returns `{}` (a no-op override map), distinct from absent.
   */
  layout(): LayoutOverrides | undefined {
    return this.layoutOverrides;
  }

  /**
   * The host-parsed `ever.yml` `compliance:` governance block (039), or `undefined` when the
   * `compliance:` key was absent. The always-on governance resolver reads it once at boot: a present
   * block's `risk_tier` (validated at construction, FR-016) maps through `TIER_POSTURE`; `undefined`
   * ⇒ the default tier `standard` (FR-002). ADDITIVE: pre-039 selections (no `compliance:`) return
   * `undefined`, leaving governance at the safe default. `kill_switch`/`audit`/`frameworks` ride on
   * the returned block; secrets appear BY NAME only (FR-020) — no value is read here.
   */
  compliance(): CompliancePolicy | undefined {
    return this.compliancePolicy;
  }
}

/**
 * The discriminating name tokens of a plugin, used to match it against a
 * `ever.yml` selection value. A plugin named `@ever-zero/git-github` reduces to its
 * package base (`git-github`), trailing dash segment (`github`), and bare
 * capability name with any `ever-plugin-`/`plugin-` prefix stripped — the values
 * `ever.yml` names. Shared by the provider `providers:` matcher
 * ({@link discriminatorsFor}) and the `extensions:` gate
 * ({@link Selection.isExtensionEnabledForPlugin}).
 */
export function pluginNameDiscriminators(pluginName: string): string[] {
  const out = new Set<string>();
  // plugin name → trailing segment after the last '/' then after each '-'.
  const base = pluginName.split('/').pop() ?? pluginName;
  out.add(base);
  const dashTail = base.split('-').pop();
  if (dashTail) out.add(dashTail);
  // strip a leading "ever-plugin-"/"plugin-" prefix to get the bare capability name.
  const stripped = base.replace(/^(ever-)?plugin-/, '');
  if (stripped) out.add(stripped);
  return [...out];
}

/**
 * The discriminating token of a provider, used to match it against a selection
 * value. A plugin named `ever-plugin-demo` or `@ever-zero/git-github` reduces to its
 * trailing segment (`demo`, `github`) — the value `ever.yml` names. The ref id's
 * trailing segment (`ever.git.github` → `github`) is also accepted.
 */
export function discriminatorsFor(ref: ProviderRef<unknown>, pluginName: string): string[] {
  const out = new Set<string>(pluginNameDiscriminators(pluginName));
  out.add(ref.id);
  const refTail = ref.id.split('.').pop();
  if (refTail) out.add(refTail);
  return [...out];
}

/**
 * Decide whether a provider (its `ref` + owning `pluginName`) is the selected
 * winner for `layer`. The kernel uses this during `select` so that when two
 * plugins provide the SAME ref, `ever.yml`'s value picks exactly one
 * (quickstart §5). Matches the selection value against the ref id, the ref's
 * trailing segment, or the plugin's discriminating name.
 */
export function isSelected(
  selection: Selection,
  layer: string,
  ref: ProviderRef<unknown>,
  pluginName: string,
): boolean {
  const chosen = selection.selectedFor(layer);
  if (chosen === undefined) return false;
  return discriminatorsFor(ref, pluginName).includes(chosen);
}
