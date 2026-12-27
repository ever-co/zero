/**
 * review-driver — RUN the self-improvement Reviewer over the repo's LOCAL signals (FR-022; §38.2,
 * §44; improvement-loop.contract.ts `ReviewCommand`/`Reviewer`). Creds-free: the observe pass reads
 * the signals already in the repo; the propose pass asks the resolved OFFLINE `AgentProvider` for the
 * improvement rationale (Principle 8).
 *
 * `0 review` previously returned `proposals: []` (the body was deferred to M2). This module now runs
 * the observe → propose review over local `.ever` signals and emits delivery-only proposals:
 *
 *   OBSERVE (no model): read the LOCAL loop signals — the traffic rollup under `.ever/traffic/`, the
 *     eval scores under `.ever/evals/`, and the generation traces under `.ever/traces/` — exactly the
 *     read-only Observer inputs the contract names (FR-014). Missing signal dirs are a vacuous read.
 *   PROPOSE (offline model): for each observed signal that warrants action (a hot route with a low
 *     eval, a high-error route) emit ONE delivery-only {@link ImprovementProposal}. The OFFLINE
 *     provider supplies the rationale note; the write-set is restricted to {@link DeliveryWriteTarget}
 *     BY CONSTRUCTION (a content-touching write is impossible here) — the loop proposes, never pushes
 *     (FR-016, FR-022).
 *
 * The proposals are REVIEWABLE candidates (a PR ref + an eval justification), NEVER a production
 * mutation: this module writes NOTHING to the repo (the delivery PR is the operator's to land).
 *
 * CANONICAL DRIVE (013 M2): the proposal DERIVATION — which hot routes warrant which delivery action
 * onto which write-target, and the write-set GUARD that rejects a content-touching diff PRE-PR — is
 * the runtime's {@link DeliveryReviewer} (`@ever-zero/runtime` improve/loop), the single canonical impl the
 * spec names. This driver is now a THIN ADAPTER over it: it delegates observe+propose to the runtime
 * drive (`runImproveReview`), wrapping the resolved `AgentProvider` as the runtime's {@link
 * RationaleSource} seam so the model leg still supplies the rationale prose (Principle 8), then lowers
 * the runtime's delivery-only proposals into this module's shipped CLI shape AND surfaces the raw
 * runtime {@link ReviewResult} (incl. the pre-PR rejections) under `delivery`. The CLI command surface
 * + the offline floor are unchanged; the loop now drives the REAL runtime pipeline (research G2).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { AgentProvider, Output, StandardSchema } from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";
import {
  DeliveryReviewer,
  type RationaleSource,
  type ReviewResult as RuntimeReviewResult,
  type ImprovementProposal as RuntimeProposal,
  type LoopSignals as RuntimeLoopSignals,
} from "@ever-zero/runtime";

/** The permissive kit Output schema threaded to the provider so the offline path converges (§75.3). */
const REVIEW_OUTPUT_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-review",
    validate: (value: unknown) => ({ value }),
  },
};

/** The ONLY paths a review proposal may write (D10, §52) — content folders are read-only to it. */
export type DeliveryWriteTarget =
  | ".ever/instructions.md"
  | ".ever/kit/"
  | ".ever/state.json"
  | "ever.yml#cache"
  | "ever.yml#models"
  | "ever.yml#improve";

/** A cheaper/faster OR safer action — never "what the site says" (FR-018, §52). */
export type ImprovementAction = "promote" | "distill" | "block" | "flag";

/** One delivery-only improvement proposal (improvement-loop.contract.ts `ImprovementProposal`). */
export interface ImprovementProposal {
  /** "Propose, never push": the only output is a PR against the data repo (FR-016). */
  readonly prRef: string;
  readonly action: ImprovementAction;
  /** the route the signal that prompted this proposal came from (provenance). */
  readonly route: string;
  /** MUST be ⊆ DeliveryWriteTarget; a content-touching write is rejected pre-PR (FR-017, D10). */
  readonly writes: readonly DeliveryWriteTarget[];
  /** a human-readable summary of the proposed delivery change (lowered from the model Output). */
  readonly summary: string;
  /** the eval justification recorded with the proposal (FR-024). */
  readonly justification: { readonly before: number; readonly after: number; readonly note: string };
  readonly status: "proposed";
}

/** The read-only loop signals observed from the repo (improvement-loop.contract.ts `LoopSignals`). */
export interface LoopSignals {
  readonly traffic: ReadonlyArray<{ route: string; share: number }>;
  readonly evals: ReadonlyArray<{ route: string; score: number }>;
  readonly traces: ReadonlyArray<{ route: string; errors?: number; tier?: number }>;
}

