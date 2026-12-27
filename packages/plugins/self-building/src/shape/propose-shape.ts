/**
 * @ever-zero/plugin-self-building — the continuous loop's SHAPE proposer (§14; FR-012/013).
 *
 * The loop re-reads all data + demand + traffic + evals and may propose improvements across the
 * site's SHAPE — the route set, IA / internal linking, page composition, island choice, and
 * rendering/tiering — each one eval-gated, preview-rendered, versioned, reversible (FR-012). A
 * change to WHAT A PAGE ASSERTS about the data (its claims/content) is NOT a `ShapeChange`: it is a
 * reviewed data diff, never the loop acting alone (FR-013; §52 "shape grows under a gate; truth
 * changes only under review"; Principle 5).
 *
 * This packages a gated proposal into a typed `ShapeChange`, enforces the shape-vs-truth boundary at
 * the type level, and assembles the continuous-loop {@link ShapeProposer} ({@link createShapeProposer}).
 * ALL FOUR dimension proposers are now REALIZED creds-free with deterministic, no-model heuristics:
 *   - `rendering`   — tier assignment / prebake set / cache policy from the traffic rollup (`propose-rendering.ts`);
 *   - `ia-linking`  — internal links between CO-DEMANDED routes from the demand rollup (`propose-ia-linking.ts`);
 *   - `composition` — SECTION REUSE: propagate a kit's common section to the routes missing it (`propose-composition.ts`);
 *   - `island`      — INTERACTIVITY where ENGAGEMENT warrants, from the traffic rollup (`propose-island.ts`).
 * Each is GATED identically (preview + the four evals) and asserts no facts (FR-012/013). The RICHER
 * model-driven backend is now REALIZED behind the SAME interface: an optional {@link ShapeModelBackend}
 * (a deterministic fake creds-free; {@link createOpenAIShapeModelBackend} live) scores each candidate
 * and {@link filterByShapeModel} drops those below the floor BEFORE the (unchanged) gate. The model only
 * NARROWS the deterministic floor's candidate set, so it changes neither the boundary nor the output
 * types — absent a backend, every proposer's behavior is byte-for-byte the creds-free floor.
 */

import type {
  DemandLedger,
  GateResult,
  RouteManifest,
  RouteProposal,
  ShapeChange,
  ShapeDimension,
} from '../contracts.js';
import type { GateDeps } from '../gate/gate.js';
import {
  proposeComposition,
  type CompositionThreshold,
} from './propose-composition.js';
import {
  proposeIaLinking,
  type ProposeIaLinkingOptions,
} from './propose-ia-linking.js';
import {
  proposeIsland,
  type ProposeIslandOptions,
} from './propose-island.js';
import {
  proposeRendering,
  type ProposeRenderingOptions,
} from './propose-rendering.js';
import type { TrafficRollup } from './traffic-rollup.js';

/** The dimensions the loop may grow under a gate (route CREATION is `route-set`, the strictest). */
export const SHAPE_DIMENSIONS: readonly ShapeDimension[] = [
  'route-set',
  'ia-linking',
  'composition',
  'island',
  'rendering',
] as const;

/**
 * Wrap a gated proposal as a `ShapeChange` on a dimension. Every shape change is, by construction,
 * gated + preview-rendered + reversible (it carries its {@link GateResult}). This is the ONLY way to
 * express a loop-driven change — there is deliberately no API here to change a page's asserted facts
 * (that is a reviewed data diff through the console, §39, FR-013).
 */
export function asShapeChange(
  dimension: ShapeDimension,
  proposal: unknown,
  gate: GateResult,
): ShapeChange {
  return { dimension, proposal, gate };
}

/* ---------------------------------------- M1: the gated model-driven shape backend (realized) */

/**
 * A candidate shape change the deterministic floor surfaced, as the {@link ShapeModelBackend} sees it:
 * the dimension, the route being changed, and the {@link RouteProposal}-shaped gate input that carries
 * the PROPOSED layout (so the model can judge the recomposed page). Lightweight + serializable — the
 * model never sees package internals (CON-001).
 */
export interface ShapeCandidate {
  dimension: ShapeDimension;
  /** the route the change applies to. */
  url: string;
  /** the proposal (its `layout` is the PROPOSED shape; its `groundingQuery` is verbatim — no fact). */
  proposal: RouteProposal;
}

