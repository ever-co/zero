/**
 * @ever-zero/export-crewai — the OPTIONAL L2 own-validator hook (037 step 4, Principle 8).
 *
 * Role: if the external framework ships a PUBLIC validity surface (a validate/lint/typecheck CLI),
 * the adapter invokes it here — Ever Zero NEVER reimplements a framework validity rule (modularity-first).
 * By default the hook is ABSENT: L1 (the policy gate + any code typecheck) still applies (037 I8).
 *
 * SCAFFOLD (U2): exported as undefined (no validator). Phase B may wire the framework public CLI
 * behind a creds-free, offline-skippable seam; the export shape is fixed here.
 *
 * FR/CON: Principle 8 (delegate validity to the framework own surface; never reimplement).
 */

import type { ExportAdapter } from "@ever-zero/export-core";

// TODO(NEEDS-CLARIFICATION, CL-3): if CrewAI ships a PUBLIC config/schema validator CLI, wire it here
// behind a creds-free, offline-skippable seam. Until then the floor is honestly L1 (the policy gate +
// a code typecheck where the artifact is Python); the adapter NEVER fabricates an always-ok L2 stub.

/** The CrewAI L2 validator — honestly ABSENT (no public machine validator; L1 + policy gate apply). */
export const crewaiValidate: ExportAdapter["validate"] | undefined = undefined;
