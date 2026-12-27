/**
 * @ever-zero/plugin-logs — the queryable, provenance-rich log surface for a project (spec 050-logs;
 * design §15.2, §76.2, §7, §62, §67).
 *
 * The optional logs plugin: the dependency-free local `ever.output/logs.jsonl` store (a
 * `QueryableSpanExporter`, DEFAULT-ON when no `observability.exporter` token is set — FR-026;
 * `none` opts out), the `ObservabilityPoint` sink (narrows the runtime's step events to typed
 * `LogEvent`s, masks token-shaped values — FR-006/FR-016), the `LogsProvider` (`query`/`tail`)
 * resolved under `LogsProviderRef = 'ever.logs'` (FR-011/FR-020), the `log` relay-frame codec for
 * live tail (FR-019), the widened `0 logs` query vocabulary (FR-015), and the `/logs`
 * `DashboardPage` contributed through the 048 `UiSurfacePoint` (FR-027), and the Ever One runtime
 * log sink (FR-029 — built only when Ever One's hosting sets `EVER_LOGS_URL` + `EVER_LOGS_TOKEN`).
 * Additive only (NFR-010); creds-free, network-free, vendor-free by default (OSS-only defaults).
 */

// The canonical entry/event shapes + adapters (re-exported from @ever-zero/core) + secret masking.
export * from './log-entry.js';

// The conservative stdout/stderr level-inference default (FR-010).
export {
  createDefaultLevelInference,
  defaultLevelInference,
} from './level-inference.js';
export type { DefaultLevelInferenceOptions } from './level-inference.js';

// The queryable exporter seam + the trace flattener (FR-014).
export { logEntriesFromTrace } from './store/queryable-exporter.js';
export type { SpanExporter, QueryableSpanExporter } from './store/queryable-exporter.js';

// The local JSONL store (the FR-026 default-on shipped store).
export { LocalJsonlLogStore, LOGS_JSONL_FILE, DEFAULT_MAX_ROWS } from './store/local-store.js';
export type { LocalLogStoreOptions } from './store/local-store.js';

// Token selection (otel:log-store + the FR-026 default-on / explicit-none precedence).
export { selectLogsStore, LOG_STORE_EXPORTER_TOKEN } from './store/select.js';
export type { SelectLogsStoreOptions } from './store/select.js';

// The read-first provider (query/tail; FR-011/FR-020, NFR-007).
export { createLogsProvider, DEFAULT_TAIL_BUFFER } from './provider.js';
export type { CreateLogsProviderOptions, LocalLogsProvider } from './provider.js';

// The observability sink (FR-006/FR-008/FR-016).
export { createLogsSink, LOGS_SINK_NAME } from './sink.js';

// The Ever One runtime log sink — active only with EVER_LOGS_URL + EVER_LOGS_TOKEN set (FR-029).
export {
  EverOneLogSink,
  everOneLogSinkFromEnv,
  toEverOneIngestRecord,
  EVER_LOGS_URL_ENV,
  EVER_LOGS_TOKEN_ENV,
  EVER_ONE_LOG_SINK_NAME,
  EVER_ONE_MAX_BATCH,
  DEFAULT_EVER_ONE_FLUSH_MS,
  DEFAULT_EVER_ONE_QUEUE,
  DEFAULT_EVER_ONE_BATCH_BYTES,
  DEFAULT_EVER_ONE_MAX_ATTEMPTS,
} from './ever-one-sink.js';
export type {
  EverOneFetch,
  EverOneIngestRecord,
  EverOneLogSinkOptions,
  EverOneLogSinkStats,
} from './ever-one-sink.js';

// The `log` relay frame + codec (FR-019).
export {
  LOG_FRAME_KIND,
  LOG_FRAME_DIRECTION,
  encodeLogFrame,
  decodeLogFrame,
  readLogFrame,
} from './relay/log-frame.js';
export type { LogFrame } from './relay/log-frame.js';

// The widened `0 logs` flag vocabulary (FR-015).
export { buildLogQuery } from './verb/logs-flags.js';
export type { LogsVerbFlags } from './verb/logs-flags.js';

// The plugin entry (provides LogsProviderRef; registers the sink + the /logs page — FR-027).
export {
  createLogsPlugin,
  LOGS_PLUGIN_NAME,
  DEFAULT_LOGS_DIR,
} from './plugin.js';
export type { LogsPluginOptions, LogsPluginBuild } from './plugin.js';
export { default as logsPlugin } from './plugin.js';

// The package DEFAULT export is a STATIC `EverPlugin` OBJECT (the FR-026 default-on local
// `ever.output/logs.jsonl` store), so the kernel's on-disk discovery binds it OUT-OF-BOX like every
// other first-party plugin. `defaultImport` (packages/kernel/src/discovery/discover.ts) unwraps
// `mod.default ?? mod` and requires an OBJECT with a string `name`; the named `logsPlugin` factory
// above is a FUNCTION, so re-exporting only that left the package with NO valid default export — the
// contract throw fired and the plugin was DROPPED, so `LogsProviderRef` never bound and `0 logs`
// always reported `notConfigured` (050 FR-026 violated). A static default fixes that. Programmatic
// callers that need to pass options still use the named `createLogsPlugin` / `logsPlugin` factory.
// (Honouring `observability.exporter: none` through on-disk discovery is the deeper options-threading
// TODO documented in ./plugin.ts — a real boot binds the default-on store regardless; the explicit
// opt-out is still honoured on the programmatic `createLogsPlugin({ exporterToken })` path.)
import { createLogsPlugin as buildDefaultLogsPlugin } from './plugin.js';
const logsPluginDefault = buildDefaultLogsPlugin().plugin;
export default logsPluginDefault;
