/**
 * console/permission — the base permission gate (§39, FR-006/-007/-008).
 *
 * The original four modes (read-only · accept-edits · prompt · bypass). Read-only tools run in
 * parallel; edits/builds run sequentially; allow-rules persist per repo. The gate REJECTS any
 * code-shaped write outright (Principle 1, NFR-001) — a tool that writes a `.tsx` into the repo is a
 * defect.
 *
 * v2 (034-cli-ops-verbs) adds the fifth `plan` mode in `permission/modes.ts`'s `FiveModeGate`, which
 * REUSES this gate verbatim for the four non-plan modes — it extends, it does not replace. The
 * five-mode gate + the `PreToolUse` hook path (`hooks/decision.ts`) are the ONE model every console
 * primitive routes through (NFR-004).
 */

import type { PermissionMode, RepoEdit, AllowRule, EditTarget } from "./contracts.js";

/** The set of targets a console edit may legally land in (NEVER code). */
const ALLOWED_TARGETS: ReadonlySet<EditTarget> = new Set<EditTarget>(["content", "guidance", "journal"]);

/**
 * The default extensions that indicate a code-shaped write — rejected by construction (Principle 1).
 * Frozen so the shared default can never be mutated by a caller; a gate that needs a different set
 * passes its own via {@link PermissionGate}'s constructor (current default preserved).
 */
export const DEFAULT_CODE_EXTENSIONS: readonly string[] = Object.freeze([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".svelte",
  ".astro",
]);

/**
 * Extensions that indicate a code-shaped write — rejected by construction (Principle 1).
 *
 * @deprecated Kept for backward compatibility; prefer {@link DEFAULT_CODE_EXTENSIONS}. This alias
 * preserves the historical export name and value verbatim.
 */
export const CODE_EXTENSIONS: readonly string[] = DEFAULT_CODE_EXTENSIONS;

/** Normalize a path to forward slashes + lower case so the suffix check is OS-agnostic. */
function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

/**
 * True iff a path looks like application code (rejected). Uses the default code-extension set; for a
 * configured set, construct a {@link PermissionGate} with `codeExtensions` and call
 * {@link PermissionGate.isCodeShaped}. The standalone function preserves the original signature +
 * behavior (default extensions) for existing callers.
 */
export function isCodeShaped(path: string): boolean {
  return pathHasCodeExtension(path, DEFAULT_CODE_EXTENSIONS);
}

/** Suffix-match a path against a code-extension set (shared by the function + the gate instance). */
function pathHasCodeExtension(path: string, extensions: readonly string[]): boolean {
  const lower = normalizePath(path);
  return extensions.some((ext) => lower.endsWith(ext));
}

/** Whether a target is one a console edit may legally land in (content/guidance/journal). */
export function isAllowedTarget(target: EditTarget): boolean {
  return ALLOWED_TARGETS.has(target);
}

export type GateDecision = "allow" | "confirm" | "deny";

/** Optional construction-time configuration for the gate (current behavior is the default). */
export interface PermissionGateOptions {
  /**
   * The extensions treated as code-shaped (rejected by construction). Defaults to
   * {@link DEFAULT_CODE_EXTENSIONS}; supplying a superset only WIDENS rejection, never weakens it.
   */
  readonly codeExtensions?: readonly string[];
}

/**
 * The permission gate. `evaluate` decides allow/confirm/deny for a pending write; `assertNotCode`
 * rejects a code-shaped edit by construction.
 *
 * The code-extension set is configurable at construction (defaulting to {@link DEFAULT_CODE_EXTENSIONS})
 * so a host can broaden the rejected set without weakening the default; the no-arg constructor keeps
 * the exact historical behavior.
 */
export class PermissionGate {
  /** The code-extension set this gate rejects (default = {@link DEFAULT_CODE_EXTENSIONS}). */
  readonly codeExtensions: readonly string[];

  constructor(options: PermissionGateOptions = {}) {
    // De-dupe + freeze so the instance set is stable; the default is preserved verbatim.
    this.codeExtensions = Object.freeze([
      ...new Set(options.codeExtensions ?? DEFAULT_CODE_EXTENSIONS),
    ]);
  }

  /** True iff a path is code-shaped under THIS gate's configured extension set. */
  isCodeShaped(path: string): boolean {
    return pathHasCodeExtension(path, this.codeExtensions);
  }

  /** True iff an edit is legal to land at all (allowed target AND not code-shaped). */
  isLandable(edit: RepoEdit): boolean {
    return ALLOWED_TARGETS.has(edit.target) && !this.isCodeShaped(edit.path);
  }

  /** Decide whether a pending write is allowed, blocked, or needs user confirmation. */
  evaluate(input: {
    mode: PermissionMode;
    edit: RepoEdit;
    allowRules: ReadonlyArray<AllowRule>;
  }): GateDecision {
    // A code-shaped or off-target write is always denied (Principle 1) regardless of mode.
    if (!this.isLandable(input.edit)) {
      return "deny";
    }
    switch (input.mode) {
      case "read-only":
        return "deny"; // no write may land in read-only mode.
      case "bypass":
        return "allow";
      case "accept-edits":
        return "allow";
      case "prompt": {
        // A standing allow-rule short-circuits the prompt (FR-008).
        const matched = input.allowRules.some((r) => matchesRule(r, input.edit));
        return matched ? "allow" : "confirm";
      }
      default:
        return "confirm";
    }
  }

  /** Reject any code-shaped write outright (Principle 1, NFR-001). */
  assertNotCode(edit: RepoEdit): asserts edit is RepoEdit & { target: EditTarget } {
    if (!ALLOWED_TARGETS.has(edit.target)) {
      throw new Error(
        `Refusing a write to "${edit.path}" with target "${edit.target}": the console edits DATA ` +
          `(content), .ever/ guidance, or the journal only (Principle 1).`,
      );
    }
    if (this.isCodeShaped(edit.path)) {
      throw new Error(
        `Refusing a code-shaped write to "${edit.path}": the console edits DATA + .ever/ guidance only (Principle 1).`,
      );
    }
  }
}

/**
 * Match an allow-rule against an edit (tool name | path glob | capability).
 *
 * Supported patterns (all interpreted against the edit's path or target):
 * - `*` — matches everything.
 * - an exact `EditTarget` (`content`/`guidance`/`journal`) — matches that target.
 * - a trailing-`*` glob (`content/blog/*`) — prefix match up to the `*`.
 * - an exact path — equality.
 *
 * Paths are normalized to forward slashes so a rule written with `/` matches on every OS.
 */
export function matchesRule(rule: AllowRule, edit: RepoEdit): boolean {
  if (rule.pattern === "*" || rule.pattern === edit.target) return true;
  const pattern = rule.pattern.replace(/\\/g, "/");
  const path = edit.path.replace(/\\/g, "/");
  // A trivial glob: prefix match up to a trailing `*`.
  if (pattern.endsWith("*")) {
    return path.startsWith(pattern.slice(0, -1));
  }
  return pattern === path;
}
