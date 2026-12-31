/**
 * console/output-projection — project a streamed `Delta` / final `Output` into the human-readable
 * console text the transcript shows (§39, FR-002/-003).
 *
 * The agent streams the structured `Output` (a typed UI-plan / IR node tree), NOT prose — the loop
 * MUST NOT present the raw opaque patch as "agent text" (it would surface JSON like `{"step":1}` or a
 * half-arrived plan blob). This projector walks the plan and lifts its human-readable leaves
 * (text / title / label / heading / body) into a console line, and renders the adapter's tool-call /
 * tool-result loop events as concise `→ tool(args)` / `← tool: result` lines. Deterministic, no model.
 *
 * The adapter's vendor-free partial patches are `{ partialPlan }` (a half-arrived plan snapshot),
 * `{ toolCall: { tool, args } }`, and `{ toolResult: { tool, result } }` (see provider-ai-sdk
 * `stream.ts` `chunkToDelta`); the in-test fake emits arbitrary `{ step }` patches. This reads them
 * STRUCTURALLY (never imports the adapter) so any AgentProvider's stream projects to readable text.
 */

import type { Delta, Output } from "@ever-zero/core";
import { isFinal, isPartial } from "@ever-zero/core";

/** The human-readable keys a plan node carries its display text under (most → least specific). */
const TEXT_KEYS = ["text", "title", "heading", "label", "body", "caption", "alt", "value"] as const;

/**
 * Collect the human-readable text leaves from an arbitrary plan node tree, in document order, without
 * duplicating the same string twice in a row (a Page whose title == its first Text child reads once).
 * Reads structurally: a node is `{ type, props, children? }`, but we tolerate any nested object/array.
 */
export function collectPlanText(node: unknown, into: string[] = []): string[] {
  visit(node, into);
  return into;
}

function pushUnique(into: string[], text: string): void {
  const trimmed = text.trim();
  if (trimmed.length === 0) return;
  if (into[into.length - 1] === trimmed) return; // collapse an adjacent duplicate (title == first text).
  into.push(trimmed);
}

function visit(node: unknown, into: string[]): void {
  if (typeof node === "string") {
    pushUnique(into, node);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) visit(child, into);
    return;
  }
  if (node === null || typeof node !== "object") return;

  const obj = node as Record<string, unknown>;
  const props = obj["props"];
  // Lift the display text from a node's props in priority order (the kit's reviewable copy).
  if (props !== null && typeof props === "object") {
    for (const key of TEXT_KEYS) {
      const v = (props as Record<string, unknown>)[key];
      if (typeof v === "string") pushUnique(into, v);
    }
  }
  // Recurse into children (the IR subtree); other props are structural, not display copy.
  const children = obj["children"];
  if (children !== undefined) visit(children, into);
}

/** Read the `plan` off an {@link Output} (the branded payload is structurally `{ plan, schema }`). */
function planOf(output: Output): unknown {
  return (output as unknown as { plan?: unknown }).plan;
}

/** Project a FINAL Output into the console text the transcript shows (its plan's readable leaves). */
export function projectOutputText(output: Output): string {
  const texts = collectPlanText(planOf(output));
  return texts.join("\n");
}

/**
 * Project ONE partial `Delta`'s opaque patch into a console line fragment. The adapter's vendor-free
 * partials are read structurally:
 *   - `{ partialPlan }`  → the half-arrived plan's readable leaves (so streamed copy shows as it lands);
 *   - `{ toolCall }`     → a `→ tool(args)` line (the bounded loop calling a gated tool);
 *   - `{ toolResult }`   → a `← tool: result` line (the tool's result feeding back).
 * A patch in none of these shapes contributes NOTHING (we never dump raw JSON as "agent text") — the
 * meaningful text arrives on the terminal `final`. Returns "" when the delta carries no readable text.
 */
