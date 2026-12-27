/**
 * One codegen attempt — generate → transpile → validate → sandbox-load (029, §9.3, FR-001/FR-003).
 *
 * Runs ONE pass of the Tier-3 pipeline, short-circuiting to a non-ok `AttemptResult` carrying a
 * `CompileError` at the FIRST failing stage (transpile / validate / sandbox-load) — all three feed
 * the same loop. On all three passing it returns `{ ok: true, artifact }`. The SAME immutable §58
 * profile is passed to the gate every attempt; a retry never widens capability or bypasses the gate
 * (FR-011, NFR-003).
 *
 * Grounding: §9.3 (the pipeline), §58 (the gate), §9.4 (the sandbox), FR-001/003/006/011.
 */

import type {
  AttemptResult,
  CompileError,
  GenerationParams,
  HealControllerDeps,
  SafetyProfileRef,
  Tier3Intent,
} from './contracts.js';

/**
 * Run a single attempt. On a retry, `feedback` carries the exact prior error so the model repairs
 * the actual failure (FR-002, FR-014). Returns a non-ok result at the first failing stage.
 */
export async function runAttempt(args: {
  intent: Tier3Intent;
  params: GenerationParams;
  profile: SafetyProfileRef;
  deps: Pick<HealControllerDeps, 'regenerate' | 'transpile' | 'policyGate' | 'sandbox'>;
  feedback?: CompileError;
}): Promise<AttemptResult> {
  const { intent, params, profile, deps, feedback } = args;

  // 1. generate (the Agent re-handles the request with the exact error appended — P2, NFR-005).
  const source = await deps.regenerate.generate(intent, params, feedback);

  // 2. transpile (Oxc by default; the seam returns a diagnostic on failure).
  const transpiled = await deps.transpile.transpile(source);
  if (!transpiled.ok) return { ok: false, error: transpiled.error };

  // 3. validate — the §58 gate, under the IMMUTABLE profile (FR-011, NFR-003).
  const gated = await deps.policyGate.gate(transpiled.js, profile);
  if (!gated.ok) return { ok: false, error: gated.error };

  // 4. sandbox-load (Worker/WASM, §9.4). A load failure feeds the loop (FR-003).
  const loaded = await deps.sandbox.load(transpiled.js);
  if (!loaded.ok) return { ok: false, error: loaded.error };

  return { ok: true, artifact: loaded.artifact };
}
