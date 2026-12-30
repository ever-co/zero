/**
 * dev-server — the REAL, creds-free local dev server behind `0 dev` (FR-006).
 *
 * Audit Tier-2 (#7/#9): `0 dev` previously printed only the deterministic dev PLAN and reported
 * `serving: false` — the long-lived server was marked `TODO(infra)`. This module makes it REAL with
 * Node built-ins only (`node:http`, `node:fs`), no vendor and no credential:
 *
 *   1. RENDER — for each planned route, the resolved `AgentProvider` (the deterministic OFFLINE
 *      provider when no model credential is present, Principle 8) renders the route's source data to
 *      a structured `Output` (a typed UI `PlanNode`), which is deterministically LOWERED to HTML.
 *      This is the same `generate()` seam the runtime drives — the console is "just another rendering
 *      target for the same model" (§24.5); `0 dev` is too.
 *   2. SERVE — a `node:http.Server` binds an EPHEMERAL port (`port: 0`) or the requested one and
 *      serves the rendered HTML per route. The listening URL is REAL and reported back.
 *   3. LIVE-RELOAD — the content roots are watched (`fs.watch`); a change RE-RENDERS the affected
 *      routes and bumps a reload epoch a tiny injected client polls, so an open page refreshes.
 *
 * The server holds the rendered HTML in memory keyed by route; nothing is written to the data repo
 * (Principle 1). It is fully self-contained so a test can bind an ephemeral port and assert the
 * server actually responds with the rendered body.
 *
 * BI-MODAL (Constitution P7 "one source, every audience"; specs 009 FR-001/FR-002/FR-006/FR-008):
 * the server ADDITIONALLY mounts the FIRST-PARTY OSS agent surfaces (proto-rest `/api`, llms-txt
 * `/llms.txt` + `/llms-full.txt`, proto-mcp `/mcp`) derived from the SAME content scan via
 * {@link buildDefaultSurfaces}. After the existing HTML route match: (a) a request to a bundled surface
 * path is delegated to its `FetchHandler`; (b) a request to an existing HTML route whose `Accept` header
 * prefers `application/json` or `text/markdown` is served the SAME grounded fact through the matching
 * agent surface. The default `Accept: text/html` path is BYTE-UNCHANGED — a browser still gets HTML.
 *
 * PROGRESSIVE INSTANT HOME (030 §41/§60, FR-001/FR-002/NFR-007 — the killer-demo turn): by default the
 * server renders EVERY route up-front (the user waits for the whole site). With `instantHome: true` it
 * instead runs {@link runInstantHomeTurn}: HOME (the single critical-path route selected from the
 * declared site map) is rendered + served the moment it resolves — the preview URL is LIVE in seconds —
 * and the REST of the site map is ENQUEUED to a creds-free {@link createLocalDurableBackgroundBuild}
 * durable tail that fills the route map in AFTER the URL is live, NEVER awaited on the critical path
 * (FR-002). A still-building tail route serves the crawlable skeleton (a 200 placeholder) until it flips
 * to live. `whenTailIdle()` drains the tail (tests / graceful shutdown) — the request path never does.
 */

import * as http from "node:http";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as path from "node:path";
import type { AgentProvider, Output, StandardSchema, InstructionPreamble } from "@ever-zero/core";
import {
  RenderTier,
  buildSiteMap,
  bootstrapSignal,
  runInstantHomeTurn,
  createLocalDurableBackgroundBuild,
  BuildSingleFlight,
  type GenerationTrace,
  type GroundingRef,
  type DeclaredRoute,
  type DeclaredSiteMap,
  type RenderPipeline,
  type BuildOutcome,
  type BackgroundBuild,
  type BackgroundTail,
} from "@ever-zero/runtime";
import { planRoutes, type PlannedRoute } from "./ops/plan.js";
import { buildDefaultSurfaces, type DefaultSurfaces, type SurfaceFetchHandler as FetchHandler } from "./ops/serve-surfaces.js";
import { dataVersionOf, DiskTraceSink, renderSource } from "./provenance.js";
import type { ChannelsRuntime } from "./channels-runtime.js";
import type { OutputModeRenderHook } from "./render-targets.js";
import { PAGE_STYLE, pageLayout } from "./console/page-layout.js";

/** The conventional content roots an Ever Zero repo renders routes from (mirrors ops/plan CONTENT_DIRS). */
const CONTENT_DIRS = ["content", "pages", "data"] as const;

/** The permissive kit Output schema threaded to the provider so the offline path converges (§75.3). */
const DEV_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-dev",
    validate: (value: unknown) => ({ value }),
  },
};

/** A rendered route: its path, the source it rendered from, and the lowered HTML body. */
export interface RenderedRoute {
  readonly route: string;
  readonly source: string;
  readonly html: string;
  /**
   * The route's MARKDOWN projection — the grounded Markdown the human HTML was lowered FROM (FR-012:
   * the Markdown audience needs NO protocol plugin). Served verbatim for a `.md` URL suffix or an
   * `Accept: text/markdown`/`text/plain` request (content negotiation, P7). It is the route's own
   * committed source body (the same body the render is grounded in); an empty string when the route has
   * no source (a synthesized placeholder), in which case the human HTML path is served instead.
   */
  readonly markdown: string;
}

/** The handle a running dev server hands back so a caller (or a test) can probe + close it. */
export interface DevServer {
  /** The REAL origin the server is listening on, e.g. `http://localhost:54123`. */
  readonly url: string;
  /** The concrete bound port (resolved from an ephemeral `port: 0` request). */
  readonly port: number;
  /** The routes currently served, in deterministic order. */
  readonly routes: readonly RenderedRoute[];
  /** The current live-reload epoch; bumped on every re-render after a watched change. */
  reloadEpoch(): number;
  /** Re-render every route from the current data repo (the live-reload path; returns the new epoch). */
  rerender(): Promise<number>;
  /**
   * The instant-home tail ENQUEUED after HOME resolved (030 FR-002) — present only when the server was
   * started with `instantHome: true`. Its `steps` are the non-home routes handed to the background build
   * (not awaited on the critical path); `null` when the instant-home turn was not taken (the historical
   * whole-site render) or the site is single-route (no tail). Read by a test/console to observe that the
   * tail was enqueued-not-awaited the moment the URL went live.
   */
  readonly instantHomeTail: BackgroundTail | null;
  /**
   * Drain the background tail to quiescence (030 FR-005 `whenIdle`) — for a graceful worker shutdown or
   * a deterministic test await point. This is NEVER on the request/critical path (FR-002): the preview
   * URL is already live before any caller awaits this. A no-op when there is no instant-home tail.
   */
  whenTailIdle(): Promise<void>;
  /** Stop watching + close the HTTP listener (idempotent). */
  close(): Promise<void>;
}

