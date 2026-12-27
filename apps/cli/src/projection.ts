/**
 * projection — lower a teaching intent's resolved model {@link Output} into the data-repo files it
 * is declared to land in (§38.1 Table 30; FR-010–FR-014). This is the deterministic projection the
 * teaching verbs apply through the GitProvider so an intent becomes a REVIEWABLE DATA DIFF (never a
 * hand-authored component — Principle 1, NFR-002).
 *
 * The MODEL produces a structured {@link Output} (a typed UI plan / IR, never markup); projection
 * reads the plan's text into Markdown / records and routes it to the destination's file(s):
 *
 *   destination       verbs                         file(s)
 *   ───────────────   ───────────────────────────   ────────────────────────────────────────────
 *   content           fact, correct, forget         content/<slug>.md                 (append)
 *   instructions      prefer, always, never, tone   .ever/instructions.md             (append)
 *   content+skills    learn                         content/<slug>.md + .ever/skills/<slug>/SKILL.md
 *   ever+skill        connect                       .ever/connections.md + .ever/skills/<slug>/SKILL.md
 *   loop-goal         goal                          .ever/goal.md                     (append)
 *   none              (read-only verbs)             — nothing —
 *
 * EVERY target is a FACT path (.md / records) — the facts-only commit gate (Principle 1, FR-022)
 * accepts them and would refuse a code path. The projection is pure: given the same Output + intent
 * it produces the same files, so a `0 replay` re-derives the same diff (FR-020).
 */

import type { Output, PlanNode } from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";
import type { TeachingDestination } from "./contracts.js";

/** A single file the projection lands in the data repo. Bytes are UTF-8 Markdown / records. */
export interface ProjectedFile {
  /** Repo-relative POSIX path (e.g. `content/sf-headcount.md`). Always a FACT path. */
  readonly path: string;
  /**
   * The text to write. For an APPEND target the runtime concatenates onto the existing file (a
   * teaching journal grows, it does not clobber); for a SKILL it is the full body.
   */
  readonly text: string;
  /** Append onto the existing file (true) or write the whole file (false). Default: append. */
  readonly append: boolean;
}

/**
 * Extract the human-readable text a plan node carries. The model emits a typed plan (never prose),
 * so we read the conventional text-bearing props (`text`, `content`, `markdown`, `value`, `body`)
 * and recurse into children. This is the projection's read of the Output, NOT a render — it lowers
 * the plan to the Markdown the data repo stores.
 */
export function planToText(plan: PlanNode): string {
  const parts: string[] = [];
  const props = plan.props;
  if (props && typeof props === "object") {
    const p = props as Record<string, unknown>;
    for (const key of ["text", "content", "markdown", "value", "body"] as const) {
      const v = p[key];
      if (typeof v === "string" && v.trim() !== "") parts.push(v);
    }
  } else if (typeof props === "string" && props.trim() !== "") {
    parts.push(props);
  }
  for (const child of plan.children ?? []) {
    const childText = planToText(child);
    if (childText !== "") parts.push(childText);
  }
  return parts.join("\n\n").trim();
}

/** Read the model Output's plan text, falling back to the operator's `intent` if the plan is empty. */
export function outputToText(output: Output, intent: string): string {
  const payload = unwrap(output);
  const text = planToText(payload.plan);
  return text !== "" ? text : intent;
}

/**
 * Slugify an intent for a filename (lowercase, hyphenated, ≤ 48 chars). Mirrors the journal slug so
 * a fact's content file and its journal entry are recognizably paired. Never empty.
 */
export function projectionSlug(intent: string): string {
  return (
    intent
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "entry"
  );
}

/** A Markdown section stamped with the verb + ISO time so an appended file stays human-auditable. */
function section(verb: string, at: string, text: string): string {
  return `## ${verb} — ${at}\n\n${text}\n`;
}

/** A SKILL.md body for `learn` / `connect`: front-matter name + the distilled knowledge. */
function skillBody(name: string, text: string): string {
  return `---\nname: ${name}\n---\n\n${text}\n`;
}

/**
 * Project a resolved teaching {@link Output} to the file(s) its {@link TeachingDestination} declares
 * (§38.1 Table 30). Returns the concrete {@link ProjectedFile}s the GitProvider commits; an empty
 * array for the `none` destination (read-only verbs project nothing).
 *
 * @param destination the verb's declared destination
 * @param verb        the verb name (recorded in the section heading + skill front-matter)
 * @param intent      the operator's exact intent (slug source + content fallback)
 * @param output      the model's resolved structured Output (the projected text source)
 * @param at          an ISO timestamp stamped into the section heading (provenance)
 */
export function projectTeaching(
  destination: TeachingDestination,
  verb: string,
  intent: string,
  output: Output,
  at: string,
): ProjectedFile[] {
  const text = outputToText(output, intent);
  const slug = projectionSlug(intent);

  switch (destination) {
    case "content":
      // fact / correct / forget — a content fact file (append: a topic file accretes facts).
      return [{ path: `content/${slug}.md`, text: section(verb, at, text), append: true }];

    case "instructions":
      // prefer / always / never / tone — the single standing-instructions file (append, ordered).
      return [{ path: `.ever/instructions.md`, text: section(verb, at, text), append: true }];

    case "content+skills":
      // learn — durable content PLUS a reusable skill distilled from the source.
      return [
        { path: `content/${slug}.md`, text: section(verb, at, text), append: true },
        { path: `.ever/skills/${slug}/SKILL.md`, text: skillBody(slug, text), append: false },
      ];

    case "ever+skill":
      // connect — the connection wiring under .ever/ PLUS a skill that uses it.
      return [
        { path: `.ever/connections.md`, text: section(verb, at, text), append: true },
        { path: `.ever/skills/${slug}/SKILL.md`, text: skillBody(slug, text), append: false },
      ];

    case "loop-goal":
      // goal — the loop's standing objective under .ever/ (append: goals accrete in order).
      return [{ path: `.ever/goal.md`, text: section(verb, at, text), append: true }];

    case "none":
    default:
      return [];
  }
}
