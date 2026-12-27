/**
 * @ever-zero/llms-txt — the `/llms.txt` + `/llms-full.txt` discovery surface for Ever Zero sites.
 *
 * "Markdown for agents that read, MCP for agents that act" (§36). This plugin contributes ONE
 * `ProtocolContribution` to `ProtocolPoint` that statically generates the two stable, crawlable
 * indexes from the data repo + the one Standard-Schema data definition every surface projects from
 * (FR-001, FR-003, FR-006; contracts/llms-txt.surface.md). It carries **no third-party protocol
 * dependency** — the surface is static generation (§36 Table 18, plan "Key dependencies").
 *
 * Day-0 MVP: the contribution + handler are real; the provider-backed repo loader and the
 * cache-first artifact write are typed seams with explicit TODO(Mx) markers (see contribution.ts).
 *
 * See Ever_Framework_Design.pdf §3, §36 Table 18, §72.5; docs/specs/009-interface-protocols/.
 */

import { definePlugin, ProtocolPoint } from '@ever-zero/plugin';
// D8: the LOOSE `ProtocolContribution` (`{ path; build }`) the `ProtocolPoint` accumulator is typed
// against is now canonically owned by `@ever-zero/core` (relocated from `@ever-zero/plugin`); import it directly
// from there. `@ever-zero/plugin` re-exports the same shape, so this is a byte-identical source change.
import type { ProtocolContribution as KernelProtocolContribution } from '@ever-zero/core';

import { llmsTxtContribution } from './contribution.js';
import type { ProtocolContribution } from './types.js';

/* ------------------------------------------------------------------ public surface (named exports) */

export {
  llmsTxtContribution,
  buildLlmsTxtHandler,
  deriveRepoContentFromSchema,
  schemaDerivedContentSource,
  LLMS_TXT_PATH,
  LLMS_FULL_TXT_PATH,
  LLMS_TXT_PATHS,
  LLMS_TXT_CONTENT_TYPE,
} from './contribution.js';
export type {
  RepoContentSource,
  DeriveOptions,
  LlmsTxtHandlerOptions,
} from './contribution.js';

export { localDataRepoContentSource } from './local-data-repo.js';
export type { LocalDataRepoOptions } from './local-data-repo.js';
export {
  parseYamlDoc,
  parseJsonDoc,
  splitFrontmatter,
  getString,
} from './facts.js';
export type { FactDoc, FactValue } from './facts.js';

export {
  indexFromContent,
  renderLlmsTxt,
  renderLlmsFullTxt,
} from './index-from-content.js';
export type { IndexOptions, RenderOptions } from './index-from-content.js';

export {
  markdownProjection,
  provenanceGuard,
  UngroundedProjectionError,
} from './projection.js';
export type { ProvenanceGuard } from './projection.js';

export {
  hasCollection,
  getCollection,
  collectionNames,
  filterableFields,
  collectionRoute,
  titleCaseName,
} from './data-definition.js';

export type {
  Audience,
  Capability,
  CollectionDef,
  ConflictReport,
  ContentSource,
  DataDefinition,
  FetchHandler,
  FieldDef,
  LlmsTxtEntry,
  LlmsTxtFullEntry,
  LlmsTxtIndex,
  Projection,
  ProtocolContribution,
  RepoContent,
  ResourceNeeds,
  SiteMeta,
} from './types.js';

/* ------------------------------------------------------------------ the plugin */

/**
 * Adapt the rich 009 `ProtocolContribution` (`{ path, capabilities, needs, build(dataSchema) }`)
 * to the looser shape `@ever-zero/plugin`'s `ProtocolPoint` accumulates today (`{ path; build }`).
 *
 * The richer object is a superset, but a function typed `(def: DataDefinition) => FetchHandler`
 * is NOT directly assignable to the kernel's `build: (...args: unknown[]) => unknown` under
 * `strictFunctionTypes` (parameter contravariance). The kernel passes the resolved data definition
 * positionally, so widening the first parameter to `unknown` here is sound, not a cast-away of a
 * real type error: the handler narrows it back via its own typed entry point.
 *
 * D8 (loose base landed): the LOOSE `KernelProtocolContribution` (`{ path; build }`) this widens TO
 * now lives in `@ever-zero/core` and is imported from there above — but this adapter STAYS, because it
 * widens the RICH 009 `ProtocolContribution` (`{ path, capabilities, needs, build(dataSchema) }`,
 * ./types.js) DOWN to that loose base. TODO(M0 — separate decision): the rich typed
 * `ProtocolContribution` is NOT yet a core-owned shape; once `@ever-zero/core` also publishes it (and the
 * `ProtocolPoint` accumulator is widened to accept it), this conversion collapses to a pass-through.
 */
function toKernelContribution(
  contribution: ProtocolContribution,
): KernelProtocolContribution {
  const build = contribution.build;
  return {
    path: contribution.path,
    build: (...args: unknown[]) => build(args[0] as Parameters<typeof build>[0]),
  };
}

/**
 * The `@ever-zero/llms-txt` plugin. `register` adds the single llms.txt contribution to `ProtocolPoint`
 * (accumulating — it coexists with `proto-rest`, `proto-mcp`, and later `proto-graphql`, FR-008/09).
 */
export default definePlugin({
  name: '@ever-zero/llms-txt',
  register(reg) {
    reg.get(ProtocolPoint).add(toKernelContribution(llmsTxtContribution()));
  },
});
