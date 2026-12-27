/**
 * @ever-zero/plugin-runtime-flue · hooks/render-setup.ts — stage + validate the transpiled tree at boot.
 *
 * Role (044, FR-009/FR-014): the `render:setup` lifecycle tap. When the Flue runtime is selected it
 *   stages the transpiled `FlueModuleSet` into the gitignored build cache (`ever.output/flue/**`,
 *   never under `.ever/`) and validates the tree (L1 typecheck + L2 `flue build`) BEFORE serve, so the
 *   request-path facet always imports a GATED entry module. Born-`Untrusted` artifacts clear BOTH the
 *   eval gate AND the policy gate before they run — the eval gate mints NO trust (FR-010). The plugin
 *   attaches this WITHOUT editing any @ever-zero/* file (the @ever-zero/runtime-native precedent).
 *
 * The staging WRITER + the `flue build` runner are INJECTED on the stage context so this stays
 *   creds-free + Flue-toolchain-free under test; the real boot path supplies the filesystem writer +
 *   the real `flue` CLI runner behind the selected-and-installed path. The lifecycle TAP itself
 *   (`flueRenderSetup`) is a well-defined no-op when no staging payload is present, so an environment
 *   resolving a different active runtime is unaffected (additive).
 */

import { evalFlueGate, type FlueBuildRunner } from "../eval-gate-flue.js";
import type { EvalVerdict, MaterializedArtifact, Untrusted } from "@ever-zero/core";

/** The staging context the boot path supplies (the writer + runner are injected — creds/Flue-free). */
export interface FlueStageContext {
  /** The transpiled, born-`Untrusted` Flue module set (037 output) to stage + gate. */
  readonly modules: Untrusted<readonly MaterializedArtifact[]>;
  /** The gitignored build-cache root the modules are staged under (NEVER `.ever/`). */
  readonly outDir: string;
  /** Raise L3 golden (commit / a risk tier). The cache-only default is false. */
  readonly requireGolden: boolean;
  /** The runtime's OWN `flue build` validator (L2). The real CLI runner is wired behind the boot path. */
  readonly buildRunner: FlueBuildRunner;
  /** Write one staged artifact's bytes to `path` under the build cache (the host's filesystem writer). */
  readonly stage: (path: string, bytes: Uint8Array) => Promise<void>;
}

/** A successful stage+validate — the gate verdict (artifacts STILL Untrusted; only the policy gate clears). */
export interface FlueStageOk {
  readonly ok: true;
  readonly verdict: Extract<EvalVerdict, { ok: true }>;
  /** The build-cache-relative paths that were staged. */
  readonly staged: readonly string[];
}

/** A failed stage+validate — the first failing layer's diagnostics (the entry is NOT served ungated). */
export interface FlueStageError {
  readonly ok: false;
  readonly diagnostics: string;
}

export type FlueStageResult = FlueStageOk | FlueStageError;

/** Join the build-cache root and an artifact's repo-relative path (POSIX separators, stable). */
function stagedPath(outDir: string, artifactPath: string): string {
  const root = outDir.replace(/\/+$/, "");
  return `${root}/${artifactPath}`;
}

/**
 * Stage the transpiled module set into the gitignored build cache then run the Flue eval gate (L1
 * typecheck + L2 `flue build`; L3 golden only when `requireGolden`). Every artifact is written under
 * `outDir` — NEVER under `.ever/` (the fact namespace; P1). On a gate REJECT this returns an error
 * result so the boot path FAILS CLOSED (the request-path facet never imports an ungated entry). On a
 * PASS the artifacts remain the `Untrusted` candidate set — the eval gate mints no trust (FR-010).
 */
export async function stageAndValidateFlue(ctx: FlueStageContext): Promise<FlueStageResult> {
  const artifacts = ctx.modules as readonly MaterializedArtifact[];
  const staged: string[] = [];
  // 1 · Stage every module under the build cache (never .ever/). The writer is the host's filesystem.
  for (const art of artifacts) {
    const path = stagedPath(ctx.outDir, art.path);
    await ctx.stage(path, art.bytes);
    staged.push(path);
  }
  // 2 · Validate the staged tree BEFORE serve (fail-closed). The gate runs L1 typecheck + L2 flue
  //     build (always) + L3 golden (only on commit). An absent `flue` CLI propagates (CL-2).
  const verdict = await evalFlueGate(ctx.modules, ctx.buildRunner, {
    requireGolden: ctx.requireGolden,
  });
  if (!verdict.ok) {
    return { ok: false, diagnostics: verdict.diagnostics };
  }
  return { ok: true, verdict, staged };
}

/**
 * The `render:setup` hook the kernel invokes at boot. When the boot path supplies a {@link
 * FlueStageContext} (a `modules` staging payload), this stages + validates the tree before serve so the
 * request-path facet always imports a gated entry. Without that payload — e.g. a different active
 * runtime, or the engine loaded behind the selected-and-installed path — the tap is a well-defined
 * no-op so the lifecycle bus stays well-formed (additive; no @ever-zero/* edit). It NEVER throws for an
 * unrelated context; the real fail-closed path runs inside `stageAndValidateFlue`.
 */
export function flueRenderSetup(ctx: unknown): void {
  // Only act when a staging payload is present (a structurally-complete FlueStageContext). Otherwise
  // stay inert — the actual stage+validate runs behind the selected-and-installed boot path (CL-1).
  if (ctx === null || typeof ctx !== "object") return;
  const c = ctx as Partial<FlueStageContext>;
  if (c.modules === undefined || typeof c.stage !== "function" || c.buildRunner === undefined) {
    return; // no staging payload — well-defined no-op (different runtime / engine wired elsewhere).
  }
  // Fire-and-forget at the tap boundary: the boot path awaits the returned promise where it stages.
  // (The synchronous tap contract returns void; callers needing the result call stageAndValidateFlue
  // directly. The async work is initiated so the staging begins as part of render:setup.)
  void stageAndValidateFlue(c as FlueStageContext);
}
