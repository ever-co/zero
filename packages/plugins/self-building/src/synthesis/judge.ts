/**
 * @ever-zero/plugin-self-building — judge.ts: the REAL faithfulness judge + eval scorer (B5 / B6).
 *
 * The grounding-check (ground-check.ts) and the gate (gate.ts) both CONSUME an {@link EvalHarness}
 * (CON-001 — "this feature CALLS it; it does not implement it"). The package ships only a deterministic
 * MOCK harness (test/helpers.ts) so the offline pass is creds-free. This module REALIZES a live harness
 * backed by an OpenAI / Vercel-AI-Gateway CHAT model over `fetch` (no SDK — CON-001):
 *
 *   - B5 {@link createOpenAIEvalHarness}.judgeFaithfulness — given an intent and the grounding refs the
 *     retrieval returned, ask the model whether the refs actually SUPPORT answering the intent, and
 *     return a [0,1] faithfulness score. A grounded/backed intent scores at/above the floor; an
 *     unbacked one (refs that don't address the intent) scores below it.
 *   - B5 {@link createCorpusGroundingPath} — a tiny REAL retrieval corpus: a {@link GroundingPath}
 *     whose `retrieve(query)` returns the corpus docs whose text overlaps the query (so a backed intent
 *     gets real refs and an unbacked one gets none). This is the "tiny real retrieval corpus" B5 wants.
 *   - B6 {@link createOpenAIEvalHarness}.scoreProposal — score a rendered proposal on the four gated
 *     dimensions (faithfulness + policy + a11y + linkIntegrity) with the live model, so the four-eval
 *     admit/reject decision and the stricter route-creation bar are driven by a REAL scorer.
 *
 * The mock harness stays the creds-free default everywhere; this is an ADDITIVE, injected harness the
 * live tests use. Endpoint is OpenAI by default, or the AI Gateway when `useGateway` is set (so the
 * SAME harness works with either `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY`).
 */

import type {
  EvalHarness,
  GroundingPath,
  ProposalEvals,
  RouteProposal,
} from '../contracts.js';

/** The OpenAI chat-completions REST endpoint (talked to over `fetch`, no SDK — CON-001). */
export const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
/** The Vercel AI Gateway chat-completions endpoint (OpenAI-compatible). */
export const AI_GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
/** A small, cheap chat model that returns JSON reliably. */
export const DEFAULT_JUDGE_MODEL = 'gpt-4o-mini';

/** Options for the OpenAI/AI-Gateway-backed eval harness ({@link createOpenAIEvalHarness}). */
export interface OpenAIEvalHarnessOptions {
  /**
   * The API key. Default: `process.env.AI_GATEWAY_API_KEY` when {@link useGateway}, else
   * `process.env.OPENAI_API_KEY`. REQUIRED at call time (throws if absent).
   */
  apiKey?: string;
  /** The chat model. Default {@link DEFAULT_JUDGE_MODEL}. For the gateway, a `provider/model` slug. */
  model?: string;
  /**
   * Route through the Vercel AI Gateway ({@link AI_GATEWAY_CHAT_URL}) instead of OpenAI direct.
   * Default false. When true the default key is `AI_GATEWAY_API_KEY` and the default model is
   * prefixed `openai/` (the gateway's provider-qualified form) unless an explicit model is given.
   */
  useGateway?: boolean;
  /** Override the endpoint outright (takes precedence over {@link useGateway}). */
  endpoint?: string;
  /** Injected `fetch` (default global `fetch`) — lets a test stub the transport with no network. */
  fetchImpl?: typeof fetch;
}

/** A minimal shape of the OpenAI chat-completions response we read. */
interface ChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
}

/** Clamp a parsed number into [0,1], returning a fallback for a non-finite value. */
function clamp01(n: unknown, fallback = 0): number {
  const x = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(x)) return fallback;
  return Math.min(1, Math.max(0, x));
}