/** The result of a review pass. */
export interface ReviewRun {
  /** the signals the review observed (read-only). */
  readonly signals: LoopSignals;
  /** the REAL delivery-only proposals the review produced (never auto-pushed). */
  readonly proposals: readonly ImprovementProposal[];
  /** INVARIANT: the review writes NOTHING — it proposes, never pushes. */
  readonly mutated: false;
  /**
   * The CANONICAL runtime drive result this adapter delegated to (`@ever-zero/runtime` `runImproveReview`):
   * the delivery-only proposals in the runtime's own shape PLUS the pre-PR rejections its write-set
   * guard produced (so a content-touching diff is observably refused, never silent — FR-017). The
   * shipped CLI `proposals`/`signals` above are LOWERED from this; `delivery` exposes the raw drive.
   */
  readonly delivery: RuntimeReviewResult;
}

/** The eval bar below which a hot route warrants a `distill`/`promote` proposal. */
export const DEFAULT_FAITHFULNESS_FLOOR = 0.8;
/** The traffic share above which a route counts as "hot" (worth a review proposal). */
export const DEFAULT_HOT_SHARE = 0.05;

/** Read a JSON file under the repo, or null if absent / unparseable (read-only signal read). */
async function readJson<T>(abs: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(abs, "utf8")) as T;
  } catch {
    return null;
  }
}

/** List the JSON signal files under a `.ever/<dir>/` signal root (deterministic order). */
async function listSignalFiles(cwd: string, dir: string): Promise<string[]> {
  const root = path.join(cwd, ".ever", dir);
  try {
    return (await fs.readdir(root))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => path.join(root, f));
  } catch {
    return [];
  }
}

/**
 * OBSERVE the LOCAL loop signals from the repo (read-only, FR-014): the traffic rollup
 * (`.ever/traffic/*.json` → `{ routes: [{ route, share }] }`), the eval scores
 * (`.ever/evals/*.json` → `{ route, score }` or `{ scores: [...] }`), and the traces
 * (`.ever/traces/*.json` → `{ route, errors, tier }`). Missing dirs yield empty arrays.
 */
export async function observeSignals(cwd: string): Promise<LoopSignals> {
  const traffic: Array<{ route: string; share: number }> = [];
  const evals: Array<{ route: string; score: number }> = [];
  const traces: Array<{ route: string; errors?: number; tier?: number }> = [];

  for (const file of await listSignalFiles(cwd, "traffic")) {
    const doc = await readJson<{ routes?: Array<{ route: string; share?: number }> }>(file);
    for (const r of doc?.routes ?? []) {
      if (typeof r.route === "string") traffic.push({ route: r.route, share: Number(r.share ?? 0) });
    }
  }
  for (const file of await listSignalFiles(cwd, "evals")) {
    const doc = await readJson<unknown>(file);
    const rows = Array.isArray((doc as { scores?: unknown })?.scores)
      ? (doc as { scores: Array<{ route?: string; score?: number }> }).scores
      : Array.isArray(doc)
        ? (doc as Array<{ route?: string; score?: number }>)
        : doc !== null && typeof doc === "object"
          ? [doc as { route?: string; score?: number }]
          : [];
    for (const row of rows) {
      if (typeof row.route === "string" && typeof row.score === "number") {
        evals.push({ route: row.route, score: row.score });
      }
    }
  }
  for (const file of await listSignalFiles(cwd, "traces")) {
    const doc = await readJson<{ route?: string; errors?: number; tier?: number }>(file);
    if (doc && typeof doc.route === "string") {
      traces.push({
        route: doc.route,
        ...(typeof doc.errors === "number" ? { errors: doc.errors } : {}),
        ...(typeof doc.tier === "number" ? { tier: doc.tier } : {}),
      });
    }
  }

  return { traffic, evals, traces };
}

/** Collect the readable text from a model Output's plan (the proposal rationale note). */
function planText(output: Output): string {
  try {
    const payload = unwrap(output);
    const parts: string[] = [];
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      const props = (node as { props?: unknown }).props;
      if (props && typeof props === "object") {
        for (const key of ["text", "content", "markdown", "value", "body", "title"]) {
          const v = (props as Record<string, unknown>)[key];
          if (typeof v === "string" && v.trim() !== "") parts.push(v);
        }
      }
      for (const child of (node as { children?: unknown[] }).children ?? []) walk(child);
    };
    walk((payload as { plan?: unknown }).plan);
    return parts.join(" ").trim();
  } catch {
    return "";
  }
}

/**
 * Lift the CLI's observed {@link LoopSignals} into the runtime drive's {@link RuntimeLoopSignals}
 * shape (`@ever-zero/runtime` improve/loop). The traffic share carries over directly; each eval is keyed by
 * a `"<route> …"` scenario string so the runtime reviewer's `routeOf` maps it back to the route; each
 * trace's `errors`/`tier` ride a minimal generation-trace ref whose `resolvedIntent` is the route.
 * This is the bridge that lets the runtime {@link DeliveryReviewer} (the canonical proposal engine)
 * reason over exactly the signals the CLI already reads from `.ever/` (no second on-disk read).
 */
