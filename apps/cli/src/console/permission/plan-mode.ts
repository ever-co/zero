/**
 * console/permission/plan-mode — `plan` mode is propose-only (T034, FR-015).
 *
 * In `plan` mode the agent produces a `PlanProposal { dataDiff, previewRender:{url}, applied:false }`
 * from a batched, multi-file DATA edit + a single preview render, and APPLIES NOTHING. The preview is
 * opened as a LINK, never an iframe (§9.4, Principle 6) — "review the page, not the patch" (§70.2).
 *
 * RESOLVED: `plan` is a distinct FIFTH PermissionMode (not a transient state over the
 *  four).
 */

import type { AgentProvider } from "@ever-zero/core";
import type { PlanProposal } from "../contracts-v2.js";
import type { RepoEdit, EditTarget } from "../contracts.js";
import { FiveModeGate } from "./modes.js";

export interface PlanInput {
  /** The objective `/plan <objective>` carried, or the free-text prompt that entered plan mode. */
  readonly objective: string;
  /** The batched, multi-file DATA edits the model proposes (never code — Principle 1). */
  readonly edits: ReadonlyArray<RepoEdit>;
  /** The link to the page the proposal WOULD render (a URL, never an iframe). */
  readonly previewUrl: string;
}

/**
 * Build a `PlanProposal` from the model's batched data edits + the preview link. Asserts every edit
 * is not-code before surfacing the proposal (Principle 1), and never applies any of them
 * (`applied: false`). Pure shaper — {@link proposePlan} drives the agent and feeds this.
 */
export function buildPlanProposal(input: PlanInput): PlanProposal {
  const gate = new FiveModeGate();
  for (const edit of input.edits) {
    // A plan still edits DATA only — a code-shaped edit is rejected before it is ever proposed.
    gate.assertNotCode(edit);
  }
  return {
    dataDiff: input.edits,
    previewRender: { url: input.previewUrl },
    applied: false, // INVARIANT: plan mode applies nothing (FR-015).
  };
}

/** What `proposePlan` needs: the objective, the resolved agent, and how to form the preview link. */
export interface ProposePlanDeps {
  readonly objective: string;
  /**
   * The resolved AgentProvider (Principle 8); the console names no model vendor. May be `null` when
   * NO model is provisioned — `proposePlan` then DEGRADES GRACEFULLY to a propose-only proposal with
   * a single objective-scoped DATA edit (it still applies NOTHING, never crashes; creds-free).
   */
  readonly agent: AgentProvider | null;
  /** Form the preview LINK for the proposal (a URL, never an iframe — §9.4). */
  readonly previewUrlFor: (objective: string) => string;
}

/** One batched DATA edit the model proposes in plan mode (the projected, reviewable shape). */
interface ProposedEdit {
  path: string;
  target: EditTarget;
  diff: string;
}

/**
 * Drive the resolved AgentProvider in PLAN mode to PRODUCE the batched, multi-file DATA diff, then
 * shape the propose-only `PlanProposal` (applies NOTHING — "review the page, not the patch", §70.2).
 *
 * Realized: this calls `agent.generate` with the plan intent + a stop budget so the agent runs its
 * bounded loop and emits a structured Output; the Output is projected into a MULTI-FILE batched DATA
 * diff by {@link projectPlanEdits} (a deterministic walk of the plan's section tree → one
 * `content/<slug>.md` edit per titled section, or the adapter's explicit `plan.props.edits` when
 * declared), each asserted not-code by `buildPlanProposal`. The preview is a LINK to the page the
 * proposal WOULD render — never an iframe (§9.4, Principle 6). The agent applies nothing: the console
 * surfaces the proposal. With NO model provisioned it degrades to a single objective-scoped DATA edit
 * (Principle 8; creds-free) — still propose-only, still never code.
 */
export async function proposePlan(deps: ProposePlanDeps): Promise<PlanProposal> {
  // DEGRADE, never crash: with NO model provisioned the agent cannot produce a diff, so plan mode
  // falls back to a single objective-scoped DATA edit (the same shape `projectPlanEdits` degrades to)
  // and still surfaces a propose-only proposal — it applies NOTHING (Principle 8; creds-free).
  const output =
    deps.agent === null
      ? null
      : await deps.agent.generate(
          { intent: { mode: "plan", objective: deps.objective } },
          // Plan mode runs the agent's bounded loop to assemble the batched diff; it never applies it.
          { maxTokens: undefined },
        );
  const edits = projectPlanEdits(output, deps.objective);
  return buildPlanProposal({
    objective: deps.objective,
    edits,
    previewUrl: deps.previewUrlFor(deps.objective),
  });
}

