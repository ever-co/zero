/**
 * Contract: ever-workspace registry schema
 * Feature: 019-ui-plugin (@ever-zero/plugin-ui dashboard plugin)
 *
 * Standard-Schema (Zod) shapes for the files the dashboard renders from. The ever-workspace
 * repo is the ENTIRE store — there is no database (§67/§71.5). It is a REGISTRY, NOT A VAULT
 * (§45): it holds team settings + pointers to projects, never a project's content (FR-007).
 *
 * Files:
 *   ever.yml             — workspace settings (team, defaults)
 *   team.yml             — members + roles (one team, locally)
 *   projects/<name>.yml  — one registry entry per project
 *   .ever/               — the dashboard's own guidance + state (committed; shape TBD)
 *
 * Grounding: design doc §67, §71.5. Appendix L.3 (Zod via Standard
 * Schema). Constitution Principle 1 (declarative YAML, never code), Principle 9 (no secrets
 * in ever.yml). Spec FR-004/FR-005/FR-007, NFR-001/NFR-005.
 *
 * NOTE: `z` is the project's Standard-Schema validator (Zod default, swappable — Appendix L.3).
 *
 * AS-SHIPPED ALIGNMENT (spec↔code, FR-024): the shipped @ever-zero/plugin-ui (`packages/plugins/ui`) does NOT
 * yet consume this Zod catalog. To keep this OPTIONAL plugin dependency-light and uncoupled from a
 * Zod major, `src/workspace/registry-schema.ts` ships HAND-ROLLED, dependency-free validators that
 * return a Standard-Schema-style `ParseResult<T>` and enforce the SAME two load-bearing invariants:
 *   - registry-not-vault: strict object schemas reject any unknown/`content` key (the `.strict()`
 *     rule below) — proven by `test/registry-schema.test.ts` / `test/workspace.test.ts`.
 *   - secrets-never-in-YAML: a token/secret/password/api-key/credential-looking key anywhere is
 *     rejected (NFR-005) — broader than this contract's per-field rule, applied recursively.
 * The shapes below remain the authoritative REFERENCE for that swap (task T042): the `ParseResult`
 * success/issue split is the seam, so adopting this Zod catalog later stays local. The `host`
 * default ('github'), `≥1 member`, and `name`/`dataRepo.owner`/`dataRepo.repo` required rules all
 * match the shipped validators. (No clause here is removed; this is documentation of the current
 * stand-in.)
 */
import { z } from 'zod';

/** A pointer to a project's OWN data repo (project ↔ repo) — never its content. */
export const RepoPointer = z.object({
  host: z.string().default('github'), // Git host token; GitHub ops via Octokit (Appendix L.4)
  owner: z.string().min(1),
  repo: z.string().min(1),
  ref: z.string().optional(),
});

/** ever.yml — workspace settings. MUST NOT carry secrets (Principle 9, NFR-005). */
export const WorkspaceConfig = z
  .object({
    team: z.string().min(1), // the single team's handle (one team locally, §67)
    defaults: z
      .object({
        deployTarget: z.string().optional(), // DeployTarget token
        visibility: z.enum(['public', 'private']).optional(),
        renderer: z.string().optional(), // RenderEngine/renderer token (Solid default, Appendix L.3)
      })
      .optional(),
  })
  // No secret keys (e.g. a GitHub token) may appear in ever.yml.
  .strict();

/** team.yml — members + roles, one team locally. */
export const TeamConfig = z
  .object({
    members: z
      .array(
        z.object({
          handle: z.string().min(1), // e.g. GitHub login (matches EverAuthAdapter user)
          // [NEEDS CLARIFICATION: exact role vocabulary — §67 says "members + roles" only.]
          role: z.enum(['owner', 'admin', 'member']),
        })
      )
      .min(1),
  })
  .strict();

/** The setup inferred at import (source signals of §24.1) — declarative, not code. */
export const InferredSetup = z
  .object({
    seededFrom: z.enum(['template', 'prompt', 'import']).optional(),
    notes: z.string().optional(), // e.g. inferred tone/intent from README/metadata
  })
  .strict();

/**
 * projects/<name>.yml — ONE registry entry per project.
 * Records: name · a pointer to its own data repo · the setup inferred at import · render /
 * deploy config. MUST NOT include the project's content (registry-not-vault, FR-007).
 */
export const ProjectRegistryEntry = z
  .object({
    name: z.string().min(1),
    dataRepo: RepoPointer, // pointer, NEVER the content
    setup: InferredSetup,
    render: z.object({ renderer: z.string().optional() }).strict().optional(),
    deploy: z
      .object({ target: z.string().optional(), domain: z.string().optional() })
      .strict()
      .optional(),
  })
  // `.strict()` is what enforces registry-not-vault: no arbitrary "content" field is allowed.
  .strict();

export type RepoPointer = z.infer<typeof RepoPointer>;
export type WorkspaceConfig = z.infer<typeof WorkspaceConfig>;
export type TeamConfig = z.infer<typeof TeamConfig>;
export type ProjectRegistryEntry = z.infer<typeof ProjectRegistryEntry>;