/** Options for {@link startDevServer}. */
export interface DevServerOptions {
  /** Automatic console preview. An explicit /preview returns undefined and renders the whole site. */
  readonly consolePages?: () => ReadonlySet<string> | undefined;
  /** The data repo root to render from. */
  readonly cwd: string;
  /** The resolved AgentProvider (offline provider when creds-free). REQUIRED — render needs a model seam. */
  readonly agent: AgentProvider;
  /** The port to bind; `0` binds an EPHEMERAL port (used by tests). Defaults to `0`. */
  readonly port?: number;
  /** The host to bind; defaults to `127.0.0.1` (loopback — never a public interface in dev). */
  readonly host?: string;
  /** Enable the file-watch live-reload loop. Defaults to `true`; tests may disable it. */
  readonly liveReload?: boolean;
  /**
   * On `EADDRINUSE` (the requested port is taken), try the NEXT port and keep incrementing up to this
   * many attempts before giving up — so `0 dev` does not hard-fail when port 3000 is already serving
   * another app. Defaults to `0` (no fallback: the historical behavior — the bind error rejects).
   * Ignored when `port` is `0` (an ephemeral port never collides). The concrete bound port is reported
   * on the returned handle so the operator sees which one was used.
   */
  readonly portFallbackAttempts?: number;
  /**
   * The bundled bi-modal agent surfaces (proto-rest/llms-txt/proto-mcp) the server delegates to for
   * agent audiences (P7). Defaults to {@link buildDefaultSurfaces}`(cwd)` — derived from the SAME
   * content scan. Pass an explicit value to inject test surfaces or `null` to DISABLE bi-modal serving
   * entirely (the historical HTML-only behavior). Additive — unset reproduces the new default.
   */
  readonly surfaces?: DefaultSurfaces | null;
  /**
   * The assembled 041 INSTRUCTION-LAYER preamble (FR-014). When supplied, `0 dev` threads its
   * `{ text, contentHash }` onto every route's AgentProvider call (`providerOptions.instructionPreamble`)
   * so the LIVE Agent prepends the authored identity/rules/duties as the leading `<instructions>` block —
   * and the offline floor records `meta.instructions = { contentHash, applied: true }` on the served plan,
   * so the creds-free dev render is OBSERVABLE. ABSENT/`null` ⇒ no instruction layer (the greenfield
   * zero-cost case, FR-010) — byte-identical to before. Assembled ONCE at boot in kernel-bridge.
   */
  readonly instructionPreamble?: InstructionPreamble | null;
  /**
   * The LIVE inbound-channel runtime (038-channels FR-006). When the ever.yml `channels:` block
   * declares one or more kinds, `0 dev` builds this via `buildChannelHandlers(ctx)` and passes it here;
   * the http handler then serves `POST ${prefix}/<name>` by running the SHIPPED provider's `accept`
   * (authenticate → verify → normalize → gate → bridge.handle → reply) BEFORE the 404 fallback. ABSENT
   * /`null` ⇒ the channels surface is not mounted and the dev server is BYTE-IDENTICAL to today (the
   * channels surface is purely additive; a zero-channel repo never touches this path).
   */
  readonly channels?: ChannelsRuntime | null;
  /**
   * The OPT-IN OUTPUT-MODE render hook (004/018 FR-010 — the W7 close-out). When the author declares an
   * `output:` mode (`app:rsc` / `mobile`) AND the renderer plugin for it in ever.yml `plugins:`, the CLI
   * builds this via {@link buildOutputModeRenderHook} and passes it here; the render path then lowers
   * each route's structured plan through that mode's renderer (the React lowering for `app:rsc`, the
   * mobile shell's web build for `mobile`) instead of the built-in inert lowering. ABSENT/`null` — or a
   * hook that DECLINES for a given plan — keeps the byte-identical built-in lowering, so the default
   * `0 dev` (no opt-in renderers) is unchanged (additive; OSS-only default preserved).
   */
  readonly outputMode?: OutputModeRenderHook | null;
  /**
   * PROGRESSIVE INSTANT HOME (030 §41/§60, FR-001/FR-002/NFR-007 — the killer-demo turn). When `true`,
   * the server runs {@link runInstantHomeTurn} instead of rendering the whole site up-front: HOME (the
   * single critical-path route selected deterministically from the declared site map) is rendered +
   * served the moment it resolves — the preview URL is LIVE in seconds — and the REST of the site map is
   * ENQUEUED to a creds-free {@link createLocalDurableBackgroundBuild} durable tail that fills the route
   * map in AFTER the URL is live (NEVER awaited on the critical path, FR-002). A still-building tail route
   * serves the crawlable skeleton until it flips to live. ABSENT/`false` (the default) keeps the
   * historical whole-site render — byte-identical to before (additive; the killer-demo path is opt-in).
   */
  readonly instantHome?: boolean;
}

// ---------------------------------------------------------------------------
// PlanNode → HTML lowering (deterministic, dependency-free).
// ---------------------------------------------------------------------------

/** The structural PlanNode shape (mirrors @ever-zero/core Output.plan) — read structurally, not imported. */
interface PlanNodeLike {
  type: string;
  props?: unknown;
  children?: readonly PlanNodeLike[];
}

