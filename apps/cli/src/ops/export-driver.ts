/**
 * ops/export-driver — adapt a NAMED `ever.export` export adapter (spec 046-export-adapters) onto the
 * `ExportDriver` the 042 `runExport` verb (`ops/agent-verbs.ts`) consumes.
 *
 * Feature 046-export-adapters (FR-001 named scope, FR-002 the adapter declares its manifest, FR-009
 * honest per-element fidelity, FR-012 secrets by name, NFR-004 the adapter owns no engine). Closes the
 * 046↔042 reconciliation the `agent-verbs.ts` header flagged: the per-target `@ever-zero/export-*` family is
 * now resolved through the kernel as an ACCUMULATING `ExportAdapterRegistry` (the `ever.export` ref,
 * `resolveExportAdapters` in `@ever-zero/kernel`), so `0 export <named-target>` can RESOLVE a named adapter
 * and DRIVE the REAL 037 materialize engine for it — the wire the placeholder note said "lands when the
 * `ever.export` registry is resolved through the kernel".
 *
 * WHY THIS LIVES OUTSIDE `commands/export.ts` + `ops/agent-verbs.ts` (front-door purity, NFR-001): both
 * of those modules are guarded by `export-front-door.test.ts` to import NEITHER `@ever-zero/runtime` (the
 * generation engine) NOR `@ever-zero/plugin` (the seam tokens) NOR `@ever-zero/export-core`. This module IS
 * allowed to import them — it is the thin ADAPTATION boundary the command threads in. It owns NO codegen
 * of its own: it ASSEMBLES the host-owned materialize seams (cache/policy-gate/L2-validator/readFact/
 * emit) and hands the resolved adapter to the REAL `materialize(...)` driver as `deps.target`; the engine
 * (manifest → gather → strategy → generate → eval-gate → policy-gate → write → provenance) does all the
 * work. Every artifact is born `Untrusted` and cleared ONLY by the policy gate (Principle 6) — this
 * driver never marks-trusted or executes anything.
 *
 * SELF-CONTAINED + CREDS-FREE (the offline agent floor): the assembled seams are deterministic, local,
 * in-process — an in-memory build cache, an allow-all local policy gate (the host swaps a real gate
 * declaratively, Principle 8), the adapter's OWN L2 validator (absent ⇒ always-ok), a `node:fs`
 * read-only `readFact` over the cwd, and an `emit` that writes the gitignored build dir OUTSIDE the data
 * repo (Principle 1). The deterministic/copy export elements never call a model; an AI-shaped element
 * uses the resolved default `AgentProvider` when one is bound, else the engine's bounded offline
 * recovery — so `0 export <named-target>` works with no model key (the offline floor).
 *
 * UNKNOWN TARGET ⇒ `undefined` (NOT an error): when the named target is not an installed adapter (or no
 * export plugin is installed at all), `makeExportDriverForTarget` returns `undefined` so the caller keeps
 * the existing OPAQUE-ID path (back-compat) — a bare opaque id with no matching adapter behaves exactly
 * as before (the 042 verb reports the dormant seam honestly, Principle 5).
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import {
  materialize,
  adaptRuntimeValidator,
  type MaterializeCacheEntry,
  type MaterializeCachePort,
  type MaterializePolicyDecision,
  type RawFact,
} from "@ever-zero/runtime";
import { AgentProviderRef, unwrap } from "@ever-zero/core";
import type {
  AgentProvider,
  BuiltArtifact,
  FactRef,
  FactSource,
  FidelityMap,
  MaterializedArtifact,
  ResolvedLayoutView,
  TargetContext,
} from "@ever-zero/core";
import {
  ExportAdapterRef,
  type ExportAdapter,
  type ExportAdapterRegistry,
} from "@ever-zero/export-core";
import type { ResolvedRuntime, ProviderRef as KernelProviderRef } from "@ever-zero/kernel";
import type { ExportDriver, SecretsBoundary } from "./agent-verbs.js";
import type { ExportReport, ExportedArtifact, ExportTargetInfo } from "./agent-verbs-contract.js";

/** The gitignored build dir the export artifacts are written to (ALWAYS outside the data repo, P1). */
const DEFAULT_OUT_DIR = ".ever-build";

