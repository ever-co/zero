/**
 * The 050-logs UI surface barrel — the Logs `DashboardPage` + the `UiSurfaceContribution`
 * `@ever-zero/plugin-logs` registers on the 048 `UiSurfacePoint` (050 FR-022/FR-027; 048 FR-003/FR-004).
 * The page lives HERE (the 048 surface package owns the IR/kit projection — plan.md 050 Project
 * Structure); the logs STORE/provider/sink live in the optional `@ever-zero/plugin-logs`.
 */
export {
  LOGS_PLUGIN_NAME,
  LOGS_ROUTE,
  LOG_TABLE_COLUMNS,
  DEFAULT_LOGS_LIMIT,
  LOGS_NOT_CONFIGURED_TEXT,
  LOGS_EMPTY_TEXT,
  parseLogsFilter,
  paramsFromRoute,
  logQueryFromFilter,
  projectLogTable,
  createLogsPage,
  createLogsSurfaceContribution,
} from './logs-page.js';
export type { LogsFilter, SyncQueryableLogsProvider } from './logs-page.js';