/** Escape a string for safe insertion into HTML text / attribute context. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a Markdown string to INERT HTML for the dev preview (Constitution P6: never script/iframe).
 *
 * The offline provider emits a page's grounded content as ONE Markdown `Text` node, so escaping it raw
 * (the old behavior) showed literal `#`/`-`/`**` in the browser — a "website" that looked like a text
 * dump. This is a small, dependency-free, SAFE Markdown subset: ATX headings (`#`..`######`),
 * unordered (`-`/`*`) and ordered (`1.`) lists, blockquotes, fenced/`` `code` `` and `**bold**` /
 * `*italic*`, and `[text](url)` links — every text run is HTML-escaped FIRST (no raw-HTML passthrough)
 * and link hrefs are sanitized to `http(s):`/`mailto:`/relative only (no `javascript:`), so the output
 * is inert. Production rendering still flows through the resolved render kit (e.g. `@ever-zero/kit-html`);
 * this is the preview's built-in lowering for the creds-free offline plan.
 */
export function markdownToInertHtml(md: string): string {
  const sanitizeHref = (raw: string): string => {
    const href = raw.trim();
    if (/^(https?:|mailto:)/i.test(href)) return href;
    if (/^[/#.]/.test(href)) return href; // relative / anchor / path
    return "#"; // drop javascript:, data:, and anything unrecognized
  };
  // Inline spans on an ALREADY-escaped string (so injected markup can never become live HTML).
  const inline = (text: string): string => {
    let s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, (_m, c: string) => `<code>${c}</code>`);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      // `url` was escaped; unescape &amp; for the href check, re-escape for the attribute.
      const decoded = url.replace(/&amp;/g, "&");
      return `<a href="${escapeHtml(sanitizeHref(decoded))}">${label}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, (_m, b: string) => `<strong>${b}</strong>`);
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (_m, pre: string, i: string) => `${pre}<em>${i}</em>`);
    return s;
  };
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") { i++; continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2]!.trim())}</h${level}>`);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? "")) { quote.push((lines[i] ?? "").replace(/^>\s?/, "")); i++; }
      out.push(`<blockquote>${inline(quote.join(" "))}</blockquote>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i] ?? "")) { items.push((lines[i] ?? "").replace(/^\s*[-*]\s+/, "")); i++; }
      out.push(`<ul>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ul>`);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? "")) { items.push((lines[i] ?? "").replace(/^\s*\d+\.\s+/, "")); i++; }
      out.push(`<ol>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ol>`);
      continue;
    }
    // A paragraph runs until the next blank line.
    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? "").trim() !== "" && !/^(#{1,6})\s|^>\s?|^\s*[-*]\s+|^\s*\d+\.\s+/.test(lines[i] ?? "")) {
      para.push(lines[i] ?? "");
      i++;
    }
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("");
}

/** True iff `value` is a plausible PlanNode (has a string `type`). */
function isPlanNodeLike(value: unknown): value is PlanNodeLike {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

/**
 * Lower one structured `PlanNode` to an HTML fragment, deterministically. The node `type` maps to a
 * semantic tag (a tiny built-in kit); a `props.text` / `props.title` field becomes the text content;
 * children recurse. Unknown node types fall back to a `<div data-node="<type>">` so any kit's plan
 * still renders SOMETHING rather than throwing — the dev server is a preview, not a validator.
 */
export function planNodeToHtml(node: PlanNodeLike): string {
  const props = (node.props ?? {}) as Record<string, unknown>;
  const text =
    typeof props["text"] === "string"
      ? props["text"]
      : typeof props["title"] === "string"
        ? (props["title"] as string)
        : typeof props["label"] === "string"
          ? (props["label"] as string)
          : "";
  const inner =
    (text ? escapeHtml(text) : "") +
    (node.children ?? []).map((c) => planNodeToHtml(c)).join("");

  switch (node.type) {
    case "Text":
    case "Paragraph": {
      // The offline plan carries a page's grounded content as Markdown in `props.text`; render it to
      // INERT HTML so the preview shows a real formatted page (headings/lists/bold), not raw `#`/`-`.
      const body = text ? markdownToInertHtml(text) : "";
      const kids = (node.children ?? []).map((c) => planNodeToHtml(c)).join("");
      return body + kids;
    }
    case "Heading":
    case "Title":
      return `<h1>${inner}</h1>`;
    case "Link": {
      const href = typeof props["href"] === "string" ? escapeHtml(props["href"]) : "#";
      return `<a href="${href}">${inner || href}</a>`;
    }
    case "List": {
      const items = (node.children ?? []).map((c) => `<li>${planNodeToHtml(c)}</li>`).join("");
      return `<ul>${items}</ul>`;
    }
    case "Page":
    case "Section":
    case "Container":
      return `<section>${inner}</section>`;
    default:
      return `<div data-node="${escapeHtml(node.type)}">${inner}</div>`;
  }
}

