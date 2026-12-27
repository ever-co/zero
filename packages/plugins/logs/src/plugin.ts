/**
 * @ever-zero/plugin-logs — the plugin entry (050 FR-011/FR-014/FR-020/FR-026/FR-027; §31/§32/§37).
 *
 * Wires the three seams into the kernel through the standard `EverPlugin` shape:
 *
 *   provides   — the `LogsProvider` under `LogsProviderRef` (`'ever.logs'`), resolved ONCE at boot
 *                (FR-020, Principle 9); the shipped default is the dependency-free local
 *                `ever.output/logs.jsonl` store (FR-026 DEFAULT-ON — `observability.exporter:
 *                none` is the explicit opt-out, and any other explicit exporter token also leaves
 *                this store un-selected; the provider is then absent and every surface degrades to
 *                its honest "logs not configured" state, FR-013/NFR-005).
 *   register   — (1) the logs SINK on `ObservabilityPoint` (narrows the runtime's step events to
 *                typed `LogEvent`s and persists them — FR-006/FR-008); (2) the `/logs`
 *                `DashboardPage` on the 048 `UiSurfacePoint` as `{ plugin: '@ever-zero/plugin-logs',
 *                pages: [logsPage] }` — folded AFTER the built-ins with `nav: { group:
 *                'Observability', label: 'Logs' }`, so `0 ui` routes `/logs`, the nav shows it,
 *                and `…/pages` lists it (FR-027, 048 FR-003/FR-004/FR-024/FR-033).
 *
 * ONE store instance backs the exporter seam, the sink, and the provider (the write + read side of
 * the same index — FR-014). Least privilege: `needs.filesystem = ['ever.output']` (the manifest in
 * package.json); no secret, no network, no vendor (OSS-only defaults).
 *
 * Hosted on Ever One (FR-029): when `EVER_LOGS_URL` and `EVER_LOGS_TOKEN` are BOTH set at
 * construction (server start), the runtime's records ALSO ship to Ever One's log ingest through
 * the {@link EverOneLogSink}. With a local store selected the sink tails it (everything persisted
 * locally — runtime step events and exported traces — ships, already masked); with the store opted
 * out it registers on `ObservabilityPoint` itself. Neither variable set ⇒ no sink, no network.
 */

import { definePlugin, LogsProviderRef, ObservabilityPoint, UiSurfacePoint } from '@ever-zero/plugin';
import type { EverPlugin } from '@ever-zero/plugin';
import { createLogsSurfaceContribution } from '@ever-zero/plugin-ui';

import { everOneLogSinkFromEnv } from './ever-one-sink.js';
import type { EverOneLogSink, EverOneLogSinkOptions } from './ever-one-sink.js';
import { createLogsProvider } from './provider.js';
import type { LocalLogsProvider } from './provider.js';
import { createLogsSink } from './sink.js';
import { LocalJsonlLogStore } from './store/local-store.js';
import type { LocalLogStoreOptions } from './store/local-store.js';
import { selectLogsStore } from './store/select.js';

/** The plugin name (the `UiSurfaceContribution.plugin` attribution + the sink name). */
export const LOGS_PLUGIN_NAME = '@ever-zero/plugin-logs';

/** The conventional output directory the local store writes under (Principle 1 — never the repo). */
export const DEFAULT_LOGS_DIR = 'ever.output';

/** Options for {@link createLogsPlugin}. */
export interface LogsPluginOptions {
  /**
   * The `ever.yml` `observability.exporter` token (FR-014/FR-026). `undefined` (no token) ⇒ the
   * local store is DEFAULT-ON; `'none'` ⇒ explicit opt-out (no store, no provider — every surface
   * degrades honestly); `'otel:log-store'` ⇒ the local store explicitly; any other token ⇒ the
   * host's exporter wins and this plugin's store stays un-selected.
   */
  readonly exporterToken?: string;
  /** The output directory the local JSONL index lives in (default {@link DEFAULT_LOGS_DIR}). */
  readonly dir?: string;
  /** Local-store construction overrides (row bound, clock, mask) — tests + hosts. */
  readonly local?: Omit<LocalLogStoreOptions, 'dir'>;
  /**
   * The environment read ONCE, here, for `EVER_LOGS_URL` / `EVER_LOGS_TOKEN` (FR-029; default
   * `process.env`). Both set ⇒ the Ever One sink ships the runtime's records; either unset ⇒ none.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Ever One sink tuning (fetch, intervals — tests + hosts), or `false` to keep it off. */
  readonly everOne?: false | Omit<EverOneLogSinkOptions, 'url' | 'token'>;
}

