/**
 * create-ever-zero — public package surface.
 *
 * `npx create-ever-zero` runs `./bin.js`; this module is the importable API for the same on-ramp engine
 * so bare `0` and `0 init` (apps/cli) and tests can call the exact same logic (FR-023, D10). The
 * default export is the `EverPlugin` so the `0` kernel can load create-ever-zero as a plugin.
 *
 * The on-ramp engine lives locally under `./onramp/` until `@ever-zero/core` ships `./onramp` (the
 * plan's single source of truth, D10); see ./onramp/contract.ts for the migration note.
 */

// --- the plugin (default export, for the kernel) ---
export { default } from "./plugin.js";

// --- the orchestrators (for bin, bare `0`, and tests) ---
export { runScaffolder, type RunScaffolderOptions } from "./scaffolder.js";
export { main, parseArgs, USAGE, type ParsedArgs } from "./bin.js";
export { runOnboarding, validateProjectName, PromptCancelledError } from "./prompts.js";

// --- the shared on-ramp engine surface (classify / detect / autodiscover / scaffold / init) ---
export {
  classifyDirectory,
  detectApp,
  autodiscover,
  scaffold,
  initInPlace,
  resolveFolderConfig,
  ACCEPTED_CONFIG_NAMES,
  ROOT_CONFIG_NAME,
  DuplicateConfigError,
  RootConfigCollisionError,
  EverYmlSchema,
  assertNoInlineSecrets,
  DEFAULT_SECRET_PATTERNS,
  buildEverYml,
  renderEverYml,
  emitEverYml,
  DEFAULT_AUTHOR,
  EMPTY_IGNORED,
  IMAGE_EXTS,
  PROSE_EXTS,
  MARKDOWN_EXTS,
  IGNORED_DIRS,
  FRONT_MATTER_SNIFF_BYTES,
  type ClassifyOptions,
  type DetectOptions,
  type AutodiscoverOptions,
} from "./onramp/index.js";

// --- the create-only file plan + .ever/ skeleton emitter (templates) ---
export {
  planDotEverSkeleton,
  planDotEverSkeletonInPlace,
  STATE_VERSION,
  IN_PLACE_INSTRUCTIONS_NOTE,
  type PlannedFile,
} from "./templates/dotever.js";

// --- seed resolution (docs / prompt / blank) ---
export { resolveSeed, DOC_EXTS } from "./seed/index.js";

export type {
  DirectoryClassification,
  ContentSummary,
  FolderUse,
  InferredFrom,
  FrameworkId,
  FrameworkSignal,
  DetectionResult,
  SeedSource,
  ModelServing,
  ScaffoldOnboardingInputs,
  OnRampResult,
  DetectedAppChoice,
  EverYml,
  OnRampDeps,
} from "./onramp/index.js";

// --- the Git commit seam (the swappable provider behind GitProviderRef) ---
export {
  IsomorphicGitProvider,
  defaultGitProvider,
  type CommitCapableGitProvider,
  type CommitRequest,
} from "./git/provider.js";

/** Package version marker (pre-alpha; parity with sibling @ever-zero/* packages). */
export { VERSION } from "./version.js";