/** Wrap a lowered body fragment in a minimal HTML document, injecting the live-reload client. */
export function htmlDocument(route: string, bodyFragment: string, opts?: { liveReload?: boolean; pageTitle?: string }): string {
  const reloadScript = opts?.liveReload === false ? "" : LIVE_RELOAD_CLIENT;
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n` +
    `<meta charset="utf-8">\n` +
    `<meta name="generator" content="ever-dev">\n` +
    (opts?.pageTitle !== undefined
      ? `<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(opts.pageTitle)}</title>\n<style>${PAGE_STYLE}</style>\n`
      : `<title>${escapeHtml(route)} — ever dev</title>\n`) +
    `</head>\n<body data-route="${escapeHtml(route)}">\n` +
    `<main id="ever-root">${bodyFragment}</main>\n` +
    reloadScript +
    `</body>\n</html>\n`
  );
}

/** The injected client that polls `/__ever/reload` and reloads the page when the epoch changes. */
const LIVE_RELOAD_CLIENT =
  `<script>(function(){var e=null;async function p(){try{var r=await fetch('/__ever/reload');` +
  `var n=await r.text();if(e!==null&&n!==e){location.reload();return;}e=n;}catch(_){}` +
  `setTimeout(p,1000);}p();})();</script>\n`;

// ---------------------------------------------------------------------------
// Render: route source → AgentProvider Output → HTML.
// ---------------------------------------------------------------------------

/**
 * Read a route's source data file (best-effort) so the prompt carries the page's REAL content. The
 * planner reports `source` RELATIVE TO ITS CONTENT ROOT (e.g. `index.md`, not `content/index.md`), so
 * the on-disk file is `<cwd>/<dir>/<source>` — resolving `<cwd>/<source>` would silently miss it and
 * the render would be a structural shell with no body (the BUG 2 root cause). When `dir` is absent
 * (a hand-built route, or a legacy caller), we fall back to `<cwd>/<source>` so behavior is unchanged.
 */
async function readSource(cwd: string, source: string, dir?: string): Promise<string | null> {
  const rel = dir ? path.join(dir, source) : source;
  try {
    return await fs.readFile(path.join(cwd, rel), "utf8");
  } catch {
    return null;
  }
}

/**
 * Build the replayable {@link GenerationTrace} for a rendered route (§15.2): its grounding `SourceRef`
 * (the source file the render drew on), the content-hash data version, and the kit/tier the dev serve
 * used. Deterministic + creds-free — the offline render path records the same provenance `0 why` reads.
 */
function traceForRoute(route: PlannedRoute, body: string): GenerationTrace {
  const sources: GroundingRef[] = route.source.length > 0 ? [{ uri: route.source, kind: "collection" }] : [];
  const dataVersion = dataVersionOf(body);
  return {
    intent: { locale: "en" },
    groundingSnapshot: { sources, dataVersion },
    dataVersion,
    modelVersion: "offline-dev",
    kitVersion: "ever-dev",
    seed: 0,
    tier: RenderTier.TemplateFill,
    cacheHit: "miss",
    audience: "human-html",
    timestamp: new Date().toISOString(),
  };
}

/**
 * Render ONE planned route to HTML by handing its source to the AgentProvider's `generate()` and
 * lowering the resulting structured `Output.plan` to HTML. This is the SAME seam the runtime drives
 * (Principle 8); with no credential the resolved provider is the deterministic OFFLINE one.
 *
 * When a {@link DiskTraceSink} is supplied, a {@link GenerationTrace} is RECORDED for the route so a
 * later, separate `0 why <url>` can resolve its provenance (§15.2) — the trace write is best-effort and
 * never fails the render. Omitting the sink keeps the historical no-trace behavior (additive).
 */
export async function renderRoute(
  cwd: string,
  agent: AgentProvider,
  route: PlannedRoute,
  opts?: {
    liveReload?: boolean;
    traceSink?: DiskTraceSink;
    instructionPreamble?: InstructionPreamble | null;
    outputMode?: OutputModeRenderHook | null;
  },
): Promise<RenderedRoute> {
  const source = opts?.traceSink ? await renderSource(cwd, route.dir, route.source) : undefined;
  const contents = await readSource(cwd, route.source, route.dir);
  const body = contents ?? "";
  const output: Output = await agent.generate(
    { intent: { kind: "render-route", route: route.route, source: route.source, body } },
    {
      providerOptions: {
        outputSchema: DEV_OUTPUT_SCHEMA,
        route: route.route,
        // Thread the 041 instruction-layer preamble onto the live render call (FR-014) so the Agent
        // prepends the authored <instructions> block + the offline floor records it on the served plan.
        // ABSENT/null ⇒ omitted ⇒ byte-identical to before (the greenfield zero-cost case, FR-010).
        ...(opts?.instructionPreamble ? { instructionPreamble: opts.instructionPreamble } : {}),
      },
    },
  );
  const plan = (output as unknown as { plan?: unknown }).plan;

  // OPT-IN OUTPUT MODE (004/018 FR-010): when the author declared an `output:` mode + its renderer
  // plugin, lower the SAME structured plan through that mode's renderer (React for `app:rsc`, the mobile
  // shell's web build for `mobile`). A declining hook (no renderer, or a non-plan output) returns
  // `undefined`, so we fall back to the built-in inert lowering — byte-identical to the default path.
  let fragment: string | undefined;
  if (opts?.outputMode && isPlanNodeLike(plan)) {
    try {
      fragment = await opts.outputMode.lowerPlanToHtml(plan);
    } catch {
      // A renderer failure (e.g. a missing optional peer for `app:rsc`) must never crash the dev
      // render — degrade to the inert built-in lowering below (honest fallback, NFR-001).
      fragment = undefined;
    }
  }
  if (fragment === undefined) {
    fragment = isPlanNodeLike(plan)
      ? planNodeToHtml(plan)
      : `<p>${escapeHtml(`no plan rendered for ${route.route}`)}</p>`;
  }
  // Persist the render trace so `0 why` can explain this URL's provenance (best-effort, never throws).
  if (opts?.traceSink) {
    await opts.traceSink.write({
      route: route.route,
      trace: traceForRoute(route, body),
      ...(source && contents !== null ? { source } : {}),
    });
  }
  return {
    route: route.route,
    source: route.source,
    html: htmlDocument(route.route, fragment, opts),
    // The Markdown projection is the route's OWN committed source body — the grounded Markdown the HTML
    // was lowered from — served for the Markdown audience with NO protocol plugin (FR-012). Empty when
    // the route has no on-disk source (a hand-built route), in which case the HTML path is served.
    markdown: body,
  };
}

/** Render every planned route under `cwd` (deterministic order from {@link planRoutes}). */
export async function renderAllRoutes(
  cwd: string,
  agent: AgentProvider,
  opts?: {
    liveReload?: boolean;
    traceSink?: DiskTraceSink;
    instructionPreamble?: InstructionPreamble | null;
    outputMode?: OutputModeRenderHook | null;
  },
): Promise<RenderedRoute[]> {
  const routes = await planRoutes(cwd);
  const rendered: RenderedRoute[] = [];
  for (const r of routes) {
    rendered.push(
      await renderRoute(cwd, agent, r, {
        ...(opts?.liveReload !== undefined ? { liveReload: opts.liveReload } : {}),
        ...(opts?.traceSink ? { traceSink: opts.traceSink } : {}),
        ...(opts?.instructionPreamble !== undefined ? { instructionPreamble: opts.instructionPreamble } : {}),
        ...(opts?.outputMode !== undefined ? { outputMode: opts.outputMode } : {}),
      }),
    );
  }
  // An empty repo still serves a single placeholder index so the dev origin is never a hard 404.
  if (rendered.length === 0) {
    rendered.push({
      route: "/",
      source: "",
      html: htmlDocument("/", `<p>${escapeHtml("ever dev — no content yet. Teach the site with `0 fact`.")}</p>`, opts),
      markdown: "ever dev — no content yet. Teach the site with `0 fact`.\n",
    });
  }
  return rendered;
}

// ---------------------------------------------------------------------------
// Progressive instant home (030 §41/§60, FR-001/FR-002/NFR-007).
// ---------------------------------------------------------------------------

/** The kit + data version stamped on the tail's idempotency keys (mirrors {@link traceForRoute}). */
const INSTANT_HOME_KIT_VERSION = "ever-dev";

/**
 * Derive the 030 {@link DeclaredSiteMap} from the planned routes (§8.1 bootstrap signal input). The
 * home route is selected DETERMINISTICALLY by {@link buildSiteMap} (index-first, then the first nav
 * route, then the first route — FR-016). Each declared route's `intent` is its source path (a stable,
 * scrub-safe label the offline floor grounds on); the index route is marked `nav` so a nav-less repo
 * still has a home. Empty input yields a single synthesized `/` route so the turn always has a home.
 */
export function declaredSiteMapFromRoutes(planned: readonly (PlannedRoute | RenderedRoute)[]): DeclaredSiteMap {
  const declared: DeclaredRoute[] =
    planned.length > 0
      ? planned.map((r) => ({ path: r.route, intent: r.source || r.route, nav: r.route === "/" }))
      : [{ path: "/", intent: "index", nav: true }];
  return buildSiteMap(declared);
}

/**
 * The crawlable SKELETON body for a not-yet-built tail route (030 FR-003): a stable 200 placeholder the
 * server serves until the background tail flips the route to live. It is inert HTML (Constitution P6),
 * carries the live-reload client so the page refreshes itself the moment the tail fills the route in,
 * and names the route so the page is never blank. NOT a 404 — the route EXISTS, it is just still building.
 */
export function skeletonRoute(route: string, opts?: { liveReload?: boolean }): RenderedRoute {
  const body = `<p data-ever-skeleton="1">${escapeHtml(`Building ${route}… (this route fills in shortly)`)}</p>`;
  return { route, source: "", html: htmlDocument(route, body, opts), markdown: "" };
}

// ---------------------------------------------------------------------------
// Serve: a real node:http server + fs.watch live-reload.
// ---------------------------------------------------------------------------

/**
 * Bind `server` to `startPort` on `host`, falling back to the NEXT port on `EADDRINUSE` up to
 * `maxAttempts` extra tries. Resolves once the listener is bound (on whichever port succeeded). The
 * server's own `error` listener is detached between attempts so a recovered collision does not leave a
 * stale one-shot handler. A non-`EADDRINUSE` error — or exhausting the attempts — rejects with the
 * last error (so `0 dev` surfaces a real, actionable failure rather than silently looping forever).
 * Exported so a test can drive the fallback with a pre-bound port without a full dev server.
 */
export function listenWithFallback(
  server: http.Server,
  startPort: number,
  host: string,
  maxAttempts: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let port = startPort;
    let attemptsLeft = maxAttempts;
    const tryListen = (): void => {
      const onError = (err: NodeJS.ErrnoException): void => {
        server.removeListener("error", onError);
        // Only a port collision is recoverable by incrementing; any other bind error is fatal.
        if (err.code === "EADDRINUSE" && attemptsLeft > 0) {
          attemptsLeft -= 1;
          port += 1;
          tryListen();
          return;
        }
        reject(err);
      };
      server.once("error", onError);
      server.listen(port, host, () => {
        server.removeListener("error", onError);
        resolve();
      });
    };
    tryListen();
  });
}

/** Read a single request header value (Node lower-cases header names), or `null` when absent. */
function headerValue(req: http.IncomingMessage, name: string): string | null {
  const v = req.headers[name];
  if (v === undefined) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

/**
 * Does the `Accept` header ask for the MARKDOWN audience (FR-012)? True when it lists `text/markdown`
 * (or `text/x-markdown`) or `text/plain` and does NOT explicitly prefer `text/html` — so a browser's
 * `text/html,application/xhtml+xml,...` stays on the human HTML path while a crawler asking for
 * `text/markdown` gets Markdown. A missing/`* / *` Accept is the default HTML path (returns false).
 */
export function wantsMarkdown(acceptHeader: string | null): boolean {
  if (acceptHeader === null) return false;
  const accept = acceptHeader.toLowerCase();
  if (/\btext\/html\b/.test(accept)) return false; // explicit HTML preference wins → human path.
  return /\btext\/(x-)?markdown\b/.test(accept) || /\btext\/plain\b/.test(accept);
}

/**
 * Drive a bundled-surface {@link FetchHandler} for the incoming Node request and pipe its web-standard
 * `Response` back onto the node:http response. The surface URL (`surfaceUrl`, possibly rewritten by
 * content negotiation, e.g. `/api/jobs?id=staff`) is resolved against the server's own origin so the
 * handler sees a valid absolute `Request.url`. The request body is forwarded for POST/DELETE (MCP
 * JSON-RPC). Errors degrade to a 500 rather than crashing the listener.
 */
async function serveViaFetchHandler(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  handler: FetchHandler,
  surfaceUrl: string,
  host: string,
  port: number,
): Promise<void> {
  try {
    const origin = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
    const method = req.method ?? "GET";
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    let body: string | undefined;
    if (method !== "GET" && method !== "HEAD") body = await readRequestBody(req);
    const request = new Request(`${origin}${surfaceUrl}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
    const response = await handler(request);
    const outHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      outHeaders[key] = value;
    });
    if (!outHeaders["cache-control"]) outHeaders["cache-control"] = "no-store";
    res.writeHead(response.status, outHeaders);
    const text = await response.text();
    res.end(text);
  } catch (err) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(`surface error: ${(err as Error).message}`);
  }
}