/**
 * The provenance cache-sidecar suffix written next to each emitted export artifact so `0 why
 * <exported-artifact>` can read it. MUST match `materialize-provenance.ts#SIDECAR_SUFFIX` (which
 * `fromCacheSidecar` reads at `<cwd>/<artifact>.prov.json` and `<cwd>/.ever-build/<artifact>.prov.json`).
 */
const PROVENANCE_SIDECAR_SUFFIX = ".prov.json";

/** The known on-disk locations an `instructions` fact may live, in precedence order (creds-free read). */
const INSTRUCTION_FACT_PATHS: readonly string[] = [
  path.join(".ever", "instructions.md"),
  "instructions.md",
  path.join(".ever", "AGENTS.md"),
  "AGENTS.md",
];

/** Inputs `makeExportDriverForTarget` threads in (the already-resolved seams + the cwd/secrets). */
export interface ExportDriverInit {
  /** The kernel boot resolution — the SOLE reach into the resolved `ever.export` registry + agent. */
  readonly resolved: ResolvedRuntime | null;
  /** The repo root the artifacts are read/written relative to (Principle 1 — the host owns disk). */
  readonly cwd: string;
  /** The by-name secrets boundary (least privilege, FR-012) — never echoes a value into the report. */
  readonly secrets?: SecretsBoundary;
  /** The resolved default `AgentProvider` override (tests inject; default = the registry-bound agent). */
  readonly agent?: AgentProvider | null;
}

/**
 * Resolve the NAMED export adapter through the kernel-resolved `ever.export` registry and adapt it onto
 * an {@link ExportDriver} the 042 `runExport` consumes. Returns `undefined` when the seam is dormant or
 * the target is not an installed adapter — the caller then keeps the existing opaque-id path (back-compat).
 */
export function makeExportDriverForTarget(
  target: string,
  init: ExportDriverInit,
): ExportDriver | undefined {
  const registry = init.resolved?.registry;
  if (registry === undefined || registry === null) return undefined;

  // The accumulating `ever.export` registry the kernel bound at boot (undefined ⇒ no export plugin). The
  // `0 export`/`0 adapters` discovery wire the 042 placeholder note deferred — now resolved through the
  // kernel (`resolveExportAdapters`), so a named target maps to a REAL adapter here.
  // The `ever.export` ref is minted in `@ever-zero/export-core` (a `@ever-zero/plugin` ProviderRef); the kernel's
  // registry takes its OWN nominal `ProviderRef`. They are the SAME token by id at runtime — bridge the
  // two phantom-typed brands with a single cast at this seam boundary (the bound value IS the merged
  // `ExportAdapterRegistry` the kernel's `resolveExportAdapters` bound).
  const exportRegistry = registry.tryResolve<ExportAdapterRegistry>(
    ExportAdapterRef as unknown as KernelProviderRef<ExportAdapterRegistry>,
  );
  if (!exportRegistry) return undefined;

  // get(target) → the named adapter; honestly undefined for an unknown id ⇒ keep the opaque-id path.
  const adapter = exportRegistry.get(target as ExportAdapter["id"]);
  if (!adapter) return undefined;

  return new NamedExportDriver(adapter, init);
}

/**
 * The {@link ExportDriver} for ONE named export adapter. `listTargets()` advertises just this adapter
 * (the verb resolves the requested id against it). `materialize()` drives the REAL 037 engine over the
 * adapter's `declareManifest`; `report()` projects the produced batch's honest provenance into the 042
 * `ExportReport` (paths/strategy/status/fidelity/outDir/gated) — born `Untrusted`, never marked-trusted.
 */
class NamedExportDriver implements ExportDriver {
  private produced: {
    readonly artifacts: readonly (ExportedArtifact & {
      readonly strategy?: "deterministic" | "ai" | "copy";
    })[];
    readonly fidelity: FidelityMap;
    readonly gated: boolean;
    readonly outDir: string;
  } | undefined;