/**
 * The MODEL-DRIVEN shape backend (M1, realized): given a candidate the deterministic floor surfaced,
 * return a worthwhileness score in [0,1] (e.g. "is adding this section / link / island actually an
 * improvement, or noise?"). It is a gated SEAM behind the SAME proposer interface: the deterministic
 * floor stays the default; a caller that has a model injects a backend (a deterministic fake in tests;
 * {@link createOpenAIShapeModelBackend} live) and candidates the model scores BELOW the floor are
 * dropped before the (unchanged) eval-gate runs. This package CONSUMES the backend (CON-001); it never
 * vendors a model. The score only ever NARROWS the floor's candidate set — it cannot invent a change,
 * so the shape-vs-truth boundary and the output types are unchanged (FR-012/013).
 */
export interface ShapeModelBackend {
  /** Stable id for provenance. */
  readonly id: string;
  /** Worthwhileness of a candidate shape change in [0,1]. Higher = more worth proposing. */
  score(candidate: ShapeCandidate): Promise<number>;
}

/** The default model-score floor a candidate clears (when a {@link ShapeModelBackend} is injected). */
export const DEFAULT_SHAPE_MODEL_SCORE = 0.5;

/**
 * Apply an optional {@link ShapeModelBackend} as a pre-gate FILTER over the floor's candidates: score
 * each, keep those at/above `minScore`, and order kept candidates by descending model score (ties keep
 * the floor's deterministic order — the sort is stable). With no backend this is the identity (the
 * floor's order is preserved), so every proposer's default behavior is byte-for-byte unchanged. A
 * backend that throws on a candidate fails OPEN for that candidate (keeps it at score 0-or-floor) so a
 * flaky model never silently drops a deterministically-justified change — it can only ADD scrutiny.
 *
 * @param candidates the floor's candidates, each paired with its {@link ShapeCandidate} view for the model
 * @param backend    the optional model backend (undefined ⇒ identity; the creds-free default)
 * @param minScore   the score floor a candidate must clear to survive (default {@link DEFAULT_SHAPE_MODEL_SCORE})
 */
export async function filterByShapeModel<T>(
  candidates: ReadonlyArray<{ candidate: ShapeCandidate; value: T }>,
  backend: ShapeModelBackend | undefined,
  minScore: number = DEFAULT_SHAPE_MODEL_SCORE,
): Promise<T[]> {
  if (!backend) return candidates.map((c) => c.value);
  const floor = Number.isFinite(minScore) ? Math.min(1, Math.max(0, minScore)) : DEFAULT_SHAPE_MODEL_SCORE;
  const scored: Array<{ value: T; score: number; index: number }> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const { candidate, value } = candidates[i]!;
    let score: number;
    try {
      const s = await backend.score(candidate);
      score = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 1; // fail-open on a non-numeric reply
    } catch {
      score = 1; // fail-open: a model error never drops a deterministically-justified candidate.
    }
    if (score >= floor) scored.push({ value, score, index: i });
  }
  // Highest model score first; ties keep the floor's original (deterministic) order via the index.
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((s) => s.value);
}

/**
 * The continuous-loop shape proposer surface. Each method returns dimension-specific proposals the
 * loop will then GATE (preview + evals) before any commit; none asserts facts.
 *
 * ALL FOUR dimensions are REALIZED creds-free ({@link createShapeProposer}) with deterministic,
 * no-model heuristics driven by the demand + traffic rollups and the existing IA:
 *   - `rendering`   from the traffic rollup (tier/prebake/cache; `propose-rendering.ts`);
 *   - `ia-linking`  from the demand rollup (links between co-demanded routes; `propose-ia-linking.ts`);
 *   - `composition` from the manifest (section reuse across a kit; `propose-composition.ts`);
 *   - `island`      from the traffic rollup (interactivity where engagement warrants; `propose-island.ts`).
 *
 * M1 (realized): the RICHER model/analysis backend is now wired behind these same methods via the
 *   optional {@link ShapeModelBackend} on {@link ShapeProposerInputs.model} — a model judges each
 *   deterministically-surfaced candidate (a SEMANTIC link judgement for `ia-linking`; §9.2 kit/island
 *   worth for `composition`/`island`) and {@link filterByShapeModel} drops the below-floor ones before
 *   the unchanged gate. Each still returns the same typed proposal and is gated identically — the
 *   boundary does not change, and with no backend the deterministic floor is unchanged.
 */
export interface ShapeProposer {
  /** Re-derive the internal-link graph as a semantic IA (not a frozen folder tree) (§14, FR-012). */
  proposeIaLinking(): Promise<ShapeChange[]>;
  /** Re-order / re-select the sections a page carries (composition) (§14, FR-012). */
  proposeComposition(): Promise<ShapeChange[]>;
  /** Island/component selection & promotion (§9.2) (§14, FR-012). */
  proposeIsland(): Promise<ShapeChange[]>;
  /** Tier assignment / prebake set / cache policy from the traffic rollup (§14, FR-012). */
  proposeRendering(): Promise<ShapeChange[]>;
}

