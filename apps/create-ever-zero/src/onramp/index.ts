/**
 * create-ever-zero — the on-ramp engine surface (FR-023, D10).
 *
 * One module re-exporting `classifyDirectory`, `detectApp`, `autodiscover`, `scaffold`,
 * `initInPlace`, the config-name rules, and the `ever.yml` emitter — so the scaffolder, bare `0`,
 * and `0 init` consume ONE surface and cannot drift.
 *
 * M2 (resolved by SPLIT): the shared, PURE on-ramp surface now lives in `@ever-zero/core/onramp` (the
 *   plan's single source of truth, D10) — the typed CONTRACT (`./contract.js` re-exports it), the
 *   config-name failures (`./config-names.js` re-exports them), and the pure `.ever/` skeleton
 *   planner (`../templates/dotever.js` re-exports it). This barrel re-exports those names ALONGSIDE
 *   the IO-bound ENGINE that correctly stays in this app (the fs scans + the create-only writer +
 *   the `yaml`/`zod` ever.yml emitter), because `@ever-zero/core` is IO-free and dependency-light by
 *   design. Net effect: the contract is single-homed in core; the engine is single-homed here.
 */

export * from "./contract.js";
export {
  resolveFolderConfig,
  DuplicateConfigError,
  RootConfigCollisionError,
} from "./config-names.js";
export {
  EverYmlSchema,
  type EverYml,
  assertNoInlineSecrets,
  DEFAULT_SECRET_PATTERNS,
  buildEverYml,
  renderEverYml,
  emitEverYml,
} from "./ever-yml.js";
export { detectApp, type DetectOptions } from "./detect.js";
export {
  autodiscover,
  type AutodiscoverOptions,
  IMAGE_EXTS,
  PROSE_EXTS,
  MARKDOWN_EXTS,
  IGNORED_DIRS,
  FRONT_MATTER_SNIFF_BYTES,
} from "./autodiscover.js";
export { classifyDirectory, type ClassifyOptions, EMPTY_IGNORED } from "./classify-dir.js";
export { scaffold, initInPlace, DEFAULT_AUTHOR, type OnRampDeps } from "./scaffold.js";