export function projectPartialText(patch: unknown): string {
  if (patch === null || typeof patch !== "object") return "";
  const p = patch as Record<string, unknown>;

  if ("partialPlan" in p) {
    // Providers send either the node itself or an Output containing it. In the
    // latter case only the plan carries copy. Ignore the schema and metadata.
    const snapshot = p["partialPlan"];
    if (snapshot !== null && typeof snapshot === "object" && "plan" in snapshot && !("type" in snapshot)) {
      const { plan } = snapshot;
      if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return "";
      return collectPlanText(plan).join("\n");
    }
    return collectPlanText(snapshot).join("\n");
  }
  if ("toolCall" in p && p["toolCall"] !== null && typeof p["toolCall"] === "object") {
    const call = p["toolCall"] as { tool?: unknown; args?: unknown };
    const tool = typeof call.tool === "string" ? call.tool : "tool";
    return `→ ${tool}(${summarizeArgs(call.args)})`;
  }
  if ("toolResult" in p && p["toolResult"] !== null && typeof p["toolResult"] === "object") {
    const res = p["toolResult"] as { tool?: unknown; result?: unknown };
    const tool = typeof res.tool === "string" ? res.tool : "tool";
    return `← ${tool}: ${summarizeArgs(res.result)}`;
  }
  return ""; // an opaque/unknown patch is not surfaced as prose (the `final` carries the real text).
}

/** Compactly summarize tool args/result for a one-line console fragment (never a giant JSON blob). */
function summarizeArgs(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.length > 80 ? value.slice(0, 77) + "…" : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    const json = JSON.stringify(value);
    return json.length > 80 ? json.slice(0, 77) + "…" : json;
  } catch {
    return "";
  }
}

/**
 * Project a `Delta` (partial OR final) into the console text fragment it contributes. A `final`
 * projects its complete Output's readable leaves; a `partial` projects its patch (see
 * {@link projectPartialText}). This is the real Output→text projector the turn loop assembles from.
 */
export function deltaToText(delta: Delta): string {
  if (isFinal(delta)) return projectOutputText(delta.output);
  if (isPartial(delta)) return projectPartialText(delta.patch);
  return "";
}

// ---------------------------------------------------------------------------
// Usage projection — the REAL token count the footer reflects (NFR-007).
// ---------------------------------------------------------------------------

/**
 * The token/cost usage a turn surfaces to the footer. All fields OPTIONAL: the console reports
 * `totalTokens` when the adapter reports it, falling back to a real estimate over the projected text
 * when it does not — never a raw char-count of opaque JSON (the prior lie).
 */
export interface TurnUsage {
  /** The adapter's REAL total tokens for the turn (provider-ai-sdk `usage.totalTokens`), when reported. */
  totalTokens?: number;
  /** Per-turn cost in USD (the gateway's reported cost), when reported. */
  costUsd?: number;
}

/**
 * Read the adapter's REAL usage off a final {@link Output}, when the AgentProvider attaches it. The
 * provider-ai-sdk adapter computes `usage.totalTokens`/`usage.costUsd` per turn (agent.ts `#finish`);
 * when it surfaces them on the Output (e.g. under `usage`/`meta.usage`), the console reflects the REAL
 * count. Read structurally (no adapter import) and defensively (any shape that is not a finite number
 * is ignored) so a provider that does not report usage simply yields `undefined`.
 */
export function readUsageFromOutput(output: Output): TurnUsage | undefined {
  const root = output as unknown as Record<string, unknown>;
  const candidates: unknown[] = [
    root["usage"],
    (root["meta"] as Record<string, unknown> | undefined)?.["usage"],
  ];
  for (const c of candidates) {
    if (c === null || typeof c !== "object") continue;
    const u = c as Record<string, unknown>;
    const total = u["totalTokens"];
    const cost = u["costUsd"] ?? u["cost"];
    const usage: TurnUsage = {};
    if (typeof total === "number" && Number.isFinite(total)) usage.totalTokens = total;
    if (typeof cost === "number" && Number.isFinite(cost)) usage.costUsd = cost;
    if (usage.totalTokens !== undefined || usage.costUsd !== undefined) return usage;
  }
  return undefined;
}

/**
 * A deterministic token estimate over the projected turn text, used ONLY when the adapter reports no
 * usage (the creds-free offline provider does not surface a token count). This is a real
 * whitespace+punctuation token estimate (NOT a raw character count) so the footer's running total is
 * a meaningful approximation rather than the prior char-count lie. ~1 token per word/symbol.
 */
export function estimateTokens(text: string): number {
  const matches = text.match(/[A-Za-z0-9]+|[^\sA-Za-z0-9]/g);
  return matches ? matches.length : 0;
}
