/**
 * create-ever-zero — the onboarding prompts (FR-002, D9; §71.1 verbatim).
 *
 * Collects `ScaffoldOnboardingInputs` with the exact sequence from §71.1:
 *   ? seed from…   (a) a prompt   (b) a folder of docs   (c) nothing — start blank
 *   ? Git host?    github
 *   ? who serves the model?   hosted (AI Gateway)
 *
 * The plan names Ink for the agentic console (§39); for the scaffolder's small linear prompt set we
 * use **@clack/prompts** (a real, maintained npm package) — fewer moving parts than a React TUI for
 * a handful of questions and no JSX/`react` runtime needed in this package. The contract surface is
 * `cli-surface.md §1`, satisfied either way.
 *
 * Selections are recorded as TOKENS downstream; secrets are NEVER prompted here or written to
 * `ever.yml` (NFR-003, Principle 9).
 */

import * as clack from "@clack/prompts";
import type {
  ModelServing,
  ScaffoldOnboardingInputs,
  SeedSource,
} from "./onramp/contract.js";

/**
 * A minimal, locally-typed slice of the @clack/prompts surface we use. Typing it ourselves keeps
 * our call sites checked against a known shape regardless of how the package's own `.d.ts` resolves
 * (the AI-uncertain-library guard). `text`/`select` resolve to the chosen value or a cancel symbol;
 * `isCancel` is the guard that distinguishes them.
 *
 * Verified against @clack/prompts@0.8.x (text/select/intro/outro/isCancel/cancel). Usage is
 * intentionally minimal so a minor version bump cannot break the call sites.
 */
interface ClackOption<V extends string> {
  value: V;
  label?: string;
}
interface Clack {
  intro(msg: string): void;
  outro(msg: string): void;
  cancel(msg: string): void;
  isCancel(value: unknown): value is symbol;
  text(opts: {
    message: string;
    placeholder?: string;
    initialValue?: string;
    validate?: (value: string) => string | undefined;
  }): Promise<string | symbol>;
  select<V extends string>(opts: {
    message: string;
    options: ReadonlyArray<ClackOption<V>>;
    initialValue?: V;
  }): Promise<V | symbol>;
}

const { intro, outro, cancel, isCancel, text, select } = clack as unknown as Clack;

/** Thrown when the user aborts the prompt flow (Ctrl-C). The bin maps this to a clean exit. */
export class PromptCancelledError extends Error {
  constructor() {
    super("onboarding cancelled");
    this.name = "PromptCancelledError";
  }
}

function ensure<T>(value: T | symbol): T {
  if (isCancel(value)) {
    cancel("Onboarding cancelled.");
    throw new PromptCancelledError();
  }
  return value as T;
}

/** Characters illegal in Windows/macOS filenames (so a name can always become a folder). */
const ILLEGAL_NAME_CHARS = /[<>:"|?*]/;

/**
 * Validate a project name interactively. A name becomes a folder under the cwd, so reject path
 * separators, traversal, whitespace, and reserved/illegal filename characters that would make a
 * hidden or out-of-tree directory. Returns `undefined` when valid, else the error message (FR-001).
 *
 * Exported so callers (bare `0`, tests) can apply the same rule outside the TTY prompt.
 */
export function validateProjectName(value: string): string | undefined {
  const v = value.trim();
  if (v.length === 0) return "A project name is required.";
  if (/[\\/]/.test(v)) return "Project name cannot contain path separators (/ or \\).";
  if (v === "." || v === ".." || v.startsWith("..")) {
    return "Project name cannot be a relative path.";
  }
  if (/\s/.test(v)) return "Project name cannot contain whitespace.";
  if (ILLEGAL_NAME_CHARS.test(v)) return "Project name contains invalid characters.";
  return undefined;
}

/**
 * Run the onboarding flow. `defaultName` (from `npx create-ever-zero <name>`) pre-fills the name prompt;
 * when provided and `nonInteractive` is set, the prompts are skipped with sensible defaults.
 */
export async function runOnboarding(opts: {
  defaultName?: string;
  nonInteractive?: boolean;
}): Promise<ScaffoldOnboardingInputs> {
  // Non-interactive path (CI / tests): use the name + documented defaults, no TTY required.
  if (opts.nonInteractive) {
    return {
      name: opts.defaultName ?? "ever-site",
      seed: { kind: "blank" },
      gitHost: "github",
      modelServing: "hosted",
    };
  }

  intro("create-ever-zero — scaffold an Ever Zero data repo (no app code)");

  const name = ensure(
    await text({
      message: "Project name",
      placeholder: "acme",
      initialValue: opts.defaultName ?? "",
      validate: validateProjectName,
    }),
  ).trim();

  const seedKind = ensure(
    await select({
      message: "seed from…",
      options: [
        { value: "prompt", label: "a prompt" },
        { value: "docs", label: "a folder of docs" },
        { value: "blank", label: "nothing — start blank" },
      ],
    }),
  ) as SeedSource["kind"];

  const gitHost = ensure(
    await select({
      message: "Git host?",
      initialValue: "github",
      options: [
        { value: "github", label: "github" },
        { value: "gitlab", label: "gitlab" },
        { value: "gitea", label: "gitea" },
        { value: "generic", label: "generic (local only)" },
      ],
    }),
  ) as string;

  const modelServing = ensure(
    await select({
      message: "who serves the model?",
      initialValue: "hosted",
      options: [
        { value: "hosted", label: "hosted (AI Gateway)" },
        { value: "local", label: "local" },
        { value: "in-browser", label: "in-browser" },
      ],
    }),
  ) as ModelServing;

  // Resolve the chosen seed into its concrete shape (a docs folder or a prompt intent).
  let seed: SeedSource;
  if (seedKind === "docs") {
    const folder = ensure(
      await text({
        message: "Path to your docs folder",
        placeholder: "./docs",
        validate: (v) => (v && v.trim().length > 0 ? undefined : "A folder path is required."),
      }),
    ).trim();
    seed = { kind: "docs", folder };
  } else if (seedKind === "prompt") {
    const intent = ensure(
      await text({
        message: "Describe your business / site in a sentence",
        placeholder: "A boutique coffee roaster in Lisbon.",
      }),
    ).trim();
    seed = intent.length > 0 ? { kind: "prompt", intent } : { kind: "prompt" };
  } else {
    seed = { kind: "blank" };
  }

  outro("Answers collected — scaffolding your repo.");

  return { name, seed, gitHost, modelServing };
}