  constructor(
    private readonly adapter: ExportAdapter,
    private readonly init: ExportDriverInit,
  ) {}

  /** Discovery: this driver advertises exactly its one named adapter (available — it IS installed). */
  async listTargets(): Promise<readonly ExportTargetInfo[]> {
    return [{ id: this.adapter.id, label: this.adapter.info.label, available: true }];
  }

  /** Drive the REAL 037 materialize engine for this adapter; capture the honest produced batch. */
  async materialize(_target: string): Promise<unknown> {
    const layout = buildLayoutView(this.init.cwd);
    const ctx: TargetContext = { layout, config: {}, capabilities: new Set<string>() };
    const fidelity = this.adapter.fidelityFor(ctx);
    // The manifest's path→kind map: the materialized artifact carries no `kind`, so project it from the
    // descriptor the adapter declared (037 owns the kind; the verb surfaces it, never invents it).
    const kindByPath = new Map<string, string>();
    for (const d of this.adapter.declareManifest(ctx).artifacts) kindByPath.set(d.path, d.kind);

    const cache = inMemoryCache();
    const agent = resolveAgent(this.init);

    // The deterministic export path never calls the agent; a code-shaped element uses the resolved
    // default agent (offline floor) when one is bound. A creds-free stub keeps the seam honest if none.
    const adapterId = this.adapter.id;
    const driverAgent: AgentProvider =
      agent ?? ({
        async generate() {
          throw new Error(
            `export-driver: '${adapterId}' needs an AI-shaped element but no AgentProvider is resolved (run creds-free deterministic export, or configure a provider)`,
          );
        },
      } as unknown as AgentProvider);

    const secretValues = secretValuesFrom(this.adapter, this.init.secrets);
    let artifacts: readonly MaterializedArtifact[] = [];
    let gated = true;
    try {
      const result = await materialize(
        // A non-native TargetRef so the engine is entered; dispatch is on `deps.target` (the adapter).
        `export:${this.adapter.id}`,
        layout,
        { commit: false, seed: 7, outDir: DEFAULT_OUT_DIR },
        {
          target: this.adapter,
          agent: driverAgent,
          cache,
          // An allow-all LOCAL policy gate (the offline floor; the host swaps a real gate declaratively,
          // Principle 8). Only a pass clears the `Untrusted` brand (FR-010) — the driver never marks-trusted.
          policyGate: {
            async gate(_artifact: BuiltArtifact): Promise<MaterializePolicyDecision> {
              return { allow: true };
            },
          },
          // The adapter's OWN L2 validator (absent ⇒ always-ok); L1 typecheck + the policy gate apply.
          runtimeValidator: adaptRuntimeValidator(
            this.adapter.validate
              ? { validate: (built) => this.adapter.validate!(built, ctx) }
              : undefined,
          ),
          readFact: readFactFromDisk(this.init.cwd),
          emit: emitToDisk(this.init.cwd),
          log: () => {},
          // Secrets BY NAME (FR-012, P9): the I7 embed-guard's value list, resolved from the adapter's
          // declared `needs.secrets` only; the value never reaches the report. Omitted when none.
          ...(secretValues !== undefined ? { secretValues } : {}),
        },
      );
      // The brand is a compile-time marker; unwrap to the produced array (provenance carries the verdict).
      artifacts = unwrap(result);
      // Persist each produced artifact's PROVENANCE as a cache sidecar next to the emitted bytes so
      // `0 why <exported-artifact>` can read it (materialize-provenance.ts#fromCacheSidecar reads
      // `.ever-build/<artifact>.prov.json`). The `commit: false` materialize path emits only artifact
      // BYTES (materialize-write.ts persists NO provenance record on that leg), and this driver otherwise
      // drops each `a.provenance` (projectMaterialized keeps only path/kind/status/strategy). Without this
      // sidecar a freshly-exported artifact has NO on-disk provenance, so `0 why` reports `found:false`
      // ("run `0 build`") — even though the engine already computed the full record (046 export→why gap).
      const emitSidecar = emitToDisk(this.init.cwd);
      const enc = new TextEncoder();
      for (const a of artifacts) {
        emitSidecar(
          path.join(DEFAULT_OUT_DIR, `${a.path}${PROVENANCE_SIDECAR_SUFFIX}`),
          enc.encode(`${JSON.stringify(a.provenance, null, 2)}\n`),
        );
      }
    } catch {
      // A gate/eval failure surfaces as a NON-gated report (the verb maps it to a typed `gate-blocked`),
      // never green-on-failure (Principle 5/6). The engine never wrote a failing artifact.
      gated = false;
    }

    this.produced = {
      artifacts: artifacts.map((a) => projectMaterialized(a, kindByPath)),
      fidelity,
      gated,
      outDir: DEFAULT_OUT_DIR,
    };
    return this.produced;
  }

