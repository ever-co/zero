/**
 * Contract (design companion): Agent instruction files & the unified, sectioned `AGENTS.md`.
 *
 * Feature 041-agent-instructions. This file is a thin **re-export** of the single authoritative
 * contract `./instruction-files.ts` — the one FR-012 mandates as the source of truth for the
 * recognized instruction-file set, the unified-`AGENTS.md` section model, and the deterministic
 * assembly order. It exists under this name as the human-facing entry point referenced by
 * `data-model.md` / `quickstart.md`; it adds NO new shapes and MUST NOT diverge from
 * `instruction-files.ts` (consumers should import from `instruction-files.ts` directly).
 *
 * Constitution: Principle 1, 2, 3, 4, 5, 8, 10 (see `instruction-files.ts` for the per-principle
 * mapping).
 *
 * LOAD-BEARING INVARIANT (restated; authoritative copy in `instruction-files.ts`): instruction
 * assembly is a DETERMINISTIC ordered concatenation (never a model call), and the canonical writable
 * sink (`.ever/instructions.md`, slot 7) is assembled LAST among identity inputs and WINS on
 * conflict; teaching writes ONLY the canonical sink and NEVER round-trips into an authored
 * instruction file or `AGENTS.md` section.
 *
 * Illustrative TypeScript, not an implementation.
 */

export * from './instruction-files';
