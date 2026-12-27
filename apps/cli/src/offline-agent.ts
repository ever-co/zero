/**
 * offline-agent — the creds-free, DETERMINISTIC AgentProvider FLOOR the CLI binds when no real,
 * model-backed AgentProvider is configured/resolved (re-audit gap #1; Principle 8 made demoable
 * CREDS-FREE).
 *
 * WHY: `kernel-bridge.makeContext` used to return `ctx.agent === null` whenever no agent plugin was
 * selected/bound (the common zero-config checkout). That made `base-command.submitIntent` (and every
 * verb that guards on `ctx.agent === null`) HARD-FAIL the ENTIRE teaching family — fact/correct/forget,
 * prefer/always/never/tone, learn, loop, replay, migrate, review, connect — out of the box. The fix is
 * an OFFLINE FLOOR: a real `AgentProvider` (the same `generate`/`stream` contract owned by @ever-zero/core)
 * that synthesizes a deterministic, schema-valid Output WITHOUT any model, network, or credential, so
 * those ~12 verbs work offline end-to-end. A real provider, when one IS configured, replaces it with no
 * change here (additive; the floor is reached ONLY when nothing else resolves).
 *
 * This mirrors the @ever-zero/provider-ai-sdk OFFLINE provider (MaybeOffline/OfflineAgent), but is
 * implemented IN-PACKAGE against @ever-zero/core ONLY — @ever-zero/provider-ai-sdk is not a dependency of
 * ever-zero-cli, so the floor must not import it. The shape it emits is intentionally the SAME minimal
 * `{ type: "Text", props: { text } }` UI-plan node the projection reads (`projection.planToText`),
 * so a teaching intent lowers to its content/instructions/skill Markdown deterministically.
 *
 * DETERMINISM + provenance: the synthesized plan ECHOES the resolved intent text (verbatim) into the
 * plan's `props.text`, Title-cased into the `props.title`, and stamps `meta.offline = true` plus a
 * human-readable `OFFLINE_NOTICE` so a host can clearly label the result "dev/offline, NOT production".
 * Pure + side-effect-free: the same intent yields the same Output (golden-snapshot friendly).
 */

import type { AgentProvider, GenOpts, Prompt, Output, Delta, PlanNode, StandardSchema } from "@ever-zero/core";
import { makeOutput, partial as coreDelta, final as coreFinal } from "@ever-zero/core";

/** The human-readable notice every offline-synthesized Output carries (NOT production). */
export const OFFLINE_NOTICE =
  "Rendered by the ever-zero-cli OFFLINE agent floor — deterministic, schema-valid DEV output. " +
  "No live model was called (no AgentProvider configured). Run `0 add <provider>` to go live. NOT for production.";

/** The provenance `source` tag the floor stamps when the 041 instruction layer was applied (FR-014). */
export const INSTRUCTIONS_PROVENANCE_SOURCE = "ever:instructions-applied";

/**
 * A permissive Standard Schema that accepts any value. The offline floor never needs a real model
 * schema (it synthesizes the plan directly), so it carries a passthrough validator — the projection
 * reads the plan, not the schema. Mirrors the console/review default passthrough.
 */
const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-offline",
    validate: (value: unknown) => ({ value }),
  },
};

/** Cap on the offline heading length so the synthesized title stays a tidy one-liner. */
const OFFLINE_TITLE_MAX = 80;

/**
 * Extract the human-readable intent text from a {@link Prompt}. A teaching verb submits a
 * `StructuredPrompt` whose `intent` is `{ verb, text, destination }` (base-command.submitIntent);
 * the loop/review/replay drivers submit `{ verb, text, route?, action?, goal? }`. We read the
 * conventional text-bearing fields and join them so the synthesized plan reflects the real intent.
 * A bare-string prompt is used verbatim.
 */
export function intentTextOf(p: Prompt): string {
  if (typeof p === "string") return p.trim();
  const intent = (p as { intent?: unknown }).intent;
  if (typeof intent === "string") return intent.trim();
  if (intent !== null && typeof intent === "object") {
    const o = intent as Record<string, unknown>;
    const parts = ["text", "goal", "body", "route", "source", "value"]
      .map((k) => o[k])
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    if (parts.length > 0) return parts.join(" — ");
  }
  return "";
}

