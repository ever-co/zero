/**
 * SELECTION_LAYERS — the kernel's exported registry of `ever.yml` selection-layer keys
 * (053-plugin-management, FR-004/FR-018; closes census GAP 5).
 *
 * Which `ever.yml` keys are selection layers was previously encoded IMPLICITLY across
 * `DeclarativeSelection` + per-feature bridge modules (`RUNTIME_SELECTION_LAYER`,
 * `MATERIALIZE_SELECTION_LAYER`, `SECRETS_SELECTION_LAYER`, `GOVERNANCE_SELECTION_LAYER`, the
 * `providers:`/`extensions:` maps). This module makes that knowledge EXPLICIT so a host (the 053
 * plugin-management census, a dashboard, the SaaS wrapper) can resolve which key activates a
 * plugin and which affordance to render — WITHOUT re-deriving it.
 *
 * LOAD-BEARING (census GAP 8): the layer `key` is the `ever.yml` key, which is INDEPENDENT of the
 * provider-ref token id — and the five COSMETIC-MIRROR `@ever-zero/plugin` ids
 * ({@link COSMETIC_MIRROR_TOKEN_IDS}) are NEVER a key source. Where a mirror exists, this
 * registry's `refId` names the token the kernel ACTUALLY resolves (e.g. the runtime layer's
 * `@ever-zero/core:agent-runtime`, never the mirror `ever.runtime`); `ever.materialize` doubles as the
 * kernel-resolved id for the materialize seam (resolve-materialize.ts binds `@ever-zero/plugin`'s
 * `MaterializationProviderRef`), so it appears as a refId here while STILL never being
 * string-derived into a key.
 *
 * Grounded: §32 (provider-wins-one vs contribution-accumulates), §75.3 (resolution decided once at
 * boot). Constitution Principles 1, 8. ADDITIVE: nothing existing consumes this at boot; it is a
 * read-only description.
 */

/**
 * One selection LAYER — an `ever.yml` key that activates plugins, its activation kind, and
 * (optionally) the provider-ref id the kernel resolves for it.
 *
 *  - `kind: 'provider'`  ⇒ exactly one wins per ref (§32) — a single-select affordance;
 *  - `kind: 'extension'` ⇒ contributions accumulate (§32) — a checkbox affordance;
 *  - `kind: 'always-on'` ⇒ NOT a winner-take-all socket (the 036 layout / 039 governance
 *    always-on engines) — the key only narrows WHAT the single resolver decides, never WHICH
 *    resolver runs. Listed so a host knows the key is reserved, but it is not selectable.
 */
export interface SelectionLayer {
  /** the `ever.yml` key, e.g. `"git"`, `"deploy"`, `"runtime"`, `"extensions"`. */
  readonly key: string;
  /** the activation kind driving the write semantics + the UI affordance (053 FR-018). */
  readonly kind: 'provider' | 'extension' | 'always-on';
  /** the resolved provider-ref id (provider layers) — for MATCHING a plugin, never for the key. */
  readonly refId?: string;
  /** a human label for the layer. */
  readonly label?: string;
}

/**
 * The five cosmetic-mirror `@ever-zero/plugin` token ids (census GAP 8). These are NOT (with the noted
 * `ever.materialize` exception, which the kernel does resolve) the tokens the kernel resolves, and
 * a host MUST NEVER string-derive a selection key from any of them — the key comes from THIS
 * registry (or an authored `ever.selectionKey`), full stop.
 */
export const COSMETIC_MIRROR_TOKEN_IDS: readonly string[] = [
  'ever.runtime',
  'ever.layout',
  'ever.governance',
  'ever.materialize',
  'ever.channel',
];

/** Whether a token id is one of the five cosmetic mirrors (never a selection-key source, GAP 8). */
export function isCosmeticMirrorTokenId(id: string): boolean {
  return COSMETIC_MIRROR_TOKEN_IDS.includes(id);
}

