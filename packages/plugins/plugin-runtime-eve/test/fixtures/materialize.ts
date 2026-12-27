/**
 * @ever-zero/plugin-runtime-eve · test/fixtures/materialize.ts — fake 037 engine + 036 layout (T005).
 *
 * Role: the creds-free materialization fixtures so the manifest/hand-off tests run WITHOUT invoking
 *   the real 037 engine:
 *   - a fake {@link MaterializationProvider} that RECORDS the declared Eve manifest and returns
 *     deterministic STUB artifacts (born `Untrusted`, never real codegen);
 *   - a fake {@link ResolvedLayoutView} (036 `ProjectLayout` projection) over the code-free
 *     `test/fixtures/facts/` repo so a manifest can be PURE over presence/shape;
 *   - the path to that facts repo for tests that want the real on-disk shape.
 *
 * These are SCRIPTED FAKES of EXTERNAL seams (037 engine, 036 layout) the plugin consumes — never a
 * mock of the seam under build.
 */

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { brandUntrusted } from "@ever-zero/core";
import type {
  ArtifactManifest,
  FactBundle,
  FactSource,
  MaterializationProvider,
  MaterializeKey,
  MaterializedArtifact,
  ResolvedLayoutView,
  TargetContext,
  TargetRef,
  Untrusted,
} from "@ever-zero/core";

/** Absolute path to the code-free facts fixture repo (instructions + one tool + one skill). */
export const FACTS_DIR: string = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "facts",
);

/**
 * A fake {@link ResolvedLayoutView} (036) over the facts fixture. `where(source, key)` returns a
 * stable origin path for the facts present in `test/fixtures/facts/`, `undefined` otherwise — so a
 * manifest stays PURE over presence/shape (never reads fact bytes).
 */
export function createFakeLayout(
  present: Readonly<Partial<Record<FactSource, readonly string[]>>> = {
    instructions: ["instructions"],
    tool: ["search"],
    skill: ["triage"],
  },
): ResolvedLayoutView & { list(source: FactSource): readonly string[] } {
  return {
    where(source: FactSource, key: string): string | undefined {
      const keys = present[source];
      if (keys === undefined) return undefined;
      return keys.includes(key) ? `${FACTS_DIR}/${source}/${key}` : undefined;
    },
    // Additive enumeration probe a per-concept manifest reads to discover present fact keys
    // (036 `ProjectLayout` will expose an enumerator; the manifest stays presence-pure).
    list(source: FactSource): readonly string[] {
      return present[source] ?? [];
    },
  };
}

/** A {@link TargetContext} over the facts fixture (presence/shape only; no fact bytes). */
export function createFakeTargetContext(
  overrides: Partial<TargetContext> = {},
): TargetContext {
  return {
    layout: overrides.layout ?? createFakeLayout(),
    config: overrides.config ?? { model: "fake-model", sandbox: "just-bash" },
    capabilities: overrides.capabilities ?? new Set<string>(),
  };
}

/** A fake {@link MaterializationProvider} that records the declared manifest + returns stub artifacts. */
export interface FakeMaterializationProvider extends MaterializationProvider {
  /** The manifest most-recently requested via {@link MaterializationProvider.requiredArtifacts}. */
  readonly lastManifest: ArtifactManifest | undefined;
  /** Every target requested (assertion surface). */
  readonly requestedTargets: readonly TargetRef[];
}

/**
 * Construct a fake {@link MaterializationProvider}. `requiredArtifacts` delegates to a supplied
 * `declareManifest` (the Eve target's), records it, and `materialize` returns deterministic
 * `Untrusted` stub bytes per declared artifact path — no real codegen, no model, creds-free.
 */
export function createFakeMaterializationProvider(
  declareManifest: (ctx: TargetContext) => ArtifactManifest,
): FakeMaterializationProvider {
  let lastManifest: ArtifactManifest | undefined;
  const requestedTargets: TargetRef[] = [];

  return {
    get lastManifest(): ArtifactManifest | undefined {
      return lastManifest;
    },
    get requestedTargets(): readonly TargetRef[] {
      return requestedTargets;
    },
    requiredArtifacts(target: TargetRef, ctx: TargetContext): ArtifactManifest {
      requestedTargets.push(target);
      lastManifest = declareManifest(ctx);
      return lastManifest;
    },
    async materialize(
      _facts: FactBundle,
      target: TargetRef,
    ): Promise<Untrusted<MaterializedArtifact[]>> {
      const manifest = lastManifest;
      const artifacts: MaterializedArtifact[] = (manifest?.artifacts ?? []).map((descriptor) => ({
        path: descriptor.path,
        bytes: new TextEncoder().encode(`// stub artifact for ${descriptor.path} (target ${target})\n`),
        provenance: {
          target,
          artifact: descriptor.path,
          dataVersion: "fake-data-version",
          seed: 0,
          path: descriptor.generatorHint === "ai" ? "ai" : "det",
          generator: descriptor.generatorHint === "ai" ? "fake-model" : "fake-template",
          sourceFacts: descriptor.sourceFacts.map((f) => `${f.source}:${f.key}`),
          validators: [],
          status: "Untrusted",
          timestamp: "1970-01-01T00:00:00.000Z",
        },
      }));
      return brandUntrusted(artifacts);
    },
    cacheKey(target: TargetRef, dataVersion: string, seed: number): MaterializeKey {
      return { target, dataVersion, seed, artifactPath: "*" };
    },
  };
}