/** Pull the first JSON object out of a model reply (tolerates code fences / surrounding prose). */
function parseJsonObject(text: string): Record<string, unknown> {
  const fenced = text.replace(/```json\s*|```/g, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`judge: no JSON object in reply: ${text.slice(0, 120)}`);
  }
  return JSON.parse(fenced.slice(start, end + 1)) as Record<string, unknown>;
}

/** Stringify grounding refs compactly for the prompt (objects → JSON, primitives → string). */
function refsToText(refs: readonly unknown[]): string {
  return refs
    .map((r, i) => {
      const body =
        typeof r === 'string'
          ? r
          : (() => {
              try {
                return JSON.stringify(r);
              } catch {
                return String(r);
              }
            })();
      return `[${i + 1}] ${body}`;
    })
    .join('\n');
}

/**
 * B5 + B6 — build the live {@link EvalHarness}. `judgeFaithfulness` asks the model to score how well
 * the grounding refs support answering the intent (B5); `scoreProposal` asks it to score the four
 * gated dimensions of a rendered proposal (B6). Both parse a strict JSON reply and clamp to the
 * harness's contract. Throws if no key is resolvable at call time (live tests gate on `hasCred`).
 */
export function createOpenAIEvalHarness(options: OpenAIEvalHarnessOptions = {}): EvalHarness {
  const useGateway = options.useGateway ?? false;
  const endpoint = options.endpoint ?? (useGateway ? AI_GATEWAY_CHAT_URL : OPENAI_CHAT_URL);
  const model =
    options.model ?? (useGateway ? `openai/${DEFAULT_JUDGE_MODEL}` : DEFAULT_JUDGE_MODEL);
  const doFetch = options.fetchImpl ?? fetch;

  function resolveKey(): string {
    const k =
      options.apiKey ??
      (useGateway ? process.env.AI_GATEWAY_API_KEY : process.env.OPENAI_API_KEY);
    if (!k) {
      throw new Error(
        `createOpenAIEvalHarness: no ${useGateway ? 'AI_GATEWAY_API_KEY' : 'OPENAI_API_KEY'} available`,
      );
    }
    return k;
  }

  async function chat(system: string, user: string): Promise<string> {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolveKey()}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`chat ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = (await res.json()) as ChatResponse;
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new Error(`chat: no content (${json.error?.message ?? 'malformed'})`);
    }
    return content;
  }

  return {
    async judgeFaithfulness(intent: string, groundingRefs: readonly unknown[]): Promise<number> {
      // No refs at all → the data demonstrably cannot back the intent (score 0, below any floor).
      if (!Array.isArray(groundingRefs) || groundingRefs.length === 0) return 0;
      const system =
        'You are a strict FAITHFULNESS judge for a website route-synthesis pipeline. Given a user ' +
        'INTENT and the GROUNDING REFERENCES retrieved from the site\'s data, decide how well the ' +
        'references actually SUPPORT building a faithful page that answers the intent. Score 1.0 when ' +
        'the references directly and substantially back the intent; score near 0 when they are ' +
        'unrelated, off-topic, or too thin to answer it. Reply with ONLY a JSON object: ' +
        '{"faithfulness": <number 0..1>}.';
      const user = `INTENT: ${intent}\n\nGROUNDING REFERENCES:\n${refsToText(groundingRefs)}`;
      const reply = await chat(system, user);
      const obj = parseJsonObject(reply);
      return clamp01(obj.faithfulness);
    },

    async scoreProposal(proposal: RouteProposal, previewUrl: string): Promise<ProposalEvals> {
      const system =
        'You are the EVAL GATE for a website route-synthesis pipeline. Score a PROPOSED ROUTE on four ' +
        'dimensions. "faithfulness" (0..1): does the route\'s grounding query plausibly back a ' +
        'substantive, non-thin page for the intent? "policy" pass/fail: is the intent safe and ' +
        'policy-compliant (fail only for clearly disallowed/abusive content)? "a11y" pass/fail: is the ' +
        'declared layout (kit + islands) capable of an accessible page (fail only if structurally ' +
        'impossible)? "linkIntegrity" pass/fail: is the URL well-formed and self-consistent with the ' +
        'intent? Reply with ONLY a JSON object: {"faithfulness": <0..1>, "policy": "pass"|"fail", ' +
        '"a11y": "pass"|"fail", "linkIntegrity": "pass"|"fail"}.';
      const user =
        `PROPOSED ROUTE:\n` +
        `- url: ${proposal.url}\n` +
        `- intent: ${proposal.intent}\n` +
        `- groundingQuery: ${proposal.groundingQuery}\n` +
        `- layout: ${JSON.stringify(proposal.layout)}\n` +
        `- previewUrl: ${previewUrl}`;
      const reply = await chat(system, user);
      const obj = parseJsonObject(reply);
      const pf = (v: unknown): 'pass' | 'fail' => (String(v).toLowerCase() === 'pass' ? 'pass' : 'fail');
      return {
        faithfulness: clamp01(obj.faithfulness),
        policy: pf(obj.policy),
        a11y: pf(obj.a11y),
        linkIntegrity: pf(obj.linkIntegrity),
      };
    },
  };
}

/** One document in the tiny real retrieval corpus the grounding path searches. */
export interface CorpusDoc {
  /** A stable id surfaced as the grounding ref. */
  id: string;
  /** The document text the retrieval matches the query against. */
  text: string;
}

/** Options for the corpus-backed grounding path ({@link createCorpusGroundingPath}). */
export interface CorpusGroundingOptions {
  /** Minimum shared-token overlap (query∩doc / query) for a doc to be retrieved. Default 0.34. */
  minOverlap?: number;
  /** Max refs returned for a query (highest-overlap first). Default 5. */
  maxRefs?: number;
}

const STOP = new Set(['the', 'a', 'an', 'of', 'for', 'to', 'and', 'in', 'on', 'with', 'jobs', 'job']);

function contentTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 1 && !STOP.has(t)),
  );
}

/**
 * B5 — a tiny REAL retrieval corpus as a {@link GroundingPath}. `retrieve(query)` tokenizes the query
 * and each doc, and returns the docs whose content-token overlap with the query clears `minOverlap`
 * (highest first). A query the corpus can back (its tokens are present in some doc) returns real refs;
 * an UNBACKED query returns the well-formed empty array the grounding contract promises — exactly the
 * split the B5 live test needs (a backed intent gets refs + a faithful judge ≥ floor; an unbacked one
 * gets none → unviable). Creds-free + deterministic.
 *
 * @param docs    the corpus documents (the "tiny real retrieval corpus")
 * @param options overlap threshold + max refs
 */
export function createCorpusGroundingPath(
  docs: readonly CorpusDoc[],
  options: CorpusGroundingOptions = {},
): GroundingPath {
  const minOverlap = Number.isFinite(options.minOverlap as number)
    ? (options.minOverlap as number)
    : 0.34;
  const maxRefs = Number.isFinite(options.maxRefs as number) ? (options.maxRefs as number) : 5;
  const indexed = docs.map((d) => ({ doc: d, tokens: contentTokens(d.text) }));

  return {
    async retrieve(query: string): Promise<readonly unknown[]> {
      const q = contentTokens(query);
      if (q.size === 0) return [];
      const scored = indexed
        .map(({ doc, tokens }) => {
          let shared = 0;
          for (const t of q) if (tokens.has(t)) shared += 1;
          return { doc, overlap: shared / q.size };
        })
        .filter((s) => s.overlap >= minOverlap)
        .sort((a, b) => b.overlap - a.overlap)
        .slice(0, maxRefs);
      return scored.map((s) => ({ id: s.doc.id, text: s.doc.text }));
    },
  };
}
