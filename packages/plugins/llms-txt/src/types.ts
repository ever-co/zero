/**
 * @ever-zero/llms-txt — the typed shapes this plugin reads and produces.
 *
 * These mirror the feature contracts for 009-interface-protocols exactly:
 *   - `DataDefinition`/`CollectionDef`/`FieldDef` — contracts/data-definition.schema.ts (the
 *     single Standard-Schema data definition every surface projects from, §36 / FR-001).
 *   - `Audience`/`Projection`               — data-model §4 (`'agent-markdown'` is the reading-
 *     agent surface; one plan, projected per audience, §3 / FR-011).
 *   - `LlmsTxtEntry`/`LlmsTxtIndex`          — data-model §7 + contracts/llms-txt.surface.md
 *     (the `/llms.txt` concise index + `/llms-full.txt` expanded index, FR-006).
 *   - `ProtocolContribution`/`Capability`/`ResourceNeeds`/`FetchHandler`/`ConflictReport` —
 *     contracts/protocol-contribution.contract.ts (the accumulating ProtocolPoint shape, FR-008/17).
 *
 * The `DataDefinition` view and the render-engine `Audience`/`Projection`/`UIPlan` seams are
 * *owned elsewhere* (the schema-authoring feature; 004-render-ir / `@ever-zero/core`). The foundation
 * does not export those names from `@ever-zero/core` yet, so this feature carries the typed view per
 * the data-model ("owned by this feature; referenced, not redefined"). The only `@ever-zero/core`
 * type actually imported is the validator seam `StandardSchemaV1`.
 *
 * TODO(M0): when `@ever-zero/core` publishes `Audience`/`Projection`/`UIPlan`/`DataDefinition`,
 * replace the local declarations below with `import type { ... } from '@ever-zero/core'`. NOTE the
 * runtime (`@ever-zero/runtime`) already ships a parallel `Audience` that spells the reading-agent
 * surface `'agent-md'`; the 009 contract spells it `'agent-markdown'`. We follow the 009 contract
 * here and converge the spelling at M0 (single source).
 */

import type { StandardSchemaV1 } from '@ever-zero/core';

/* ------------------------------------------------------------------ data definition (linchpin) */

/** One field of a collection — its Standard-Schema drives validation across every surface (§36). */
export interface FieldDef {
  name: string;
  /** Zod-via-Standard-Schema by default; swappable (Appendix L.3). */
  schema: StandardSchemaV1;
  /** Eligible as a REST query param / MCP tool arg / GraphQL filter arg. */
  filterable?: boolean;
  /** Flows into OpenAPI / MCP descriptions; llms.txt does not surface field schemas. */
  description?: string;
}

/** One collection of facts, e.g. `jobs`. */
export interface CollectionDef {
  name: string;
  fields: FieldDef[];
  /** Declared content guidance -> MCP prompts (§72.5). Not surfaced by llms.txt. */
  guidance?: string;
}

/**
 * The single typed data definition every surface projects from (§36, FR-001).
 * `types` aliases `collections` for the §74.1 Pothos lowering (`dataSchema.types`).
 */
export interface DataDefinition {
  readonly collections: CollectionDef[];
  readonly types: CollectionDef[];
}

/* ------------------------------------------------------------------ audience & projection (004 seam) */

/**
 * The surface a response is projected for. One plan, projected per audience (§3, FR-011).
 * llms.txt only ever produces `'agent-markdown'` bodies (the cheap, model-native read, §36).
 */
export type Audience = 'human-html' | 'agent-json' | 'agent-markdown';

/** The cheap, deterministic lowering of ONE plan to a target representation (§3, NFR-005). */
export interface Projection {
  audience: Audience;
  contentType: 'text/html' | 'application/json' | 'text/markdown' | string;
  body: string;
}

/* ------------------------------------------------------------------ protocol contribution (001 seam) */

export type Capability = 'read' | 'act';

/** h3, Yoga, and the MCP SDK are all Fetch-native (§36) — every surface is a Fetch handler. */
export type FetchHandler = (req: Request) => Response | Promise<Response>;

/** Least-privilege resources a plugin declares; the kernel grants ONLY these (§9, FR-016). */
export interface ResourceNeeds {
  network?: string[];
  /** BY NAME, never inline (NFR-009). */
  secrets?: string[];
  fs?: string[];
}

/**
 * What a `proto-*` plugin adds via `reg.get(ProtocolPoint).add(...)` (contracts/protocol-
 * contribution.contract.ts). This is the *rich* 009 shape; it is structurally assignable to the
 * looser `ProtocolContribution` `@ever-zero/plugin` exports today (`{ path; build }`), so `register`
 * type-checks against the real `ProtocolPoint` accumulator.
 */
