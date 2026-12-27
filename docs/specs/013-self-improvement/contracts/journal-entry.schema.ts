/**
 * Contract: the committed teaching-journal entry + the `ever.yml` `improve:` config block.
 *
 * Feature: 013-self-improvement (teaching journal, replay, self-improvement loop)
 * Traces: design §38.1 (.ever/journal/ — ordered, append-only, code-free history),
 *         §39.1 (the teaching verbs), §24.4 (the literal escape hatch),
 *         §43 Listing 4 (ever.yml `improve:` block), §76.4 (graduated per-route autonomy),
 *         §28 / §44-M5 (the auto-promote eval bar is "still genuinely open"),
 *         Appendix L.3 (Zod via Standard Schema is the MVP validator).
 *
 * This is a DESIGN SKETCH, not the shipped module. It defines the shape of the diffable
 * artifact written to `.ever/journal/NNNN-*.json` (FR-001/002/003/004) and the operator-facing
 * `improve:` block in `ever.yml` (declarative YAML, never code — constitution §1). The journal
 * entry is DATA only (FR-003, NFR-004); nothing here is executable.
 *
 * AS-BUILT (added during the docs↔code alignment pass — additive; this sketch is retained):
 *   - The shipped journal entry is `JournalEntry` in `apps/cli/src/contracts.ts`, read/written
 *     by `apps/cli/src/journal.ts` (`TeachingJournalStore`). It names the ordinal field `index`
 *     (0-based; file `0000-<slug>.json`), the timestamp `at`, the commit pointer `commit?`, and
 *     carries `tag?`/`author?`/`sideEffecting?`. The design names here (`ordinal`/`issuedAt`/
 *     `commitRef`) map to those — see research.md D16. The `kind`/`literalContent` literal-escape-
 *     hatch fields (D3) are NOT yet on the shipped entry (research.md G4 / task T063).
 *   - The shipped `improve:`/`selfBuild:` config is NOT yet a runtime Zod parse; the autonomy/budget
 *     config ships as `SelfBuildingConfig` (`packages/plugins/self-building/src/config.ts`,
 *     gated by `gate/autonomy.ts`) + the CLI `parseLoopBudget` (`apps/cli/src/loop-budget.ts`).
 *     Wiring this `ImproveConfig` block into runtime config is research.md G3 / task T062.
 */

import { z } from 'zod';

/** The teaching verbs — §39.1. Each states an intent the model interprets (§24.4). */
export const TeachingVerb = z.enum([
  'fact', 'correct', 'forget',
  'prefer', 'always', 'never', 'tone',
  'goal', 'learn', 'connect',
]);
export type TeachingVerb = z.infer<typeof TeachingVerb>;

/** Interpreted teaching vs. a literal content edit (D3 / §24.4 escape hatch). */
export const EntryKind = z.enum(['interpreted', 'literal']);

/** Git SHA reference — a pointer to the produced diff, NOT the patch body (D2, FR-003). */
export const CommitRef = z.string().regex(/^[0-9a-f]{7,40}$/, 'a git SHA');

/**
 * One committed, ordered, code-free journal entry (FR-001/002/003/004).
 * File: `.ever/journal/<ordinal>-<slug>.json` — the ordinal is the canonical replay order (D1).
 */
export const JournalEntry = z
  .object({
    /** Monotonic, zero-padded ordinal = issue order = replay order (FR-002). */
    ordinal: z.number().int().nonnegative(),
    kind: EntryKind,
    verb: TeachingVerb,
    /** The natural-language instruction, exactly as issued — facts about the teaching, NEVER code (FR-003). */
    intent: z.string().min(1),
    issuedAt: z.string().datetime(),
    /** Person or agent acting through the console (§39). */
    author: z.string().min(1),
    /** Pointer to the resulting repo diff (D2) — the patch lives in Git, not here. */
    commitRef: CommitRef,
    /** True when the teaching triggers a mutation/capability — excluded from replay (FR-011, D7). */
    sideEffecting: z.boolean(),
    /** Present ONLY for kind === 'literal' (the rare escape hatch, §24.4). */
    literalContent: z.string().optional(),
  })
  .strict()
  // FR-003 / NFR-004: an interpreted entry must not smuggle a literal payload.
  .refine((e) => e.kind === 'literal' || e.literalContent === undefined, {
    message: 'literalContent is only allowed when kind === "literal" (FR-003)',
    path: ['literalContent'],
  });
export type JournalEntry = z.infer<typeof JournalEntry>;

/** The whole journal: append-only, strictly ordered, code-free (FR-002/005). */
export const TeachingJournal = z
  .object({
    path: z.literal('.ever/journal/'),
    entries: z.array(JournalEntry),
    tags: z
      .array(z.object({ name: z.string().min(1), afterOrdinal: z.number().int().nonnegative() }))
      .optional(),
  })
  .strict()
  .refine(
    (j) => j.entries.every((e, i) => i === 0 || e.ordinal > j.entries[i - 1].ordinal),
    { message: 'entries MUST be strictly increasing by ordinal (FR-002)', path: ['entries'] },
  );
export type TeachingJournal = z.infer<typeof TeachingJournal>;

/* -------------------------------------------------------------------------- */
/* ever.yml `improve:` block — declarative, non-executable (§45, §43 Listing 4) */
/* -------------------------------------------------------------------------- */

/** Per-route autonomy (FR-027, §76.4). Default human-approved; auto-merge is earned (D9). */
export const RouteAutonomy = z.enum(['human-approved', 'auto-merge']);

export const ImproveConfig = z
  .object({
    /** Opt-in (FR-012). Absent/false ⇒ loop disabled; teaching + journal + replay still work. */
    enabled: z.boolean().default(false),
    /** reviewed-PR first; auto earned per route (FR-027, Principle 10). */
    mode: z.enum(['reviewed-pr', 'auto']).default('reviewed-pr'),
    /** Path to the golden evals that gate every proposal (FR-022, §43 `evals: .ever/evals`). */
    evals: z.string().default('.ever/evals'),
    /** Per-route autonomy dial keyed on faithfulness history (§76.3, FR-027). */
    autonomy: z
      .object({
        default: z.literal('human-approved').default('human-approved'),
        perRoute: z.record(z.string(), RouteAutonomy).default({}),
        /**
         * The exact auto-promote eval bar is OPEN in the design (§28 "still genuinely open").
         * Operator-set, never hard-coded (D9). Omitting it ⇒ human-approved everywhere.
         */
        autoBar: z
          .object({
            goldenMin: z.number().min(0).max(1).optional(),
            faithfulnessNonRegressionCycles: z.number().int().positive().optional(),
          })
          .optional(),
      })
      .default({ default: 'human-approved', perRoute: {} }),
    /** Per-client / per-route budget caps + agent-run ceilings (FR-028, §76.4/.5). */
    budget: z
      .object({
        perClientCap: z.number().positive().optional(),
        perRouteCap: z.number().positive().optional(),
        maxToolCalls: z.number().int().positive().optional(),
        maxFileTouches: z.number().int().positive().optional(),
        /** On breach: degrade to cheap-tier default + emit a traced anomaly (NFR-008). */
        onBreach: z.literal('degrade-to-cheap-tier-and-trace').default('degrade-to-cheap-tier-and-trace'),
      })
      .optional(),
  })
  .strict();
export type ImproveConfig = z.infer<typeof ImproveConfig>;
