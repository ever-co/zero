/**
 * @ever-zero/llms-txt — the `ProtocolContribution` that mounts `/llms.txt` + `/llms-full.txt`.
 *
 * ONE contribution registers BOTH paths with `capabilities: ['read']` (contracts/llms-txt.
 * surface.md "both registered as one ProtocolContribution"). Its `build(dataSchema)` returns a
 * Fetch handler that serves the statically generated indexes — a build artifact written to the
 * cache, **never** the data repo (Principle 1). MCP is for agents that *act*; Markdown/llms.txt is
 * for agents that *read* (§36) — so this surface declares only `read`.
 *
 * The index is `content → index` (`indexFromContent`). The content itself comes from the resolved
 * `GitProvider`/`GroundingProvider` at build/request time; until those seams are wired, the
 * contribution derives a grounded minimal `RepoContent` from the one data definition + an optional
 * injected `RepoContentSource`, so the handler is real and serves valid output today.
 */

import {
  indexFromContent,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from './index-from-content.js';
import { collectionNames, collectionRoute, titleCaseName } from './data-definition.js';
import {
  localDataRepoContentSource,
  type LocalDataRepoOptions,
} from './local-data-repo.js';
import { provenanceGuard } from './projection.js';
import type {
  ContentSource,
  DataDefinition,
  FetchHandler,
  ProtocolContribution,
  RepoContent,
  SiteMeta,
} from './types.js';

/** The two stable, crawlable paths this plugin owns (NFR-006). */
export const LLMS_TXT_PATH = '/llms.txt' as const;
export const LLMS_FULL_TXT_PATH = '/llms-full.txt' as const;

/**
 * The seam that supplies repo facts to the static generation. Implemented later over the resolved
 * `GitProvider`/`GroundingProvider` (the data repo + routes); injectable now for tests and for the
 * day-0 derive-from-schema default.
 *
 * TODO(M2): wire the default `RepoContentSource` to the resolved `GitProvider`/`GroundingProvider`
 * + cache via the plugin context (`needs.fs` / data-repo read at the pinned `dataVersion`,
 * cache-first per Principle 4) — deferred: that provider-injection seam lands in M2. The offline
 * path (`localDataRepoContentSource` over `node:fs`, schema-derived fallback) is already grounded
 * and creds-free.
 */
export interface RepoContentSource {
  /** Produce the repo content view for a data definition (site meta + sources). */
  load(dataSchema: DataDefinition): RepoContent | Promise<RepoContent>;
}

/** Default site meta used when no repo config is available yet (overridden by the real provider). */
const DEFAULT_SITE: SiteMeta = { title: 'Ever Zero site' };

/** The historical single-character title-casing for a derived collection source (`jobs` -> `Jobs`). */
function defaultDerivedTitle(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Options for {@link deriveRepoContentFromSchema} — all additive; defaults preserve prior output. */
export interface DeriveOptions {
  /** Site meta to head the derived content. Defaults to the day-0 `{ title: 'Ever Zero site' }`. */
  readonly site?: SiteMeta;
  /**
   * How a collection name becomes a source title. Defaults to the historical single-character
   * upper-case (`case-studies` -> `Case-studies`). Pass {@link titleCaseName} for full multi-word
   * title-casing (`case-studies` -> `Case Studies`). Additive — unset reproduces prior output.
   */
  readonly titleCase?: (name: string) => string;
}

/**
 * Day-0 default content source: derive a grounded minimal `RepoContent` from the data definition
 * alone — one `collection` source per declared collection (title-cased name + conventional route).
 * This introduces NO model assertion: titles/routes are mechanical functions of declared facts
 * (§5). Replaced by the provider-backed loader at M2.
 *
 * Backward compatible: the legacy 2nd positional `site` argument is still accepted; a `DeriveOptions`
 * object may be passed instead for the additive `titleCase` override.
 *
 * @param dataSchema the one data definition.
 * @param siteOrOpts a `SiteMeta` (legacy) OR a {@link DeriveOptions} bag; defaults to the day-0 site.
 */
export function deriveRepoContentFromSchema(
  dataSchema: DataDefinition,
  siteOrOpts: SiteMeta | DeriveOptions = DEFAULT_SITE,
): RepoContent {
  // Distinguish the legacy `SiteMeta` (has `title`) from the new `DeriveOptions` bag.
  const isOpts =
    typeof (siteOrOpts as DeriveOptions).site === 'object' ||
    typeof (siteOrOpts as DeriveOptions).titleCase === 'function';
  const opts: DeriveOptions = isOpts ? (siteOrOpts as DeriveOptions) : { site: siteOrOpts as SiteMeta };
  const site = opts.site ?? DEFAULT_SITE;
  const toTitle = opts.titleCase ?? defaultDerivedTitle;

  const sources: ContentSource[] = collectionNames(dataSchema).map((name, i) => ({
    title: toTitle(name),
    route: collectionRoute(name),
    kind: 'collection',
    collection: name,
    order: i,
  }));
  return { site, sources, dataSchema };
}

/** A `RepoContentSource` that ignores I/O and derives content from the schema (the schema-only fallback). */
export const schemaDerivedContentSource: RepoContentSource = {
  load: (dataSchema) => deriveRepoContentFromSchema(dataSchema),
};

/**
 * A sentinel used as the `content` default so {@link buildLlmsTxtHandler} can tell "the caller did
 * not inject a source" (use the creds-free local-data-repo source, honoring `options.localDataRepo`)
 * from "the caller injected a source" (use exactly that). Referentially compared, never invoked.
 */
const DEFAULT_CONTENT_SOURCE: RepoContentSource = {
  // This `load` is the body of a SENTINEL object used ONLY for a referential `===` comparison in
  // buildLlmsTxtHandler (to detect "no source injected"). When the sentinel matches, the handler
  // swaps in `localDataRepoContentSource(...)` and calls THAT — so this arrow is never invoked. It
  // exists solely to satisfy the `RepoContentSource` shape. Unreachable by design.
  /* v8 ignore next */
  load: (dataSchema) => deriveRepoContentFromSchema(dataSchema, { titleCase: titleCaseName }),
};

/** The canonical content type for the llms.txt artifacts: UTF-8 plain text (NFR-006). */
export const LLMS_TXT_CONTENT_TYPE = 'text/plain; charset=utf-8';

/** Options for {@link buildLlmsTxtHandler} — all additive; defaults preserve prior responses. */
export interface LlmsTxtHandlerOptions {
  /**
   * Render the concise `/llms.txt` with the `## Collections` / `## Content` sectioning
   * (contracts/llms-txt.surface.md). Defaults to `false` — the flat `## Content` list, unchanged.
   */
  readonly sections?: boolean;
  /**
   * Extra response headers merged onto each served artifact (e.g. CORS, a stronger cache policy).
   * Never overrides `content-type`. Additive — unset adds nothing.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Tunables for the creds-free DEFAULT content source (data-repo `root`/`cwd`). Used ONLY when no
   * explicit `content` source is injected. When omitted the default reads from `./data` relative to
   * `process.cwd()`, degrading to the schema-derived day-0 content when no repo is present.
   */
  readonly localDataRepo?: LocalDataRepoOptions;
}

/** Plain-text Fetch Response with the standard, crawlable content type for llms.txt artifacts. */
function textResponse(body: string, extra?: Readonly<Record<string, string>>): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...(extra ?? {}),
      // llms.txt is served as UTF-8 plain text (it is Markdown-flavored, but the canonical
      // content type for the artifact is text/plain; agents fetch it by its stable URL, NFR-006).
      'content-type': LLMS_TXT_CONTENT_TYPE,
      'cache-control': 'public, max-age=0, must-revalidate',
    },
  });
}

