/**
 * Web request contract v1 (§7, §10, spec 058 FR-001..003).
 * Shared test vectors cover the Rust host as well. A cache decision is never an auth grant.
 */
import type { Audience } from "../types.js";

/** Only these exact URL pathnames opt into negotiated GET / HEAD document handling. */
export type WebRoutes = Readonly<Record<string, "public" | "private">>;

export interface WebRequest {
  readonly method: string;
  readonly accept: string | null;
  /** True for an authenticated principal OR the presence of credential headers, even empty. */
  readonly credentials: boolean;
  readonly privateRoute: boolean;
}

const REPRESENTATIONS = [
  ["text/html", "human-html"],
  ["application/json", "agent-json"],
  ["text/markdown", "agent-md"],
] as const satisfies readonly (readonly [string, Audience])[];

export type WebDecision =
  | { status: 405 | 406; sendBody: false; shared: false }
  | {
      status: 200;
      audience: (typeof REPRESENTATIONS)[number][1];
      mediaType: (typeof REPRESENTATIONS)[number][0];
      sendBody: boolean;
      shared: boolean;
    };

interface Range {
  media: string;
  weight: number;
  charset: boolean;
}

function trim(value: string): string {
  let start = 0;
  let end = value.length;
  while (value[start] === " " || value[start] === "\t") start++;
  while (end > start && (value[end - 1] === " " || value[end - 1] === "\t")) end--;
  return value.slice(start, end);
}

/** A comma inside an extension's quoted value cannot introduce a second preference. */
function* splitRanges(value: string): Generator<string> {
  let start = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    if (quoted && value[i] === "\\") i++;
    else if (value[i] === '"') quoted = !quoted;
    else if (!quoted && value[i] === ",") {
      yield value.slice(start, i);
      start = i + 1;
    }
  }
  if (!quoted) yield value.slice(start);
}

function parseRange(value: string): Range | undefined {
  const [type, ...params] = value.toLowerCase().split(";");
  let weight: number | undefined;
  let charset = false;
  for (const param of params) {
    const field = trim(param);
    if (field.startsWith("q=")) {
      if (weight !== undefined || !/^(?:0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)$/.test(field.slice(2))) {
        return undefined;
      }
      weight = Math.round(Number(field.slice(2)) * 1000);
    } else if (!charset && (field === "charset=utf-8" || field === 'charset="utf-8"')) {
      charset = true;
    } else {
      return undefined;
    }
  }
  return { media: trim(type ?? ""), weight: weight ?? 1000, charset };
}

/** RFC 9110 §12.5.1. Pick the most specific matching range BEFORE comparing weights. */
function preference(media: string, ranges: Range[]): [number, number] {
  const wildcard = media.slice(0, media.indexOf("/")) + "/*";
  let best = -1;
  let weight = 0;
  for (const range of ranges) {
    const rank = range.media === media ? 2 : range.media === wildcard ? 1 : range.media === "*/*" ? 0 : -1;
    if (rank < 0) continue;
    const specificity = 2 * rank + Number(range.charset);
    if (specificity > best || (specificity === best && range.weight > weight)) {
      best = specificity;
      weight = range.weight;
    }
  }
  return [weight, best];
}

export function decideWebRequest(request: WebRequest): WebDecision {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return { status: 405, sendBody: false, shared: false };
  }
  const ranges: Range[] = [];
  for (const item of splitRanges(request.accept ?? "*/*")) {
    const range = parseRange(item);
    if (range) ranges.push(range);
  }
  let winner: WebDecision = { status: 406, sendBody: false, shared: false };
  let bestWeight = 0;
  let bestRank = -1;
  for (const [mediaType, audience] of REPRESENTATIONS) {
    const [weight, rank] = preference(mediaType, ranges);
    if (weight === 0 || weight < bestWeight || (weight === bestWeight && rank <= bestRank)) continue;
    bestWeight = weight;
    bestRank = rank;
    winner = {
      status: 200,
      audience,
      mediaType,
      sendBody: request.method === "GET",
      shared: !request.credentials && !request.privateRoute,
    };
  }
  return winner;
}
