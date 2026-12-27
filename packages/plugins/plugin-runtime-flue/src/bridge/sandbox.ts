/**
 * @ever-zero/plugin-runtime-flue · bridge/sandbox.ts — the sandbox-host selector (defaults to Ever Zero's).
 *
 * Role (044, FR-018/FR-006): resolve the `ever.yml` sandbox choice — Ever Zero's own ServerSandbox
 *   (`node:vm`, the OSS DEFAULT) ↔ Flue's own sandbox (`local()` from `@flue/runtime/node`, OPT-IN).
 *   A thin selector over public surfaces; selecting the Flue runtime NEVER silently changes the
 *   sandbox backend (it is always an explicit ever.yml choice).
 *
 * Implemented (T028). Pure + deterministic; no @flue/* import (the backend is described, not loaded).
 */

import type { FlueSandboxHost } from "../config.js";

/** The resolved sandbox wiring: which backend + a description of the host engine. */
export interface ResolvedSandbox {
  readonly backend: FlueSandboxHost;
  /** A human/diagnostic description of the host engine (no live object loaded here). */
  readonly host: string;
}

/**
 * Resolve the sandbox wiring for the selected host:
 *   - `ever` (DEFAULT) → Ever Zero's own `node:vm` ServerSandbox (egress:deny by default);
 *   - `runtime` (OPT-IN) → Flue's own `local()` sandbox from `@flue/runtime/node`.
 * The returned `backend` is EXACTLY the requested host — never silently switched.
 */
export function resolveSandbox(host: FlueSandboxHost): ResolvedSandbox {
  return host === "runtime"
    ? { backend: "runtime", host: "Flue local() (@flue/runtime/node)" }
    : { backend: "ever", host: "Ever Zero ServerSandbox (node:vm)" };
}