/**
 * Build the Fetch handler that serves both indexes from the one data definition (FR-002, FR-006).
 * The handler routes on the request path; any other path under the contribution is a 404. Inbound
 * is sanitized and every body is asserted grounded before it leaves the surface (FR-014, §5).
 *
 * @param dataSchema the one data definition the kernel resolves at boot.
 * @param content optional repo-content source. Defaults to the creds-free {@link localDataRepoContentSource},
 *   which reads GROUNDED facts from the local data repo over `node:fs` and serves them out of the box,
 *   degrading to the schema-derived day-0 content when no repo is present.
 * @param options optional additive tunables ({@link LlmsTxtHandlerOptions}); defaults preserve the
 *   historical responses exactly.
 */
export function buildLlmsTxtHandler(
  dataSchema: DataDefinition,
  content: RepoContentSource = DEFAULT_CONTENT_SOURCE,
  options: LlmsTxtHandlerOptions = {},
): FetchHandler {
  const sections = options.sections ?? false;
  const extraHeaders = options.headers;
  // No explicit source injected -> the creds-free local-data-repo source (reads real facts from
  // `./data`, falling back to the schema-derived day-0 content when no repo is present).
  const source =
    content === DEFAULT_CONTENT_SOURCE
      ? localDataRepoContentSource(options.localDataRepo)
      : content;

  return async (req: Request): Promise<Response> => {
    // Defense-in-depth: this static surface takes no caller-supplied content (FR-014, §5).
    provenanceGuard.sanitizeInbound(req);

    let pathname: string;
    try {
      pathname = new URL(req.url).pathname;
    } catch {
      // A malformed request-target matches no served path; 404 deterministically rather than throw.
      return new Response('Not Found', { status: 404 });
    }

    if (pathname !== LLMS_TXT_PATH && pathname !== LLMS_FULL_TXT_PATH) {
      return new Response('Not Found', { status: 404 });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { allow: 'GET, HEAD' },
      });
    }

    const repo = await source.load(dataSchema);
    // Build with per-entry kinds only when sectioning is requested (keeps the default index
    // objects byte-identical to the historical output, NFR-005).
    const index = indexFromContent(repo, sections ? { withKind: true } : {});
    const body =
      pathname === LLMS_FULL_TXT_PATH
        ? renderLlmsFullTxt(index)
        : renderLlmsTxt(index, sections ? { sections: true } : {});

    // Grounding gate: the body must be a deterministic, repo-derived string (FR-014, §5).
    provenanceGuard.assertGrounded({
      audience: 'agent-markdown',
      contentType: 'text/markdown',
      body,
    });

    if (req.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: { ...(extraHeaders ?? {}), 'content-type': LLMS_TXT_CONTENT_TYPE },
      });
    }
    return textResponse(body, extraHeaders);
  };
}

