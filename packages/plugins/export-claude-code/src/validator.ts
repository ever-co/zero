/**
 * @ever-zero/export-claude-code — the OPTIONAL L2 own-validator hook (037 step 4, Principle 8).
 *
 * Role: if the external framework ships a PUBLIC validity surface (a `validate`/`lint`/typecheck CLI),
 * the adapter invokes it here — Ever Zero NEVER reimplements a framework's validity rules (modularity-first).
 * Claude Code agent projects are prose + skills with no public schema validator, so the hook is ABSENT
 * by default: L1 (the policy gate + any code typecheck) still applies (037 data-model I8).
 *
 * SCAFFOLD (U2): exported as `undefined` (no validator). Phase B may wire the framework's public CLI
 * behind a creds-free, offline-skippable seam; the export shape is fixed here.
 *
 * FR/CON: Principle 8 (delegate validity to the framework's own surface; never reimplement).
 */

import type { ExportAdapter } from "@ever-zero/export-core";

// TODO(NEEDS-CLARIFICATION, CL-3): if Claude Code ships a PUBLIC project/skills validator CLI, wire it
// here behind a creds-free, offline-skippable seam. Until then the floor is honestly L1/schema-only
// (the policy gate); the adapter NEVER fabricates an always-ok stub that masquerades as an L2 validator.

/** The Claude Code L2 validator — ABSENT (no public schema validator; L1 + policy gate apply). */
export const claudeCodeValidate: ExportAdapter["validate"] | undefined = undefined;
