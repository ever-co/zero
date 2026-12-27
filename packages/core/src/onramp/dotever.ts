/**
 * @ever-zero/core · onramp/dotever.ts — the PURE `.ever/` skeleton planner (FR-019; §13.1, Figure 6).
 *
 * `.ever/` is the framework-managed, committed, reviewable folder beside the content: the agent's
 * `instructions.md`, `state.json`, a curated `kit/`, the teaching `journal/`, and `evals/`. It is
 * clearly NOT the user's data. This module produces the FOLDER SKELETON only — it authors no kit
 * code (Constitution Principle 1: data repo stays code-free; `.ever/kit/` holds build inputs that
 * are populated downstream, not here).
 *
 * Promoted here from `apps/create-ever-zero/src/templates/dotever.ts` so the three on-ramps share ONE
 * skeleton with NO duplicate logic (plan D10). `create-ever-zero` re-exports these symbols, so its
 * `templates/dotever.js` surface (`PlannedFile`, `planDotEverSkeleton`, `planDotEverSkeletonInPlace`,
 * `STATE_VERSION`, `IN_PLACE_INSTRUCTIONS_NOTE`) stays byte-identical.
 *
 * PURE: returns an in-memory description of files to write — NO filesystem IO. The writer
 * (create-ever-zero's scaffold/init-in-place) performs the actual create-only I/O so the
 * non-destructiveness discipline lives in one place, and @ever-zero/core stays IO-free (Principle 8).
 */

import type { ScaffoldOnboardingInputs, SeedSource } from "./contract.js";

/** A single file to be created, keyed by its repo-relative POSIX path. */
export interface PlannedFile {
  /** Path relative to the repo root, POSIX separators (e.g. ".ever/instructions.md"). */
  path: string;
  /** UTF-8 contents. */
  contents: string;
}

/**
 * The current `.ever/state.json` schema marker (bumped when the shape changes). Exported so the
 * teaching/runtime layers can assert they are reading a state shape they understand.
 */
export const STATE_VERSION = 1;

/**
 * The note appended to `.ever/instructions.md` for in-place init, recording that Ever Zero renders
 * ALONGSIDE the existing app and leaves it untouched (FR-014/FR-016). Kept as a named constant so
 * the wording lives in one place.
 */
export const IN_PLACE_INSTRUCTIONS_NOTE =
  "\n> Ever Zero was initialized in place beside an existing app. It renders alongside what\n" +
  "> you already have; your app is untouched (FR-014/FR-016).\n";

function seedDescription(seed: SeedSource): string {
  switch (seed.kind) {
    case "prompt":
      return seed.intent
        ? `seeded from a prompt: "${seed.intent}"`
        : "seeded from a prompt (intent to be taught)";
    case "docs":
      return `seeded from a folder of docs: ${seed.folder}`;
    case "blank":
      return "started blank — ready to be taught";
  }
}

/**
 * Build the `.ever/` skeleton for a fresh scaffold. Returns the planned files; the caller writes
 * them create-only. `.gitkeep` files keep the curated empty `kit/`, `journal/`, and `evals/`
 * directories committed and reviewable (FR-019).
 */
export function planDotEverSkeleton(inputs: ScaffoldOnboardingInputs): PlannedFile[] {
  const instructionsMd = [
    `# ${inputs.name} — agent instructions`,
    "",
    "This file holds the agent's standing instructions for rendering and teaching this site.",
    "It is framework-managed and reviewable (it is NOT your content). Edit through the `0`",
    "console rather than by hand where possible.",
    "",
    `- Seed: ${seedDescription(inputs.seed)}`,
    `- Model serving: ${inputs.modelServing}`,
    "",
    "## How this repo is organized",
    "",
    "- Root content folders are your facts (autodiscovered by shape; markers override).",
    "- `ever.yml` is the declarative root config (data, never code).",
    "- `.ever/` is this folder: instructions, learned state, the kit, the teaching journal, and evals.",
    "",
  ].join("\n");

  const stateJson =
    JSON.stringify(
      {
        version: STATE_VERSION,
        site: inputs.name,
        // Learned preferences, A/B outcomes, and teaching state accumulate here over time.
        preferences: {},
        learned: {},
      },
      null,
      2,
    ) + "\n";

  const kitReadme = [
    "# .ever/kit/",
    "",
    "Generated/curated component kit — build INPUTS versioned with the kit, not facts.",
    "Empty at scaffold time; the agent populates it as the site is taught and rendered.",
    "",
  ].join("\n");

  const journalReadme = [
    "# .ever/journal/",
    "",
    "Replayable teaching history — each teaching turn lands here as a reviewable entry.",
    "",
  ].join("\n");

  const evalsReadme = [
    "# .ever/evals/",
    "",
    "Golden snapshots + rubrics that guard regressions as the site improves.",
    "",
  ].join("\n");

  return [
    { path: ".ever/instructions.md", contents: instructionsMd },
    { path: ".ever/state.json", contents: stateJson },
    { path: ".ever/kit/README.md", contents: kitReadme },
    { path: ".ever/journal/README.md", contents: journalReadme },
    { path: ".ever/evals/README.md", contents: evalsReadme },
  ];
}

/**
 * The `.ever/` skeleton for in-place init beside a detected app. Identical to the scaffold
 * skeleton but with an instructions note that Ever Zero renders ALONGSIDE the existing app (FR-016).
 */
export function planDotEverSkeletonInPlace(siteName: string): PlannedFile[] {
  const inputs: ScaffoldOnboardingInputs = {
    name: siteName,
    seed: { kind: "blank" },
    gitHost: "generic",
    modelServing: "hosted",
  };
  const base = planDotEverSkeleton(inputs);
  return base.map((file) =>
    file.path === ".ever/instructions.md"
      ? { path: file.path, contents: file.contents + IN_PLACE_INSTRUCTIONS_NOTE }
      : file,
  );
}