/** Title-case + clamp the intent for a readable heading (never empty; falls back to a clear label). */
function titleFromIntent(text: string): string {
  const raw = text.replace(/\s+/g, " ").trim();
  if (raw.length === 0) return "Ever Zero — Offline Preview";
  const clamped = raw.length > OFFLINE_TITLE_MAX ? `${raw.slice(0, OFFLINE_TITLE_MAX - 1).trimEnd()}…` : raw;
  return clamped.replace(/\b([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/**
 * The structural subset of the 041 instruction-layer preamble the CLI floor reads off
 * `GenOpts.providerOptions.instructionPreamble` (the runtime/host threads the full `InstructionPreamble`
 * there). The floor reads only `text` + `contentHash` — it never re-assembles the layer.
 */
export interface InstructionPreambleSlice {
  readonly text: string;
  readonly contentHash: string;
}

/** Read the 041 instruction-layer preamble off the GenOpts passthrough, when present + non-empty. */
function instructionPreambleOf(o?: GenOpts): InstructionPreambleSlice | undefined {
  const raw = (o?.providerOptions as { instructionPreamble?: unknown } | undefined)?.instructionPreamble;
  if (raw === null || typeof raw !== "object") return undefined;
  const pre = raw as { text?: unknown; contentHash?: unknown };
  if (typeof pre.text !== "string" || pre.text.trim().length === 0) return undefined;
  if (typeof pre.contentHash !== "string") return undefined;
  return { text: pre.text, contentHash: pre.contentHash };
}

/**
 * Synthesize the deterministic offline {@link Output} for a prompt: a minimal one-node UI plan whose
 * `props.text` ECHOES the resolved intent verbatim (so the projection lowers it to the intent's own
 * Markdown), with a Title-cased `props.title` and an `offline` provenance marker. Pure: the same
 * prompt always yields the same Output.
 *
 * When the 041 instruction layer was threaded onto the turn (`providerOptions.instructionPreamble`),
 * the synthesized Output ADDITIVELY records `meta.instructions = { contentHash, applied: true }` plus an
 * `instructions-applied` provenance entry — so the CREDS-FREE teaching/dev floor is OBSERVABLE: a host
 * (or `0 why`) can see the served plan carries the committed instruction set's hash (FR-014). ABSENT/
 * empty-text ⇒ nothing is added (the greenfield zero-cost case, FR-010); existing callers are unaffected.
 */
export function synthesizeOfflineOutput(p: Prompt, o?: GenOpts): Output {
  const text = intentTextOf(p);
  const plan: PlanNode = {
    type: "Text",
    // The projection reads `props.text` first (projection.planToText), so echoing the intent text
    // there makes the offline teach project the operator's own words as the durable fact/instruction.
    props: {
      text: text.length > 0 ? text : "Offline preview — no model configured.",
      title: titleFromIntent(text),
    },
  };
  const base = makeOutput({ plan, schema: PASSTHROUGH_SCHEMA });
  const preamble = instructionPreambleOf(o);
  // Stamp the offline marker so an offline-aware host can clearly label the result dev/offline, plus the
  // 041 instruction-layer provenance when applied. The runtime/projection read only `.plan`, so the
  // extra `meta`/`provenance` are inert for every existing consumer (additive).
  return Object.assign(base, {
    meta: {
      offline: true as const,
      notice: OFFLINE_NOTICE,
      ...(preamble ? { instructions: { contentHash: preamble.contentHash, applied: true as const } } : {}),
    },
    ...(preamble
      ? { provenance: [{ source: INSTRUCTIONS_PROVENANCE_SOURCE, ref: preamble.contentHash }] }
      : {}),
  });
}

/**
 * The OFFLINE AgentProvider FLOOR. Satisfies the SAME vendor-free `AgentProvider` contract owned by
 * @ever-zero/core (generate/stream → a structured {@link Output}); it just synthesizes the plan from the
 * prompt instead of calling a model. The CLI binds it as the default-discovered floor so `ctx.agent`
 * is never null when no real provider is configured — the teaching family works CREDS-FREE out of box.
 */
export class OfflineAgent implements AgentProvider {
  async generate(p: Prompt, o?: GenOpts): Promise<Output> {
    return synthesizeOfflineOutput(p, o);
  }

  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    const output = synthesizeOfflineOutput(p, o);
    return {
      // eslint-disable-next-line @typescript-eslint/require-await
      async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
        // Emit one coarse partial (the whole synthesized plan) so a streaming consumer still sees the
        // partial→final shape, then the terminal validated final (AgentProvider stream contract).
        yield coreDelta({ partialPlan: output });
        yield coreFinal(output);
      },
    };
  }
}

/** Construct the creds-free OFFLINE AgentProvider floor (the default-discovered agent). */
export function makeOfflineAgent(): AgentProvider {
  return new OfflineAgent();
}