export interface ProtocolContribution {
  /** Stable, addressable mount path (NFR-006). e.g. '/llms.txt'. */
  readonly path: string;
  /** Declared so duplicate path/capability claims are surfaced deterministically (FR-017). */
  readonly capabilities: Capability[];
  /** Declared least-privilege needs (FR-016, NFR-009). */
  readonly needs?: ResourceNeeds;
  /** Build the Fetch handler FROM the one data definition (FR-002). */
  build(dataSchema: DataDefinition): FetchHandler;
}

/** Raised at registration when two contributions claim the same path/capability (FR-017, §8/§9). */
export interface ConflictReport {
  readonly path: string;
  readonly claimants: string[];
  readonly capability?: Capability;
  readonly message: string;
}

/* ------------------------------------------------------------------ repo content (the input) */

/**
 * One unit of repo content llms.txt indexes — a top-level page or a per-item record.
 * Built from repo FACTS only (title, route, body); **no model assertion** is introduced (§5).
 * The body is the page's `agent-markdown` projection (the same Markdown a `.md` URL returns).
 */
export interface ContentSource {
  /** Human-readable title, from repo facts (e.g. frontmatter / record field). */
  title: string;
  /** The stable, crawlable route this content is addressable at (NFR-006). e.g. '/jobs'. */
  route: string;
  /** Declared one-line description, if the repo provides one. */
  description?: string;
  /**
   * `'collection'` = a top-level collection landing page (listed in /llms.txt's Collections);
   * `'page'`       = a top-level standalone page (also in /llms.txt);
   * `'item'`       = a per-record page (only in /llms-full.txt's expanded list, D8).
   */
  kind: 'collection' | 'page' | 'item';
  /** The collection this content belongs to, when `kind === 'item'`. */
  collection?: string;
  /**
   * The `agent-markdown` body for `/llms-full.txt`. If absent, the full index falls back to the
   * concise entry alone for this source. Derived from repo facts only (§5).
   */
  markdown?: string;
  /**
   * The declared navigation order key (lower sorts first). Ordering follows the repo's declared
   * navigation / per-folder convention (contracts/llms-txt.surface.md "ordering rule"). When two
   * sources share an `order`, ties break on `route` for deterministic output (NFR-005).
   */
  order?: number;
}

/**
 * The site-level facts that head the index (contracts/llms-txt.surface.md "# <Site title>" +
 * "> <one-line site description>"). From repo config — never fabricated (§5).
 */
export interface SiteMeta {
  title: string;
  description?: string;
}

/**
 * The whole repo view llms.txt is generated from: site meta + the content sources + the data
 * definition (so collections with no landing-page fact still get a Collections entry, FR-006).
 * This is a typed projection of the data repo + routes — NOT the repo itself.
 */
export interface RepoContent {
  site: SiteMeta;
  /** Top-level pages + per-item records, in any order (sorted deterministically on generation). */
  sources: ContentSource[];
  /** The one data definition — used to ensure every declared collection is represented (FR-001). */
  dataSchema?: DataDefinition;
}

/* ------------------------------------------------------------------ llms.txt index (the output) */

/** One line of the index: a title + its stable, crawlable URL (NFR-006). */
export interface LlmsTxtEntry {
  title: string;
  url: string;
  /** Optional one-line description rendered after the link (contracts/llms-txt.surface.md). */
  description?: string;
  /**
   * The originating source kind (`'collection'` | `'page'` | `'item'`), carried so an opt-in
   * sectioned render can split `## Collections` from `## Content` (contracts/llms-txt.surface.md).
   * Additive + optional: the default flat render ignores it, so existing output is unchanged.
   */
  kind?: ContentSource['kind'];
}

/** A `/llms.txt` entry with its `agent-markdown` body inlined, for `/llms-full.txt` (data-model §7). */
export interface LlmsTxtFullEntry extends LlmsTxtEntry {
  markdown: string;
}

/**
 * The two-part index (data-model §7):
 *  - `concise` → `/llms.txt`      : one entry per top-level collection/page.
 *  - `full`    → `/llms-full.txt` : the same entries plus per-item entries, bodies inlined.
 * Both are statically generated build artifacts written to the cache, **never** the data repo
 * (Principle 1).
 */
export interface LlmsTxtIndex {
  site: SiteMeta;
  concise: LlmsTxtEntry[];
  full: LlmsTxtFullEntry[];
}