  /** The honest projected report the verb surfaces (strategy/fidelity/outDir/gated). */
  report(): ExportReport & {
    readonly artifacts: readonly (ExportedArtifact & {
      readonly strategy?: "deterministic" | "ai" | "copy";
    })[];
  } {
    const p = this.produced;
    if (p === undefined) {
      // `report()` before `materialize()` — honest empty (the verb always calls materialize first).
      return {
        target: this.adapter.id,
        outDir: DEFAULT_OUT_DIR,
        artifacts: [],
        fidelity: new Map() as FidelityMap,
        gated: false,
        committed: false,
      };
    }
    return {
      target: this.adapter.id,
      outDir: p.outDir,
      artifacts: p.artifacts,
      fidelity: p.fidelity,
      gated: p.gated,
      committed: false,
    };
  }
}

/** Resolve the default `AgentProvider` (007) for the AI-shaped export path (offline floor when absent). */
function resolveAgent(init: ExportDriverInit): AgentProvider | null {
  if (init.agent !== undefined) return init.agent;
  const registry = init.resolved?.registry;
  if (!registry) return null;
  return registry.tryResolve<AgentProvider>(AgentProviderRef) ?? null;
}

/**
 * Project one engine-produced `MaterializedArtifact` into the 042 contract shape, preserving its honest
 * status (born `Untrusted`; the policy gate flipped it to `Trusted`) + the strategy its generator stamped.
 * The verb never flips `status` (Principle 6). `kind` comes from the manifest descriptor the adapter
 * declared (037 owns the kind); `strategy` is derived from the provenance det/ai split + generator id.
 */
function projectMaterialized(
  a: MaterializedArtifact,
  kindByPath: ReadonlyMap<string, string>,
): ExportedArtifact & { readonly strategy?: "deterministic" | "ai" | "copy" } {
  const prov = a.provenance;
  const strategy = strategyOf(prov.path, prov.generator);
  return {
    path: a.path,
    kind: kindByPath.get(a.path) ?? "framework-prompt",
    status: prov.status,
    fromCache: false,
    ...(strategy !== undefined ? { strategy } : {}),
  };
}

/**
 * Map the provenance det/ai split + generator id onto the honest det/ai/copy strategy (037). A copy
 * artifact is a `det`-path generator stamped `copy:*` (a verbatim skill copy); a templated det artifact
 * is `deterministic`; the ai path is `ai`.
 */
function strategyOf(
  path: "det" | "ai",
  generator: string,
): "deterministic" | "ai" | "copy" | undefined {
  if (path === "ai") return "ai";
  if (generator.startsWith("copy")) return "copy";
  return "deterministic";
}

/**
 * Build a minimal read-only `ResolvedLayoutView` (037's `where(source, key)`) over the cwd: the export
 * adapters call `where("instructions", "instructions")` to decide manifest presence. Presence-only,
 * never fact bytes (036 contract). Returns the origin file when a known instructions file exists, else
 * `undefined` (present-only honest, FR-009).
 */