/**
 * Drive the 038 LIVE inbound-channel runtime for one delivery and map its outcome onto the node:http
 * response (FR-006). Reads the body, builds the transport-neutral structural `{ body, headers, method,
 * url }` request the kinds normalize over, and runs `channels.accept(name, req)`:
 *   - ok ⇒ 200 (inline http reply) / 202 (out-of-band webhook ack) — a tiny JSON `{ ok, kind, status }`;
 *   - auth/verify/gate failure ⇒ 401 with an attributable `{ ok:false, reason }` — NEVER a 404.
 * Errors degrade to a 401 (fail-closed) rather than crashing the listener — an inbound credential
 * boundary must never fall open on an internal error.
 */
async function serveInboundChannel(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  channels: ChannelsRuntime,
  name: string,
  rawUrl: string,
): Promise<void> {
  try {
    const body = await readRequestBody(req);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      headers[k] = Array.isArray(v) ? v.join(", ") : v;
    }
    const outcome = await channels.accept(name, {
      body,
      headers,
      method: req.method ?? "POST",
      url: rawUrl,
    });
    res.writeHead(outcome.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    if (outcome.ok) {
      res.end(JSON.stringify({ ok: true, kind: name, status: outcome.status }));
    } else {
      res.end(JSON.stringify({ ok: false, kind: name, status: 401, ...(outcome.reason ? { reason: outcome.reason } : {}) }));
    }
  } catch (err) {
    // Fail closed: an internal error on an inbound credential boundary is a 401, never a fall-open 200.
    res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: false, kind: name, status: 401, reason: `channel error: ${(err as Error).message}` }));
  }
}