/** The inputs the continuous-loop {@link ShapeProposer} reads each turn (rollups + manifest + gate). */
export interface ShapeProposerInputs {
  /** the per-route traffic rollup (resolved-hit supply side, §8.1) — drives `rendering` + `island`. */
  traffic: TrafficRollup;
  /** the current committed route manifest (only ACTIVE routes are eligible). */
  manifest: RouteManifest;
  /** the gate seams (preview + evals + resolved config) every proposal is gated through. */
  gate: GateDeps;
  /**
   * the demand rollup (the `.ever/demand/` ledger) — drives `ia-linking` (co-demand). OPTIONAL: an
   * absent/empty ledger simply yields no co-demand links (a well-formed no-op), so a caller that has
   * only traffic (not demand) still drives the other three dimensions.
   */
  ledger?: DemandLedger;
  /** rendering tier floors (default prebake 100 / cache 20). */
  rendering?: ProposeRenderingOptions;
  /** ia-linking co-demand floors (default similarity 0.3 / demand 1). */
  iaLinking?: ProposeIaLinkingOptions;
  /** composition section-reuse floors (default reuse ratio 0.5 / min kit routes 2). */
  composition?: { threshold?: CompositionThreshold };
  /** island interactivity floor + interactive-island vocabulary (default engagement 25). */
  island?: ProposeIslandOptions;
  /**
   * The optional MODEL-DRIVEN backend (M1, realized): when supplied, every dimension's deterministic
   * candidates are additionally scored by the model and those below {@link ShapeProposerInputs.minModelScore}
   * are dropped before the (unchanged) eval-gate. Absent ⇒ the deterministic floors run alone (the
   * creds-free default). Drives `ia-linking` / `composition` / `island` (the §14 shape dimensions whose
   * richer backend was the TODO(M1) seam); `rendering` stays a pure traffic-threshold dimension.
   */
  model?: ShapeModelBackend;
  /** the model-score floor a candidate must clear when {@link ShapeProposerInputs.model} is set (default 0.5). */
  minModelScore?: number;
}

/**
 * Build the continuous-loop {@link ShapeProposer} over a turn's inputs. ALL FOUR methods are REAL and
 * creds-free, each a deterministic, no-model heuristic gated identically (preview + evals):
 *   - `proposeRendering`  folds the traffic rollup into gated tier/prebake/cache moves ({@link proposeRendering});
 *   - `proposeIaLinking`  links CO-DEMANDED routes from the demand rollup ({@link proposeIaLinking});
 *   - `proposeComposition` propagates a kit's common SECTION to the routes missing it ({@link proposeComposition});
 *   - `proposeIsland`     promotes INTERACTIVITY where ENGAGEMENT warrants, from the traffic rollup ({@link proposeIsland}).
 *
 * Each returns a well-formed proposal set (empty when nothing clears its floor — a safe no-op turn),
 * never a throw or a stub page, so the proposer is safe to drive in the loop every turn. The richer
 * model-driven backend is wired behind these same methods via {@link ShapeProposerInputs.model} (M1,
 * realized) — supply one to add a model judgement over the deterministic candidates; omit it for the
 * creds-free floor.
 *
 * @param inputs the traffic + demand rollups + current manifest + gate seams (+ optional per-dimension floors + model)
 */
export function createShapeProposer(inputs: ShapeProposerInputs): ShapeProposer {
  // An absent demand ledger is a well-formed empty rollup — co-demand simply finds no links.
  const ledger: DemandLedger = inputs.ledger ?? { version: '0', entries: [] };
  // M1 (realized): the optional model backend (+ floor) threads into the three §14 dimensions whose
  // richer backend was the TODO(M1) seam. Absent ⇒ the deterministic floors run alone (creds-free).
  const modelOpts: { model?: ShapeModelBackend; minModelScore?: number } = {
    ...(inputs.model ? { model: inputs.model } : {}),
    ...(inputs.minModelScore !== undefined ? { minModelScore: inputs.minModelScore } : {}),
  };
  const withModel = <O extends object>(opts: O | undefined): O =>
    ({ ...(opts ?? ({} as O)), ...modelOpts }) as O;
  return {
    // REALIZED: internal links between CO-DEMANDED routes from the demand rollup (+ optional model).
    async proposeIaLinking() {
      return proposeIaLinking(ledger, inputs.manifest, inputs.gate, withModel(inputs.iaLinking));
    },
    // REALIZED: SECTION REUSE — propagate a kit's common section to the routes missing it (+ model).
    async proposeComposition() {
      return proposeComposition(inputs.manifest, inputs.gate, withModel(inputs.composition));
    },
    // REALIZED: INTERACTIVITY where ENGAGEMENT warrants, from the traffic rollup (+ optional model).
    async proposeIsland() {
      return proposeIsland(inputs.traffic, inputs.manifest, inputs.gate, withModel(inputs.island));
    },
    // REALIZED creds-free: tier assignment / prebake set / cache policy from the traffic rollup.
    async proposeRendering() {
      return proposeRendering(inputs.traffic, inputs.manifest, inputs.gate, inputs.rendering);
    },
  };
}