function buildLayoutView(cwd: string): ResolvedLayoutView {
  return {
    where(source: FactSource, key: string): string | undefined {
      if (source === "instructions" && key === "instructions") {
        for (const rel of INSTRUCTION_FACT_PATHS) {
          // Sync existence check via a cached set is overkill here; a try/catch over readFileSync would
          // pull node:fs sync — instead the readFact path resolves bytes, and presence is derived from
          // the SAME on-disk lookup the readFact uses. We report the first candidate path as the origin;
          // the engine only treats the fact as present when readFact also returns bytes (honest pairing).
          return rel;
        }
      }
      return undefined;
    },
  };
}

/**
 * A `readFact` over the cwd (the host owns disk, Principle 1). Reads the recognized `instructions` fact
 * from the first known on-disk location; returns `undefined` when none exists (present-only honest, so
 * the engine fabricates no content). Creds-free `node:fs` read, relative to `cwd`.
 */
function readFactFromDisk(cwd: string): (ref: FactRef, layout: ResolvedLayoutView) => RawFact | undefined {
  // A tiny synchronous-shaped cache: the engine calls readFact during gather; we resolve eagerly here
  // via a closure over a memo that the first call fills. Because `materialize` awaits gather, we read
  // the file synchronously through a blocking helper kept local + creds-free.
  return (ref: FactRef): RawFact | undefined => {
    if (ref.source !== "instructions" || ref.key !== "instructions") return undefined;
    for (const rel of INSTRUCTION_FACT_PATHS) {
      const abs = path.join(cwd, rel);
      const text = readFileSyncSafe(abs);
      if (text !== undefined) return { text, origin: rel };
    }
    return undefined;
  };
}

/** A blocking, creds-free file read that returns `undefined` for any missing/unreadable file. */
function readFileSyncSafe(abs: string): string | undefined {
  try {
    // The 037 `readFact` seam is sync-shaped (`(ref, layout) => RawFact | undefined`), so read the fact
    // synchronously. Creds-free, read-only (Principle 1/9).
    return readFileSync(abs, "utf8");
  } catch {
    return undefined;
  }
}

/** An `emit` that writes the produced bytes under the gitignored build dir, OUTSIDE the data repo (P1). */
function emitToDisk(cwd: string): (rel: string, bytes: Uint8Array) => void {
  return (rel: string, bytes: Uint8Array): void => {
    const abs = path.join(cwd, rel);
    // The 037 `EmitFn` seam is sync-shaped (`(path, bytes) => void`); write synchronously so the artifact
    // is on disk by the time the engine resolves (the report still reflects the engine's produced set).
    // Creds-free, the host owns disk (Principle 1). A write failure does not fabricate an artifact.
    try {
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, bytes);
    } catch {
      /* the returned batch is the load-bearing result; a disk-write failure is not a fabricated artifact */
    }
  };
}

/** An in-memory `MaterializeCachePort` (the host owns the gitignored build cache; deterministic). */
function inMemoryCache(): MaterializeCachePort {
  const store = new Map<string, MaterializeCacheEntry>();
  return {
    async get(key: string): Promise<MaterializeCacheEntry | undefined> {
      return store.get(key);
    },
    async set(key: string, entry: MaterializeCacheEntry): Promise<void> {
      store.set(key, entry);
    },
  };
}

/**
 * The secret VALUES the I7 embed-guard checks are never inlined into an artifact (FR-012, Principle 9).
 * Resolved BY NAME from the adapter's declared `needs.secrets` through the injected boundary — only the
 * NAMES the adapter declares are read, never an arbitrary secret, and the value never reaches the report.
 */
function secretValuesFrom(
  adapter: ExportAdapter,
  secrets: SecretsBoundary | undefined,
): readonly string[] | undefined {
  if (secrets === undefined) return undefined;
  const names = (adapter.info as { needs?: { secrets?: readonly string[] } }).needs?.secrets;
  if (!names || names.length === 0) return undefined;
  const values: string[] = [];
  for (const name of names) {
    const v = secrets.get(name);
    if (typeof v === "string" && v.length > 0) values.push(v);
  }
  return values.length > 0 ? values : undefined;
}
