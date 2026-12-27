/**
 * dispatch — the two-register decision (data-model §1; research D1).
 *
 * Bare `0` (no verb) branches WITHOUT a model call — a cheap filesystem gate decides which branch:
 *   - ever-repo    → the agentic console (feature 006)
 *   - empty        → scaffold (feature 011)
 *   - has-content  → autodiscover (feature 011)
 *   - detected-app → offer in-place init / full migration (feature 011 / 015)
 *
 * A verb-typed invocation stays a one-shot (handled by oclif's command tree); this module owns
 * only the bare-`0` branch decision.
 */

import type { RepoContext } from "./repo-context.js";

export type BareBranch =
  | { kind: "console"; repo: RepoContext }
  | { kind: "scaffold"; repo: RepoContext }
  | { kind: "autodiscover"; repo: RepoContext }
  | { kind: "offer-init"; repo: RepoContext };

/** Decide the bare-`0` branch from the repo context (no model call). */
export function decideBareBranch(repo: RepoContext): BareBranch {
  switch (repo.dirState) {
    case "ever-repo":
      return { kind: "console", repo };
    case "empty":
      return { kind: "scaffold", repo };
    case "has-content":
      return { kind: "autodiscover", repo };
    case "detected-app":
      return { kind: "offer-init", repo };
    default:
      return { kind: "console", repo };
  }
}