/** Read the full request body as a UTF-8 string (bounded by the caller's overall request lifecycle). */
function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => (data += chunk.toString("utf8")));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

/**
 * Start the REAL local dev server. Renders every route via the AgentProvider, serves them over a
 * bound `node:http` listener (ephemeral port when `port` is `0`/omitted), and — when `liveReload` is
 * on — watches the content roots so a change RE-RENDERS the affected routes and bumps the reload
 * epoch the injected client polls. Returns a handle carrying the REAL listening URL. A requested port
 * that is already taken can AUTO-FALL-BACK to the next free one via `opts.portFallbackAttempts`.
 */
export async function startDevServer(opts: DevServerOptions): Promise<DevServer> {
  const host = opts.host ?? "127.0.0.1";
  const liveReload = opts.liveReload ?? true;
  // Record a render trace per route so `0 why <url>` can resolve provenance later (§15.2). The sink is
  // durable (on-disk under `.ever/traces/`); writing a trace is best-effort and never fails a render.
  const traceSink = new DiskTraceSink(opts.cwd);
  // The 041 instruction-layer preamble threaded onto every route render (FR-014); null ⇒ omitted.
  const instructionPreamble = opts.instructionPreamble ?? null;
  // The 038 live inbound-channel runtime; null ⇒ the channels surface is not mounted (byte-identical).
  const channels = opts.channels ?? null;
  // The opt-in output-mode render hook (004/018); null ⇒ the built-in inert lowering (byte-identical).
  const outputMode = opts.outputMode ?? null;
  const renderOpts = { liveReload, traceSink, instructionPreamble, outputMode } as const;
  // A teaching turn already paid for planning. Render only the pages that actually
  // landed, without another model call or exposing unrelated data from the project.
  const renderSite = async (): Promise<RenderedRoute[]> => {
    const files = opts.consolePages?.();
    if (!files) return renderAllRoutes(opts.cwd, opts.agent, renderOpts);
    const pages = [];
    for (const file of files) {
      const match = /^content\/([a-z0-9-]+)\.md$/.exec(file);
      if (!match) continue;
      const source = file.slice("content/".length);
      const route = match[1] === "index" ? "/" : "/" + match[1];
      const dir = "content";
      const folder = path.join(opts.cwd, dir);
      try {
        if (!(await fs.lstat(folder)).isDirectory() || !(await fs.lstat(path.join(folder, source))).isFile()) continue;
        const markdown = await fs.readFile(path.join(folder, source), "utf8");
        const title = /^# (.+)/.exec(markdown)?.[1]?.trim() || source;
        pages.push({ route, source, dir, markdown, title });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    const links = pages.map(({ route, title }) => ({ route, title: escapeHtml(title) }));
    return Promise.all(pages.map(async (page) => {
      const { route, source, markdown, title } = page;
      await traceSink.write({ route, trace: traceForRoute(page, markdown) });
      const content = pageLayout(links, route, markdownToInertHtml(markdown));
      return { route, source, markdown, html: htmlDocument(route, content, { liveReload, pageTitle: title }) };
    }));
  };
  let routes: RenderedRoute[];
  let epoch = 0;

  // The listening URL points at /. Keep a lookup alias to the chosen home when there is
  // no index. The route list, render traces and background work keep their original paths.
  const byRoute = (homePath = declaredSiteMapFromRoutes(routes).home.path): Map<string, RenderedRoute> => {
    const map = new Map(routes.map((r) => [r.route, r]));
    const home = map.get(homePath);
    if (home && !map.has("/")) map.set("/", home);
    return map;
  };
  let routeMap = new Map<string, RenderedRoute>();

  // The 030 instant-home tail (enqueued after HOME resolved) — populated only on the opt-in `instantHome`
  // path; `null` otherwise (the historical whole-site render). `drainTail` resolves once every enqueued
  // tail step reaches a terminal state (done/abandoned) — the deterministic `whenTailIdle` drain point.
  let instantHomeTail: BackgroundTail | null = null;
  let drainTail: () => Promise<void> = async () => {};

  if (opts.instantHome) {
    // PROGRESSIVE INSTANT HOME (030 §41/§60, FR-001/FR-002/NFR-007): render HOME first, serve it the
    // moment it resolves, and ENQUEUE the rest of the site map to a creds-free durable tail that fills
    // the route map in AFTER the URL is live — never awaited on the critical path (FR-002). This is the
    // shipped `0` caller for `runInstantHomeTurn` the killer-demo turn was missing.
    const planned = await planRoutes(opts.cwd);
    const plannedByPath = new Map(planned.map((p) => [p.route, p]));
    const siteMap = declaredSiteMapFromRoutes(planned);

    // Seed the route map with a crawlable SKELETON for every non-home route so a tail route that has not
    // built yet serves a stable 200 placeholder (FR-003), not a 404, until the tail flips it to live.
    routes = [];
    for (const r of siteMap.routes) {
      if (r.path === siteMap.home.path) continue;
      routes.push(skeletonRoute(r.path, { liveReload }));
    }
    routeMap = byRoute(siteMap.home.path);

    // Render ONE planned route (by path) and splice it into the live route map, bumping the reload epoch
    // so an open skeleton page refreshes into the live route. The declared-but-unscanned home falls back
    // to the placeholder index render (an empty repo). This is the SAME `renderRoute` seam the whole-site
    // path uses — the tail is scheduling only, not a second renderer (FR-010).
    const renderInto = async (path: string, intent: string): Promise<RenderedRoute> => {
      const p = plannedByPath.get(path);
      const rendered = p
        ? await renderRoute(opts.cwd, opts.agent, p, renderOpts)
        : {
            route: path,
            source: "",
            html: htmlDocument(path, `<p>${escapeHtml(`no content yet for ${path}`)}</p>`, { liveReload }),
            markdown: "",
          };
      routes = [...routes.filter((r) => r.route !== path), rendered];
      // The order of completed tail renders must not change the preview home.
      routeMap = byRoute(siteMap.home.path);
      epoch += 1;
      void intent;
      return rendered;
    };

    // The tail's RenderPipeline: render the route through the same seam, reporting a `live` Tier-2 outcome
    // (the offline floor renders at TemplateFill). A render failure degrades to a `fell-back`/skeleton
    // outcome (FR-011) — it never poisons the rest of the tail.
    const pipeline: RenderPipeline = {
      async render({ route, intent }): Promise<BuildOutcome> {
        try {
          await renderInto(route, intent);
          return { state: "live", tier: 2 };
        } catch {
          return { state: "fell-back", via: "skeleton", reason: "ungrounded" };
        }
      },
    };

    // The creds-free LOCAL durable background build (FR-005/FR-006/D3) — no vendor, no secret. It owns
    // the tail's step ledger + retry + resume. A tiny terminal-outcome observer lets `whenTailIdle()`
    // drain the tail deterministically (each enqueued step fires exactly one onComplete/onAbandon).
    let terminalCount = 0;
    let onDrain: (() => void) | null = null;
    const bg: BackgroundBuild = createLocalDurableBackgroundBuild({
      observer: {
        onComplete: () => {
          terminalCount += 1;
          onDrain?.();
        },
        onAbandon: () => {
          terminalCount += 1;
          onDrain?.();
        },
      },
    });

    // Run the killer-demo turn: HOME resolves to the live preview URL; the tail is enqueued, not awaited.
    const result = await runInstantHomeTurn({
      siteMap,
      signal: bootstrapSignal(siteMap),
      bg,
      pipeline,
      singleFlight: new BuildSingleFlight(),
      versions: { kitVersion: INSTANT_HOME_KIT_VERSION, dataVersion: `dev-${epoch}` },
      // HOME is the single render the user waits on — render it + register it before the URL goes live.
      resolveHome: async (home) => {
        const rendered = await renderInto(home.path, home.intent);
        return { previewUrl: rendered.route };
      },
    });
    instantHomeTail = result.tail;

    // The deterministic drain: resolve once every enqueued tail step has reached a terminal state. Never
    // on the request/critical path — the preview URL is already live before any caller awaits this.
    const totalSteps = result.tail.steps.length;
    drainTail = (): Promise<void> =>
      new Promise<void>((resolve) => {
        if (terminalCount >= totalSteps) return resolve();
        onDrain = () => {
          if (terminalCount >= totalSteps) resolve();
        };
      });
  } else {
    // DEFAULT (byte-identical to before): render EVERY route up-front (the whole-site render).
    routes = await renderSite();
    routeMap = byRoute();
  }

  // BI-MODAL agent surfaces (P7): default to the surfaces derived from the SAME content scan, unless
  // the caller injected its own or passed `null` to keep the historical HTML-only behavior. An empty
  // repo yields an empty surface map, so the default `Accept: text/html` path stays byte-unchanged.
  const autoSurfaces = opts.surfaces === undefined;
  const defaultSurfaces = async () => opts.consolePages?.() ? null : buildDefaultSurfaces(opts.cwd);
  let surfaces: DefaultSurfaces | null = autoSurfaces ? await defaultSurfaces() : (opts.surfaces ?? null);

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? "/";
    const url = rawUrl.split("?")[0]!;
    // The live-reload poll endpoint: the client compares this epoch to its last seen value.
    if (url === "/__ever/reload") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end(String(epoch));
      return;
    }
    const normalized = url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url;

    // (m) MARKDOWN CONTENT NEGOTIATION (FR-012 — the one audience that needs NO protocol plugin): a
    //     request for a route's Markdown — either a trailing `.md` on the URL (`/about.md`) or an
    //     `Accept: text/markdown`/`text/plain` header on the route — is served the route's OWN grounded
    //     Markdown projection (its committed source body) with `text/markdown; charset=utf-8`. This is
    //     resolved against the KNOWN route set: a `.md` suffix strips to its base route, and only a route
    //     that EXISTS (with a non-empty Markdown body) is served — an unknown `.md` falls through to the
    //     normal 404 below. The default `Accept: text/html` (and a missing Accept) is untouched: it never
    //     enters this branch, so a browser still gets HTML byte-for-byte.
    const hasMdSuffix = normalized.length > 3 && normalized.endsWith(".md");
    const mdBaseRoute = hasMdSuffix ? normalized.slice(0, -3) || "/" : normalized;
    const acceptsMarkdown = wantsMarkdown(headerValue(req, "accept"));
    if (hasMdSuffix || acceptsMarkdown) {
      const mdRoute = routeMap.get(mdBaseRoute);
      if (mdRoute && mdRoute.markdown.length > 0) {
        res.writeHead(200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" });
        res.end(mdRoute.markdown);
        return;
      }
      // A `.md` suffix on an UNKNOWN route (no base route matched) is a genuine 404 — fall through with
      // the suffix stripped so the 404 body names the intended route. An `Accept: text/markdown` on an
      // unknown route also falls through to the 404 below.
      if (hasMdSuffix) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end(htmlDocument(mdBaseRoute, `<p>${escapeHtml(`404 — no route ${mdBaseRoute}`)}</p>`, { liveReload }));
        return;
      }
    }

    // (a) A direct request to a BUNDLED agent surface path (`/api`, `/api/openapi.json`,
    //     `/api/<collection>`, `/llms.txt`, `/llms-full.txt`, `/mcp`) is delegated to its FetchHandler.
    //     This is what makes those surfaces no longer 404 in the default binary (P7).
    if (surfaces !== null) {
      const surfaceHandler = surfaces.handlers.get(url) ?? surfaces.handlers.get(normalized);
      if (surfaceHandler) {
        void serveViaFetchHandler(req, res, surfaceHandler, rawUrl, host, port);
        return;
      }
    }

    const match = routeMap.get(normalized) ?? routeMap.get(url);
    if (match) {
      // (b) An existing HTML route — but if the Accept header prefers an agent audience, serve the
      //     SAME grounded fact through the matching agent surface (content negotiation, P7). The
      //     default `Accept: text/html` (and a missing Accept) returns the HTML byte-for-byte unchanged.
      if (surfaces !== null) {
        const negotiated = surfaces.negotiate(normalized, headerValue(req, "accept"));
        if (negotiated) {
          void serveViaFetchHandler(req, res, negotiated.handler, negotiated.url, host, port);
          return;
        }
      }
      // OBSERVABILITY (041 FR-014): when the instruction layer was folded into the live render, surface
      // its stable contentHash on a response header so the served route's instruction provenance is
      // observable end-to-end over HTTP (the served HTML is the lowered plan; the header carries the
      // `git diff`-grade hash). ABSENT/null ⇒ no header (the greenfield zero-cost case, FR-010).
      const htmlHeaders: Record<string, string> = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      };
      if (instructionPreamble && instructionPreamble.text.trim().length > 0) {
        htmlHeaders["x-ever-instructions"] = instructionPreamble.contentHash;
      }
      res.writeHead(200, htmlHeaders);
      res.end(match.html);
      return;
    }

    // (c) 038 INBOUND CHANNELS (the missing return leg, FR-006): when a channels runtime is mounted and
    //     the request targets `${prefix}/<name>` with a declared kind, run the SHIPPED provider's
    //     `accept` (authenticate → verify → normalize → Untrusted + gate → bridge.handle → reply). On ok
    //     reply 200 (inline http) / 202 (out-of-band webhook ack); on an auth/verify/gate failure reply
    //     401 — NEVER a 404 (the route EXISTS; the credential/gate failed). The channels surface is
    //     reached only AFTER the HTML/agent-surface match, so a page route is never shadowed.
    if (channels !== null && url.startsWith(`${channels.prefix}/`)) {
      const name = url.slice(channels.prefix.length + 1).split("/")[0] ?? "";
      if (channels.kinds.has(name)) {
        void serveInboundChannel(req, res, channels, name, rawUrl);
        return;
      }
    }

    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(htmlDocument(url, `<p>${escapeHtml(`404 — no route ${url}`)}</p>`, { liveReload }));
  });

  // BIND with optional PORT AUTO-FALLBACK: on `EADDRINUSE` (the requested port is taken), try the next
  // port up to `portFallbackAttempts` times before giving up — so `0 dev` does not hard-fail when the
  // default port is already serving another app. An ephemeral request (`port: 0`) never collides, so
  // it never retries. Any OTHER bind error (e.g. EACCES) rejects immediately — only a port collision is
  // recoverable by incrementing. The requested-but-unavailable case with no attempts left rejects with
  // the original EADDRINUSE (the historical behavior when `portFallbackAttempts` is the default 0).
  const requestedPort = opts.port ?? 0;
  const maxAttempts = requestedPort === 0 ? 0 : Math.max(0, opts.portFallbackAttempts ?? 0);
  await listenWithFallback(server, requestedPort, host, maxAttempts);

  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : (opts.port ?? 0);
  const url = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;

  const rerender = async (): Promise<number> => {
    routes = await renderSite();
    routeMap = byRoute();
    // Rebuild the auto-derived bi-modal surfaces too, so a newly added collection/page is reflected on
    // the agent surfaces after a live-reload (an injected or disabled `surfaces` is left untouched).
    if (autoSurfaces) surfaces = await defaultSurfaces();
    epoch += 1;
    return epoch;
  };

  // LIVE-RELOAD: watch each existing content root; a change debounces into one re-render that bumps
  // the epoch the injected client polls. A missing root is simply not watched (no error).
  const watchers: nodeFs.FSWatcher[] = [];
  let debounce: NodeJS.Timeout | null = null;
  if (liveReload) {
    for (const dir of CONTENT_DIRS) {
      const abs = path.join(opts.cwd, dir);
      try {
        const w = nodeFs.watch(abs, { recursive: true }, () => {
          if (debounce) clearTimeout(debounce);
          debounce = setTimeout(() => {
            // A transient read or renderer failure must not terminate the live console.
            void rerender().catch(() => {});
          }, 50);
        });
        watchers.push(w);
      } catch {
        /* content root absent — nothing to watch here. */
      }
    }
  }

  let closed = false;
  return {
    url,
    port,
    get routes(): readonly RenderedRoute[] {
      return routes;
    },
    reloadEpoch: () => epoch,
    rerender,
    instantHomeTail,
    whenTailIdle: drainTail,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (debounce) clearTimeout(debounce);
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          /* already closed */
        }
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