/** The built plugin + its live seam objects (exposed for wiring/tests — additive surface). */
export interface LogsPluginBuild {
  /** The `EverPlugin` to install. */
  readonly plugin: EverPlugin;
  /** The selected store (undefined ⇒ opted out / another exporter token won). */
  readonly store: LocalJsonlLogStore | undefined;
  /** The provider bound under `LogsProviderRef` (undefined when no store was selected). */
  readonly provider: LocalLogsProvider | undefined;
  /** The Ever One sink (FR-029) — undefined unless `EVER_LOGS_URL` + `EVER_LOGS_TOKEN` were set. */
  readonly everOne: EverOneLogSink | undefined;
}

/**
 * Build the logs plugin. Token selection happens HERE, once, off the render path (P8/P9): with no
 * store selected the plugin still registers the `/logs` page (which renders its honest
 * "not configured" empty state — FR-013) but provides NO `LogsProvider` and NO sink.
 */
export function createLogsPlugin(options: LogsPluginOptions = {}): LogsPluginBuild {
  const selected = selectLogsStore(options.exporterToken, {
    dir: options.dir ?? DEFAULT_LOGS_DIR,
    ...(options.local !== undefined ? { local: options.local } : {}),
  });
  // The local selector only ever constructs LocalJsonlLogStore (or passes an injected instance
  // through untyped); narrow structurally for the subscribe/querySync facets the provider needs.
  const store = selected instanceof LocalJsonlLogStore ? selected : undefined;
  const provider = store !== undefined ? createLogsProvider(store) : undefined;

  // FR-029: the Ever One sink, only when the hosting env is set. It tails the local store when there
  // is one (subscribed HERE, once — not per `register`, so a re-boot never double-ships) and is
  // otherwise its own `ObservabilityPoint` contribution below.
  const everOne =
    options.everOne === false ? undefined : everOneLogSinkFromEnv(options.env ?? process.env, options.everOne ?? {});
  if (everOne !== undefined && store !== undefined) {
    store.subscribe((entry) => everOne.push(entry));
  }

  const plugin = definePlugin({
    name: LOGS_PLUGIN_NAME,
    ...(provider !== undefined
      ? { provides: [{ ref: LogsProviderRef, impl: provider }] }
      : {}),
    register(reg) {
      if (store !== undefined) {
        reg.get(ObservabilityPoint).add(createLogsSink(store));
      } else if (everOne !== undefined) {
        reg.get(ObservabilityPoint).add(everOne);
      }
      // The /logs page registers regardless — with no provider bound, ctx.resolve yields
      // undefined and the page renders its honest empty state (FR-013, 048 FR-032).
      reg.get(UiSurfacePoint).add(createLogsSurfaceContribution());
    },
  });

  return { plugin, store, provider, everOne };
}

/**
 * The zero-config default plugin instance (FR-026: local store DEFAULT-ON under ever.output/).
 *
 * TODO(infra) — options threading at on-disk discovery (050 FR-014 end-to-end): the kernel's
 * on-disk loader (`packages/kernel/src/discovery/discover.ts#defaultImport`) unwraps a plugin's
 * default export as a static `EverPlugin` OBJECT and validates its options only (it does NOT invoke
 * a factory default export with `pluginOptions[name]`). Store selection here happens at CONSTRUCTION
 * (`createLogsPlugin`), and the conditional sink/`provides` registration is decided at that same
 * moment — so an `ever.yml` `observability.exporter` token cannot yet reach this factory through a
 * real `0` boot. The HOST already projects that token onto `pluginOptions['@ever-zero/plugin-logs']
 * .exporterToken` (see `apps/cli/src/kernel-bridge.ts#logsPluginOptionsFromConfig`); wiring the last
 * leg needs EITHER the kernel to pass `pluginOptions[name]` into a factory default export, OR this
 * plugin to move its store selection into a `render:setup`/`server:setup` hook that reads
 * `ctx.options.exporterToken` (a larger refactor of the conditional `provides`/sink registration).
 * Until then the shipped instance is the FR-026 default-on store; `none`/`otel:log-store` selection
 * is honoured only via the programmatic `createLogsPlugin({ exporterToken })` path (tested).
 */
export default function logsPlugin(options: LogsPluginOptions = {}): EverPlugin {
  return createLogsPlugin(options).plugin;
}