/**
 * The authoritative selection-layer registry. Keys mirror the exported per-feature constants
 * (`RUNTIME_SELECTION_LAYER = 'runtime'`, `MATERIALIZE_SELECTION_LAYER = 'materialize'`,
 * `SECRETS_SELECTION_LAYER = 'secrets'`, `GOVERNANCE_SELECTION_LAYER = 'compliance'`) — pinned by
 * test so the registry can never silently drift from the bridges.
 */
export const SELECTION_LAYERS: readonly SelectionLayer[] = [
  // --- provider layers: exactly one wins per ref (§32) — single-select ---
  { key: 'git', kind: 'provider', refId: 'ever.git', label: 'Git host' },
  { key: 'agent', kind: 'provider', refId: 'ever.agent', label: 'Agent / model provider' },
  // The runtime layer resolves @ever-zero/core's REAL token — never the `ever.runtime` mirror (GAP 8).
  { key: 'runtime', kind: 'provider', refId: '@ever-zero/core:agent-runtime', label: 'Runtime' },
  // resolve-materialize.ts binds @ever-zero/plugin's MaterializationProviderRef (`ever.materialize`).
  { key: 'materialize', kind: 'provider', refId: 'ever.materialize', label: 'Materialization' },
  // The channel layer resolves @ever-zero/core's REAL token — never the `ever.channel` mirror (GAP 8).
  { key: 'channel', kind: 'provider', refId: '@ever-zero/core:channel-provider', label: 'Inbound channels' },
  { key: 'deploy', kind: 'provider', refId: 'ever.deploy', label: 'Deploy target' },
  { key: 'secrets', kind: 'provider', refId: 'ever.secrets', label: 'Secrets backend' },
  // 054-server-sandbox-providers: the active server-sandbox backend (`sandbox: agentos`), resolved
  // by lifecycle/resolve-sandbox.ts (winner > option > the LOCKED OSS node:vm floor).
  { key: 'sandbox', kind: 'provider', refId: 'ever.sandbox', label: 'Server sandbox' },
  { key: 'domains', kind: 'provider', refId: 'ever.domains', label: 'Domains' },
  { key: 'render', kind: 'provider', refId: 'ever.render', label: 'Render engine' },
  { key: 'transformer', kind: 'provider', refId: 'ever.transformer', label: 'Source transformer' },
  { key: 'cache', kind: 'provider', refId: 'ever.cache', label: 'Cache store' },
  { key: 'auth', kind: 'provider', refId: 'ever.auth', label: 'Auth provider' },
  { key: 'datasource', kind: 'provider', refId: 'ever.datasource', label: 'Data source' },
  { key: 'deployments', kind: 'provider', refId: 'ever.deployments', label: 'Deployments history' },
  { key: 'logs', kind: 'provider', refId: 'ever.logs', label: 'Logs provider' },
  { key: 'plugin-admin', kind: 'provider', refId: 'ever.plugin-admin', label: 'Plugin admin' },
  // The 055 durable-execution seam: `runner: <id>` selects the durable JOB/COMPUTE HOST
  // (resolve-durable.ts `RUNNER_SELECTION_LAYER`); the creds-free `process` floor wins unselected.
  { key: 'runner', kind: 'provider', refId: 'ever.durable-execution', label: 'Durable runner' },
  // --- the accumulating contribution gate (§32) — checkboxes ---
  { key: 'extensions', kind: 'extension', label: 'Extensions' },
  // --- always-on engines: reserved keys, NOT winner-take-all sockets (036/039) ---
  { key: 'layout', kind: 'always-on', refId: '@ever-zero/core:project-layout', label: 'Layout overrides' },
  { key: 'compliance', kind: 'always-on', refId: '@ever-zero/core:governance', label: 'Risk-tier governance' },
];

/** Look up a layer by its `ever.yml` key. */
export function selectionLayerByKey(key: string): SelectionLayer | undefined {
  return SELECTION_LAYERS.find((l) => l.key === key);
}

/** Look up the provider layer resolving `refId` (mirror ids intentionally match nothing extra). */
export function selectionLayerByRefId(refId: string): SelectionLayer | undefined {
  return SELECTION_LAYERS.find((l) => l.refId === refId);
}