function toRuntimeSignals(signals: LoopSignals): RuntimeLoopSignals {
  return {
    traffic: { path: ".ever/traffic/", routes: signals.traffic.map((t) => ({ route: t.route, share: t.share })) },
    evals: {
      path: ".ever/evals/",
      scores: signals.evals.map((e) => ({ scenario: `${e.route} (observed)`, score: e.score })),
    },
    traces: signals.traces.map((t) => ({
      resolvedIntent: t.route,
      groundingSnapshot: "",
      dataVersion: "",
      modelVersion: "",
      kitVersion: "",
      seed: 0,
      tier: ((t.tier ?? 0) as 0 | 1 | 2 | 3),
      cache: "miss" as const,
      ...(typeof t.errors === "number" ? { errors: t.errors } : {}),
    })),
  };
}

/**
 * Wrap the resolved `AgentProvider` as the runtime reviewer's {@link RationaleSource} seam: for each
 * proposal the runtime emits, ONE generate() runs through the provider (the OFFLINE floor when
 * creds-free, Principle 8) and its lowered plan text becomes the rationale NOTE. This keeps the model
 * leg in the loop — exactly the seam a live AI-Gateway provider implements — WITHOUT the driver
 * re-deriving the proposal set (which the canonical runtime reviewer owns). It never influences the
 * write-set (delivery-not-truth holds); only the prose.
 */
function agentRationale(agent: AgentProvider): RationaleSource {
  return {
    async rationale({ route, action, before, errors }) {
      const out: Output = await agent.generate(
        {
          intent: {
            verb: "review-propose",
            text: `Propose a ${action} delivery change for ${route} (eval ${before}, errors ${errors}). Cheaper/faster/safer only — never change what the site says.`,
            route,
            action,
          },
        },
        { providerOptions: { outputSchema: REVIEW_OUTPUT_SCHEMA } },
      );
      return planText(out) || `${action} ${route}: a delivery-only change (eval ${before}).`;
    },
  };
}

/**
 * RUN the Reviewer over the LOCAL signals → REAL delivery-only proposals, delegating the canonical
 * proposal derivation + the write-set GUARD to the runtime {@link DeliveryReviewer} (`@ever-zero/runtime`
 * improve/loop — the single impl the spec names, research G2). For each HOT route (traffic share ≥
 * {@link DEFAULT_HOT_SHARE}) the runtime reviewer derives a delivery action + write-set (⊆ {@link
 * DeliveryWriteTarget}, content read-only — FR-017) and the wrapped provider supplies the rationale.
 * This driver is a THIN ADAPTER: it observes the CLI signals, runs the runtime drive, then LOWERS the
 * runtime proposals into this module's shipped CLI shape and surfaces the raw runtime result (incl.
 * the pre-PR rejections) under {@link ReviewRun.delivery}. The proposals are reviewable PRs, NEVER
 * pushed (FR-016, FR-022).
 *
 * When there is NO signal yet (a fresh repo), the review observes nothing and proposes nothing — a
 * clean, honest empty pass (not a fabricated proposal).
 */
export async function driveReview(cwd: string, agent: AgentProvider): Promise<ReviewRun> {
  const signals = await observeSignals(cwd);

  // DELEGATE to the canonical runtime reviewer over the observed signals (the provider supplies the
  // rationale prose behind the runtime's RationaleSource seam). `reviewDetailed` also returns the
  // pre-PR rejections its write-set guard produced (so a content-touching diff is observably refused).
  const reviewer = new DeliveryReviewer({ rationale: agentRationale(agent), hotShare: DEFAULT_HOT_SHARE });
  const delivery = await reviewer.reviewDetailed(toRuntimeSignals(signals));

  // LOWER each canonical runtime proposal into this module's shipped CLI proposal shape (the existing
  // `0 review` command surface + tests). The action/route/write-set/prRef come straight from the
  // runtime proposal; the numeric before/after are the floors of its EvalScore justification.
  const proposals: ImprovementProposal[] = delivery.proposals.map((p) => lowerRuntimeProposal(p));

  return { signals, proposals, mutated: false, delivery };
}

/** The smallest score in a runtime EvalScore set (1 when empty — the CLI numeric justification floor). */
function minScore(scores: ReadonlyArray<{ score: number }>): number {
  if (scores.length === 0) return 1;
  return scores.reduce((m, s) => Math.min(m, s.score), Number.POSITIVE_INFINITY);
}

/** Lower one canonical runtime {@link RuntimeProposal} into the shipped CLI {@link ImprovementProposal}. */
function lowerRuntimeProposal(p: RuntimeProposal): ImprovementProposal {
  const note = p.justification.note;
  return {
    prRef: p.prRef,
    action: p.action,
    route: p.route,
    writes: p.writes as readonly DeliveryWriteTarget[],
    summary: note.slice(0, 200),
    justification: {
      before: minScore(p.justification.before),
      after: minScore(p.justification.after),
      note: note.slice(0, 200),
    },
    status: "proposed",
  };
}