/**
 * The single `ProtocolContribution` `@ever-zero/llms-txt` registers on `ProtocolPoint`. It owns both
 * `/llms.txt` and `/llms-full.txt`; `path` is the canonical mount and the handler internally
 * serves the `-full` variant too (one contribution, two stable paths — contracts/llms-txt.
 * surface.md). Declares least-privilege `needs.fs` for the data-repo read (FR-016, NFR-009).
 *
 * The kernel calls `build(dataSchema)` with the resolved definition at boot, so the definition is
 * NOT captured here — only the (optional) repo-content source the handler reads facts through.
 *
 * @param content optional repo-content source. Defaults to the creds-free {@link localDataRepoContentSource}
 *   (reads GROUNDED facts from the local data repo over `node:fs`, degrading to the schema-derived
 *   day-0 content when no repo is present) — exactly the read the declared `needs.fs` grants.
 * @param options optional additive handler tunables ({@link LlmsTxtHandlerOptions}); defaults
 *   preserve the historical responses exactly.
 */
export function llmsTxtContribution(
  content: RepoContentSource = DEFAULT_CONTENT_SOURCE,
  options: LlmsTxtHandlerOptions = {},
): ProtocolContribution {
  return {
    path: LLMS_TXT_PATH,
    capabilities: ['read'],
    needs: { fs: ['./'] }, // read the data repo to index it; no network, no secrets (NFR-009).
    build: (def: DataDefinition) => buildLlmsTxtHandler(def, content, options),
  };
}

/**
 * The full set of paths this one contribution serves. The kernel/`resolveContributions` uses this
 * to surface a deterministic `ConflictReport` if another contribution claims either path (FR-017).
 */
export const LLMS_TXT_PATHS: readonly string[] = [LLMS_TXT_PATH, LLMS_FULL_TXT_PATH];