/**
 * Project the agent's structured Output into the batched, MULTI-FILE DATA edits the proposal carries.
 * Three deterministic tiers (no model call — the agent already produced the Output):
 *
 *   1. an explicit `plan.props.edits` set the adapter declared → projected verbatim (highest fidelity);
 *   2. otherwise WALK the plan's section tree (a Page/Section per child / a top-level list of pages) →
 *      ONE reviewable `content/<slug>.md` DATA edit per titled section (the real multi-file projection
 *      a structured plan yields);
 *   3. otherwise degrade to a single objective-scoped content edit so a plan that carries no
 *      projectable section is still reviewable.
 *
 * Every projected path is a `content/…md` DATA file (never code — Principle 1; `buildPlanProposal`
 * re-asserts not-code before surfacing the proposal).
 */
function projectPlanEdits(output: unknown, objective: string): RepoEdit[] {
  // (1) The adapter declared explicit edits — the highest-fidelity projection.
  const declared = readDeclaredEdits(output);
  if (declared.length > 0) {
    return declared.map((e) => ({ path: e.path, target: e.target, diff: e.diff }));
  }

  // (2) The deterministic MULTI-FILE projection: walk the plan's section tree. A structured plan
  // (multiple titled sections / a list of pages) projects to one content file per section.
  const sections = collectSections(output);
  if (sections.length >= 2) {
    return sections.map((s) => sectionToEdit(s));
  }

  // (3) Degrade: one objective-scoped content edit (a plan with no multi-section structure).
  return [
    {
      path: `content/plan-${slug(objective)}.md`,
      target: "content",
      diff: `+ # ${objective}\n+ (proposed by plan mode — review the rendered page, apply nothing)`,
    },
  ];
}

/** One projected section of the plan: its title (the page name) + its body copy (the reviewable diff). */
interface PlanSection {
  title: string;
  body: string[];
}

/**
 * Walk the agent's structured Output plan into the reviewable SECTIONS a multi-file diff projects from.
 * A "section" is a titled node (a Page/Section/Article whose props carry a `title`/`heading`/`name`);
 * its body is the readable text leaves beneath it. Deterministic + read-only over the plan — never a
 * model call. Returns the sections in document order (de-duplicated by title so two sections never
 * collide on one content file).
 */
function collectSections(output: unknown): PlanSection[] {
  const plan = (output as { plan?: unknown } | null)?.plan;
  const sections: PlanSection[] = [];
  const seen = new Set<string>();

  const titleOf = (node: Record<string, unknown>): string | null => {
    const props = node["props"];
    if (props === null || typeof props !== "object") return null;
    for (const key of ["title", "heading", "name", "label"]) {
      const v = (props as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim().length > 0) return v.trim();
    }
    return null;
  };

  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const title = titleOf(obj);
    if (title !== null) {
      const key = slug(title);
      if (!seen.has(key)) {
        seen.add(key);
        sections.push({ title, body: bodyTextOf(obj) });
      }
    }
    walk(obj["children"]);
  };

  walk(plan);
  return sections;
}

/** Collect the readable text leaves beneath a section node (its body copy), excluding its own title. */
function bodyTextOf(node: Record<string, unknown>): string[] {
  const into: string[] = [];
  const visit = (n: unknown): void => {
    if (typeof n === "string") {
      const t = n.trim();
      if (t.length > 0) into.push(t);
      return;
    }
    if (Array.isArray(n)) {
      for (const c of n) visit(c);
      return;
    }
    if (n === null || typeof n !== "object") return;
    const props = (n as Record<string, unknown>)["props"];
    if (props !== null && typeof props === "object") {
      for (const key of ["text", "body", "caption"]) {
        const v = (props as Record<string, unknown>)[key];
        if (typeof v === "string" && v.trim().length > 0) into.push(v.trim());
      }
    }
    visit((n as Record<string, unknown>)["children"]);
  };
  visit(node["children"]);
  return into;
}

/** Project one plan section into a reviewable, never-code `content/<slug>.md` DATA edit. */
function sectionToEdit(section: PlanSection): RepoEdit {
  const lines = [`+ # ${section.title}`, ...section.body.map((b) => `+ ${b}`)];
  return {
    path: `content/${slug(section.title)}.md`,
    target: "content",
    diff: lines.join("\n"),
  };
}

/** Read an explicit `plan.props.edits` array from an Output, if the adapter projected one. */
function readDeclaredEdits(output: unknown): ProposedEdit[] {
  const plan = (output as { plan?: { props?: { edits?: unknown } } } | null)?.plan;
  const edits = plan?.props?.edits;
  if (!Array.isArray(edits)) return [];
  const out: ProposedEdit[] = [];
  for (const e of edits) {
    if (
      e !== null &&
      typeof e === "object" &&
      typeof (e as ProposedEdit).path === "string" &&
      typeof (e as ProposedEdit).diff === "string"
    ) {
      const target = (e as ProposedEdit).target;
      out.push({
        path: (e as ProposedEdit).path,
        target: target === "guidance" || target === "journal" ? target : "content",
        diff: (e as ProposedEdit).diff,
      });
    }
  }
  return out;
}

/** A filesystem-safe slug for the objective (deterministic; no model call). */
function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "untitled";
}
