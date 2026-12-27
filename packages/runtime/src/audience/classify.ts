/**
 * Human|agent classification + audience derivation (§7 step 2, §55, FR-003).
 *
 * Resolve classifies WHO is asking (human vs agent) and derives the projection AUDIENCE
 * (human-html | agent-md | agent-json | mcp | crawler). Audience is the ONE cache-key field that
 * differs between an otherwise-identical human and agent request (§10 Listing 3): a single
 * synthesis is paid once and projected per audience (Constitution P7).
 *
 * Grounding: §7 step 2, §55, §10 Listing 3, Constitution P7. Nothing invented.
 */

import type { Audience, Requester } from "../types.js";

/** Coarse crawler/bot detection from the User-Agent (search crawlers → indexable shared HTML). */
export const CRAWLER_UA = /bot|crawl|spider|slurp|bingpreview|googlebot|duckduckbot|baiduspider/i;

/** Markers that indicate a tool-using agent rather than a browser. */
export const AGENT_UA = /\b(curl|httpie|python-requests|node-fetch|okhttp|axios|claude|gpt|llm|agent)\b/i;

/** Accept-header media types that explicitly negotiate a machine surface → agent. */
export const MACHINE_ACCEPT = /application\/json|text\/markdown|application\/mcp/i;

/**
 * Tunable detection patterns — all OPTIONAL, defaulting to the exported constants (current behavior).
 * Lets a deployment widen crawler/agent detection (e.g. a new bot UA) WITHOUT forking this module.
 */
export interface ClassifyOptions {
  /** Override the crawler User-Agent pattern (defaults to {@link CRAWLER_UA}). */
  crawlerUa?: RegExp;
  /** Override the agent User-Agent pattern (defaults to {@link AGENT_UA}). */
  agentUa?: RegExp;
  /** Override the machine-negotiation Accept pattern (defaults to {@link MACHINE_ACCEPT}). */
  machineAccept?: RegExp;
}

/**
 * Classify the requester from headers. A request is an AGENT when it negotiates a machine format,
 * declares an MCP/agent accept type, or sends an agent-shaped User-Agent; otherwise a HUMAN.
 * Crawlers are humans-for-classification but get the `crawler` audience (indexable HTML).
 *
 * @param headers the request headers (a `null`/missing value is treated as empty — never throws).
 * @param options OPTIONAL detection-pattern overrides — defaults preserve current behavior.
 */
export function classifyRequester(headers: Headers, options: ClassifyOptions = {}): Requester {
  const accept = headers.get("accept") ?? "";
  const ua = headers.get("user-agent") ?? "";

  // Explicit machine negotiation → agent.
  if ((options.machineAccept ?? MACHINE_ACCEPT).test(accept)) return "agent";
  if ((options.agentUa ?? AGENT_UA).test(ua)) return "agent";
  return "human";
}

/**
 * Derive the projection audience from the requester + content negotiation. The order of preference
 * follows the Accept header so an agent that asks for MCP/JSON/MD gets exactly that surface; a
 * crawler is detected first so it always gets indexable shared HTML.
 *
 * @param headers   the request headers.
 * @param requester the classification from {@link classifyRequester}.
 * @param options   OPTIONAL detection-pattern overrides — defaults preserve current behavior.
 */
export function deriveAudience(
  headers: Headers,
  requester: Requester,
  options: ClassifyOptions = {},
): Audience {
  const ua = headers.get("user-agent") ?? "";
  if ((options.crawlerUa ?? CRAWLER_UA).test(ua)) return "crawler";

  if (requester === "agent") {
    const accept = headers.get("accept") ?? "";
    if (/application\/mcp/i.test(accept)) return "mcp";
    if (/text\/markdown/i.test(accept)) return "agent-md";
    if (/application\/json/i.test(accept)) return "agent-json";
    // An agent with no explicit format preference reads Markdown by default (§55).
    return "agent-md";
  }
  return "human-html";
}
