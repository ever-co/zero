/**
 * @ever-zero/plugin-runtime-flue · transpile.ts — the cold-path data->Flue-module transpile entry.
 *
 * Role (044, FR-004): route each declared artifact to the right producer — deterministic scaffold
 *   (gen/agent-skeleton + gen/field-maps), verbatim copy (gen/copy), or constrained AI codegen
 *   (gen/codegen-tool) — yielding a `FlueModuleSet` the 037 driver evaluates + caches + writes. The
 *   det/AI/copy split is the 037 keystone; this module only DISPATCHES, never reimplements the driver.
 *
 * The composed materializer landed on the provider in `materialize.ts`: the SELF-CONTAINED Flue
 *   `MaterializationProvider` (the deterministic-provider precedent) produces the module set from facts —
 *   deterministic scaffold, verbatim copy, constrained AI tool bodies through the injected agent. The
 *   eval-gate / policy gate / cache wrap AROUND it (render:setup / the engine), never reimplemented
 *   here. This module is the cold-path FACADE the T003 scaffold reserved; it now DELEGATES to
 *   `makeFlueMaterializationProvider(...).materialize(...)` so the exported entry is functional.
 */

import type { FactBundle, MaterializedArtifact, TargetRef, Untrusted } from "@ever-zero/core";
import { FLUE_TARGET } from "./contracts.js";
import { makeFlueMaterializationProvider, type FlueProviderDeps } from "./materialize.js";

/** The transpiled set of Flue modules for one materialization run (born `Untrusted`). */
export type FlueModuleSet = Untrusted<readonly MaterializedArtifact[]>;

/**
 * Transpile gathered facts into a `FlueModuleSet` by delegating to the SELF-CONTAINED Flue
 * materialization provider (which binds the Flue target's deterministic-scaffold / copy / AI-codegen
 * specifics). The `target` defaults to the canonical Flue target id; `deps.agent` is the injected
 * `AgentProvider` for the AI tool path — a declarative/learned tool present with NO agent makes the
 * provider fail LOUD rather than fabricate a body (FR-004/FR-008; Principle 5).
 */
export async function transpileFlueModules(
  facts: FactBundle,
  deps: FlueProviderDeps = {},
  target: TargetRef = FLUE_TARGET,
): Promise<FlueModuleSet> {
  const provider = makeFlueMaterializationProvider(deps);
  return provider.materialize(facts, target);
}