/* ---------------------------------------- the live OpenAI-backed shape model backend (realized) */

/** The OpenAI chat endpoint the live shape backend POSTs to (over `fetch`, no SDK — CON-001). */
export const SHAPE_OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
/** A small, cheap chat model that returns JSON reliably (shared default with the other live seams). */
export const DEFAULT_SHAPE_MODEL = 'gpt-4o-mini';

/** Options for the OpenAI-backed shape model backend ({@link createOpenAIShapeModelBackend}). */
export interface OpenAIShapeModelOptions {
  /** The API key. Default `process.env.OPENAI_API_KEY`. REQUIRED at call time (throws if absent). */
  apiKey?: string;
  /** The chat model. Default {@link DEFAULT_SHAPE_MODEL}. */
  model?: string;
  /** The endpoint. Default {@link SHAPE_OPENAI_CHAT_URL}. */
  endpoint?: string;
  /** Injected `fetch` (default global `fetch`) — lets a test stub the transport with no network. */
  fetchImpl?: typeof fetch;
}

/**
 * Build a REAL {@link ShapeModelBackend} backed by an OpenAI chat model over `fetch` (no SDK — CON-001).
 * Given a candidate shape change (dimension + route + proposed layout), it asks the model to rate — in
 * [0,1] — whether the change is a genuine improvement worth proposing (vs. noise). The deterministic
 * floors stay the default; this is the gated, opt-in model backend the §14 proposers consult behind the
 * SAME interface. A malformed reply degrades to 1.0 (fail-open via {@link filterByShapeModel}, so the
 * model can only ADD scrutiny, never silently drop a deterministically-justified change). Throws only if
 * no key is resolvable at call time (the live test gates on `hasCred`).
 */
export function createOpenAIShapeModelBackend(
  options: OpenAIShapeModelOptions = {},
): ShapeModelBackend {
  const model = options.model ?? DEFAULT_SHAPE_MODEL;
  const endpoint = options.endpoint ?? SHAPE_OPENAI_CHAT_URL;
  const doFetch = options.fetchImpl ?? fetch;

  function resolveKey(): string {
    const k = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!k) throw new Error('createOpenAIShapeModelBackend: no OPENAI_API_KEY available');
    return k;
  }

  return {
    id: `openai-shape:${model}`,
    async score(candidate: ShapeCandidate): Promise<number> {
      const system =
        'You rate proposed website SHAPE changes for a route-synthesis loop. A shape change is one of: ' +
        'ia-linking (an internal link between two existing pages), composition (adding a reused section ' +
        'to a page), or island (promoting an interactive widget onto a busy page). Rate how worthwhile ' +
        'the proposed change is as an improvement (NOT whether it is safe — a separate gate does that). ' +
        'Reply with ONLY a JSON object: {"score": <number 0..1>} where 1 = clearly worthwhile, 0 = noise.';
      const user =
        `DIMENSION: ${candidate.dimension}\n` +
        `ROUTE: ${candidate.url}\n` +
        `INTENT: ${candidate.proposal.intent}\n` +
        `PROPOSED LAYOUT: ${JSON.stringify(candidate.proposal.layout)}`;
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resolveKey()}` },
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
        throw new Error(`shape model backend ${res.status}: ${text.slice(0, 200)}`);
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = json.choices?.[0]?.message?.content;
      if (typeof content !== 'string') return 1; // fail-open (filter treats non-numeric as keep).
      const fenced = content.replace(/```json\s*|```/g, '');
      const start = fenced.indexOf('{');
      const end = fenced.lastIndexOf('}');
      if (start === -1 || end === -1 || end < start) return 1;
      const obj = JSON.parse(fenced.slice(start, end + 1)) as Record<string, unknown>;
      const raw = typeof obj.score === 'number' ? obj.score : Number(obj.score);
      return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
    },
  };
}
