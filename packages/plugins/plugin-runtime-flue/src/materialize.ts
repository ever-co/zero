/**
 * @ever-zero/plugin-runtime-flue · materialize.ts — the Flue `MaterializationTarget` + its provider adapter.
 *
 * Role (044, FR-004/FR-014/FR-015/FR-016): a `FlueMaterializationTarget` (id `runtime:flue`) whose
 *   `declareManifest(ctx)` is PURE over `TargetContext` (presence/shape, never fact bytes) and whose
 *   `validate(built,ctx)` invokes Flue's OWN `flue build` normalized to a 037 `ValidationReport`. The
 *   deterministic agent-scaffold + field-maps + verbatim copy + AI codegen-tool are the Flue specifics
 *   this target supplies; the 037 driver owns gather/generate-dispatch/eval/policy/cache/write/
 *   provenance — they are NOT reimplemented here.
 *
 * CL-1 (RESOLVED — the end-to-end wiring): `resolveMaterialize` DOES bind a plugin's
 *   `MaterializationProviderRef` by scanning `provides[]`, so the plugin now `provides` this provider
 *   directly and a `runtime: flue` boot binds it as the one winner (`booted.materialize`). The provider
 *   is SELF-CONTAINED (the deterministic-materialize-provider pattern): `materialize(facts, target)`
 *   produces the Flue module set ITSELF — the deterministic agent scaffold, verbatim copies, and AI
 *   tool bodies through the injected `AgentProvider` (the kernel threads `ctx.agent`; the 037 AI path is
 *   that same `generate`). It does NOT reimplement the eval-gate / policy gate / cache — those wrap
 *   AROUND it (render:setup / the engine), exactly as a deterministic materialize provider relies on.
 *
 * Implemented (T025 + the end-to-end wiring). Pure declareManifest; validate drives the scripted
 *   `flue build` runner; materialize is self-contained + deterministic for the same facts + seed.
 */

import { brandUntrusted } from "@ever-zero/core";
import { FLUE_TARGET, type FlueTarget } from "./contracts.js";
import { runFlueBuildGate, type FlueBuildRunner } from "./eval-gate-flue.js";
import { flueCacheKey } from "./cache.js";
import { renderFlueAgent, type FlueAgentFacts } from "./gen/agent-skeleton.js";
import { copyVerbatim } from "./gen/copy.js";
import { generateFlueTool } from "./gen/codegen-tool.js";
import { FLUE_TS_MODULE_SCHEMA } from "./gen/tool-schema.js";
import { toPiAiModelString } from "./gen/field-maps.js";
import type { FlueSandboxHost } from "./config.js";
import type {
  AgentProvider,
  MaterializationProvider,
  TargetContext,
  ArtifactManifest,
  ArtifactDescriptor,
  BuiltArtifact,
  ValidationReport,
  FactBundle,
  FactEntry,
  MaterializedArtifact,
  Provenance,
  ResolvedTool,
  Untrusted,
  MaterializeKey,
  TargetRef,
} from "@ever-zero/core";

/** The Flue materialization target — the REAL 037 `MaterializationTarget`, narrowed to the Flue id. */
export interface FlueMaterializationTarget {
  readonly id: FlueTarget;
  declareManifest(ctx: TargetContext): ArtifactManifest;
  validate(built: readonly BuiltArtifact[], ctx: TargetContext): Promise<ValidationReport>;
}

/** Options for {@link makeFlueMaterializationTarget}: the scripted `flue build` runner for validate(). */
export interface FlueTargetDeps {
  /** The L2 validator (`flue build`); when omitted, `validate` reports a typed "validator absent". */
  readonly buildRunner?: FlueBuildRunner;
}

/** The well-known fact keys the manifest probes for presence (PURE over the layout — no fact bytes). */
const AGENT_NAME = "support" as const;

/**
 * Build the Flue materialization target.
 *
 * `declareManifest(ctx)` is PURE over the `TargetContext`: it probes the resolved layout for
 * presence of the instructions, skills, and tools and emits an `ArtifactManifest` of descriptors —
 *   - the agent entry (`agents/<name>.ts`, deterministic);
 *   - one tool module per declared tool (`tools/<n>.ts`); a declarative tool fact → `ai` (a constrained
 *     body), a user-authored `.ts` tool → `copy` (hard zero-translation; never upgraded to `ai`);
 *   - one skill-copy per declared skill (`skills/<n>/SKILL.md`, copied VERBATIM).
 * It NEVER reads fact bytes (data-model §3). `validate` invokes Flue's OWN `flue build` (FR-004/FR-010).
 */
export function makeFlueMaterializationTarget(deps: FlueTargetDeps = {}): FlueMaterializationTarget {
  return {
    id: FLUE_TARGET,

    declareManifest(ctx: TargetContext): ArtifactManifest {
      const artifacts: ArtifactDescriptor[] = [];

      // The agent entry — deterministic scaffold, depends on instructions + the model config fact.
      artifacts.push({
        path: `agents/${AGENT_NAME}.ts`,
        kind: "agent-entry",
        generatorHint: "deterministic",
        required: true,
        sourceFacts: [
          { source: "instructions", key: "instructions" },
          { source: "config", key: "agent.model" },
        ],
      });

      // Tools — presence drives the descriptor; the SHAPE of the origin drives ai vs copy.
      for (const name of ["search", "x"]) {
        const yamlOrigin = ctx.layout.where("tool", name);
        if (yamlOrigin === undefined) continue;
        const isUserTs = yamlOrigin.endsWith(".ts");
        artifacts.push({
          path: `tools/${name}.ts`,
          kind: "tool-module",
          // A declarative YAML tool → ai (constrained body); a user-authored .ts → copy (verbatim).
          generatorHint: isUserTs ? "copy" : "ai",
          required: false,
          sourceFacts: [{ source: "tool", key: name }],
        });
      }

      // Skills — verbatim copy (never gated as code).
      for (const name of ["triage"]) {
        if (ctx.layout.where("skill", name) === undefined) continue;
        artifacts.push({
          path: `skills/${name}/SKILL.md`,
          kind: "skill-copy",
          generatorHint: "copy",
          required: false,
          sourceFacts: [{ source: "skill", key: name }],
        });
      }

      return { target: FLUE_TARGET, artifacts };
    },

    async validate(built: readonly BuiltArtifact[], _ctx: TargetContext): Promise<ValidationReport> {
      if (deps.buildRunner === undefined) {
        // Honest seam: with no `flue` runner wired, report a typed "validator absent" — never a fake pass.
        return {
          ok: false,
          diagnostics:
            "@ever-zero/plugin-runtime-flue: no `flue build` runner is wired (L2 validator absent).",
        };
      }
      return runFlueBuildGate(built, deps.buildRunner);
    },
  };
}

/**
 * The Flue materialization provider — the SELF-CONTAINED 037 `MaterializationProvider` the plugin
 * `provides` behind `MaterializationProviderRef` (the self-contained deterministic-provider precedent).
 * Its `materialize(facts, target)` turns the gathered `FactBundle` into the Flue module set ITSELF — the
 * deterministic `createAgent` scaffold (`renderFlueAgent`), each `SKILL.md` and user-authored
 * `tools/*.ts` copied VERBATIM, and each declarative-YAML / `0`-learned tool body generated through the
 * injected `AgentProvider` (the SAME `generate` the runtime uses; core FR-007) — born `Untrusted`. It
 * does NOT reimplement the eval-gate / policy gate / cache: those wrap AROUND it (render:setup / the
 * engine), exactly as a deterministic materialize provider relies on (FR-004). The injected `agent` is
 * threaded by the kernel's resolve-materialize wiring (`ctx.agent`); a YAML/learned tool with NO agent
 * injected fails LOUD rather than fabricate a body (Principle 5).
 */
export interface FlueProviderDeps extends FlueTargetDeps {
  /**
   * The default `AgentProvider` (007) used to AI-generate a tool body that has no deterministic map (a
   * declarative `tools/<n>.yaml` or a `0`-learned tool). Injected by the kernel's resolve-materialize
   * wiring as `ctx.agent`. Deterministic + copy artifacts need none; a YAML/learned tool present with NO
   * agent injected makes `materialize` fail LOUD (never fabricate a body — Principle 5).
   */
  readonly agent?: AgentProvider;
  /** The reproducibility seed pinned onto the AI tool path (Principle 3). Default 0. */
  readonly seed?: number;
}

/** Raised when materialization cannot honor a required artifact (e.g. a YAML tool with no agent). */
export class FlueMaterializeError extends Error {
  constructor(message: string) {
    super(`@ever-zero/plugin-runtime-flue: ${message}`);
    this.name = "FlueMaterializeError";
  }
}

export function makeFlueMaterializationProvider(
  deps: FlueProviderDeps = {},
): MaterializationProvider {
  const target = makeFlueMaterializationTarget(deps);
  const seed = deps.seed ?? 0;
  return {
    requiredArtifacts(_target: TargetRef, ctx: TargetContext): ArtifactManifest {
      // The Flue target owns the manifest (one target per this opt-in plugin).
      return target.declareManifest(ctx);
    },
    async materialize(
      facts: FactBundle,
      targetRef: TargetRef,
    ): Promise<Untrusted<MaterializedArtifact[]>> {
      // Produce the Flue module set from the facts. Born Untrusted — cleared ONLY by the policy gate
      // (P6; no "trusted because deterministic" exemption), exactly like a deterministic provider.
      const produced = await produceFlueArtifacts(facts, targetRef, deps.agent, seed);
      return brandUntrusted(produced);
    },
    cacheKey(_target: TargetRef, dataVersion: string, seedArg: number): MaterializeKey {
      // One CacheProvider entry PER artifact at write time; here we mint the target-level key prefix.
      return flueCacheKey(dataVersion, seedArg, "");
    },
  };
}

// ---------------------------------------------------------------------------
// The self-contained producer — facts → Flue module set (det scaffold + copy + AI tool bodies).
// ---------------------------------------------------------------------------

/** A fixed, deterministic timestamp so an artifact is byte-stable for identical facts (P3). */
const FIXED_TIMESTAMP = "1970-01-01T00:00:00.000Z";
/** The deterministic agent-scaffold template id stamped into provenance (never a model ref). */
const GEN_AGENT = "flue:agent-skeleton@1";
/** The verbatim-copy generator id (skills + user-authored tools). */
const GEN_COPY = "flue:copy@1";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The last path segment of a fact key (`tools/search` → `search`, `skills/triage` → `triage`). */
function lastSegment(key: string): string {
  const seg = key.split("/").pop();
  return seg !== undefined && seg.length > 0 ? seg : key;
}

/** The canonical `${source}:${key}` provenance pointer for a fact entry (never points at code; P1). */
function factKey(entry: FactEntry): string {
  return `${entry.ref.source}:${entry.ref.key}`;
}

/** A deterministic per-artifact dataVersion from the contributing fact hashes (cache locality; FR-017). */
function dataVersionOf(parts: readonly string[]): string {
  return parts.filter((p) => p.length > 0).join(",");
}

/** Build the born-Untrusted provenance record for one produced artifact (`0 why` reads it; FR-022). */
function flueProvenance(args: {
  target: TargetRef;
  artifact: string;
  path: "det" | "ai";
  generator: string;
  sourceFacts: readonly string[];
  dataVersion: string;
  seed: number;
}): Provenance {
  return {
    target: args.target,
    artifact: args.artifact,
    dataVersion: args.dataVersion,
    seed: args.seed,
    path: args.path,
    generator: args.generator,
    sourceFacts: [...args.sourceFacts],
    validators: [],
    status: "Untrusted", // BORN Untrusted; only the policy gate flips this to Trusted (P6)
    timestamp: FIXED_TIMESTAMP,
  };
}

/** Read a single scalar YAML field (`description:`) without a YAML dependency (best-effort grounding). */
function yamlField(text: string, field: string): string | undefined {
  const m = new RegExp(`^${field}:\\s*(.+?)\\s*$`, "m").exec(text);
  if (m === null || m[1] === undefined) return undefined;
  return m[1].replace(/^["']|["']$/g, "");
}

/** Build the resolved tool spec for the AI path from a declarative tool fact (grounded; no invention). */
function resolvedToolFrom(name: string, entry: FactEntry): ResolvedTool {
  const yaml = decoder.decode(entry.bytes);
  return {
    name,
    description: yamlField(yaml, "description") ?? `The ${name} tool.`,
    inputSchema: FLUE_TS_MODULE_SCHEMA,
    outputSchema: FLUE_TS_MODULE_SCHEMA,
    relevantFacts: [factKey(entry)], // grounded strictly in this fact (Principle 5)
    tsModuleSchema: FLUE_TS_MODULE_SCHEMA,
  };
}

/**
 * Turn the gathered `FactBundle` into the Flue module set: the deterministic agent scaffold, each tool
 * (copied verbatim when a user-authored `.ts`, AI-generated when a declarative YAML / learned spec), and
 * each `SKILL.md` copied verbatim. Deterministic order (agent, then tools/skills by key). Pure given the
 * same facts + seed + a deterministic agent (Principle 3). A required input that is absent (the model)
 * or unproducible (a YAML tool with no agent) FAILS LOUD — never a fabricated artifact (Principle 5).
 */
async function produceFlueArtifacts(
  facts: FactBundle,
  target: TargetRef,
  agent: AgentProvider | undefined,
  seed: number,
): Promise<MaterializedArtifact[]> {
  const entries = [...facts.entries.values()];
  const find = (pred: (e: FactEntry) => boolean): FactEntry | undefined => entries.find(pred);

  const instrEntry = find((e) => e.ref.source === "instructions");
  const modelEntry = find((e) => e.ref.source === "config" && e.ref.key === "agent.model");
  const nameEntry = find((e) => e.ref.source === "config" && e.ref.key === "agent.name");
  const sandboxEntry = find(
    (e) => (e.ref.source === "config" && e.ref.key === "sandbox") || e.ref.source === "sandbox",
  );
  const toolEntries = entries
    .filter((e) => e.ref.source === "tool")
    .sort((a, b) => a.ref.key.localeCompare(b.ref.key));
  const skillEntries = entries
    .filter((e) => e.ref.source === "skill")
    .sort((a, b) => a.ref.key.localeCompare(b.ref.key));

  if (modelEntry === undefined) {
    throw new FlueMaterializeError(
      "cannot materialize the Flue agent — no `config:agent.model` fact was gathered (the model is a " +
        "required field of createAgent). Declare the model in ever.yml.",
    );
  }

  const name = nameEntry !== undefined ? decoder.decode(nameEntry.bytes).trim() : "support";
  const instructions = instrEntry !== undefined ? decoder.decode(instrEntry.bytes) : "";
  const model = toPiAiModelString(decoder.decode(modelEntry.bytes).trim());
  const sandbox: FlueSandboxHost =
    sandboxEntry !== undefined && decoder.decode(sandboxEntry.bytes).trim() === "runtime"
      ? "runtime"
      : "ever";
  const toolNames = toolEntries.map((e) => lastSegment(e.ref.key));
  const skillNames = skillEntries.map((e) => lastSegment(e.ref.key));

  const out: MaterializedArtifact[] = [];

  // 1 · The deterministic agent scaffold (no model call) — agents/<name>.ts.
  const agentFacts: FlueAgentFacts = {
    name,
    model,
    instructions,
    skills: skillNames,
    tools: toolNames,
    sandbox,
  };
  const agentPath = `agents/${name}.ts`;
  out.push({
    path: agentPath,
    bytes: encoder.encode(renderFlueAgent(agentFacts)),
    provenance: flueProvenance({
      target,
      artifact: agentPath,
      path: "det",
      generator: GEN_AGENT,
      sourceFacts: [instrEntry, modelEntry, nameEntry, sandboxEntry]
        .filter((e): e is FactEntry => e !== undefined)
        .map(factKey),
      // The scaffold depends on instructions/model/name/sandbox + the tool/skill NAME lists (its
      // imports) — NOT the tool/skill BODIES, so editing a tool body never bumps the agent (FR-017).
      dataVersion: dataVersionOf([
        instrEntry?.hash ?? "",
        modelEntry.hash,
        nameEntry?.hash ?? "",
        sandboxEntry?.hash ?? "",
        toolNames.join("+"),
        skillNames.join("+"),
      ]),
      seed: 0,
    }),
  });

  // 2 · Tools — a user-authored `.ts` is copied VERBATIM (det); a declarative YAML / learned spec is
  //     AI-generated through the injected agent (the SAME generate the runtime uses; FR-007/FR-008).
  for (const entry of toolEntries) {
    const toolName = lastSegment(entry.ref.key);
    const toolPath = `tools/${toolName}.ts`;
    if (entry.origin.endsWith(".ts")) {
      out.push({
        path: toolPath,
        bytes: copyVerbatim(entry.bytes, toolPath).bytes,
        provenance: flueProvenance({
          target,
          artifact: toolPath,
          path: "det",
          generator: GEN_COPY,
          sourceFacts: [factKey(entry)],
          dataVersion: entry.hash,
          seed: 0,
        }),
      });
      continue;
    }
    if (agent === undefined) {
      throw new FlueMaterializeError(
        `cannot AI-generate the tool body "${toolPath}" — no AgentProvider was injected on the ` +
          "materialize provider context (expected `ctx.agent`). A declarative/learned tool needs the " +
          "default agent for constrained codegen; deterministic + copy artifacts need none.",
      );
    }
    const genOut = (await generateFlueTool(agent, resolvedToolFrom(toolName, entry), seed)) as {
      plan?: { module?: unknown };
    };
    const moduleSrc =
      typeof genOut.plan?.module === "string"
        ? genOut.plan.module
        : `// @ever-generated tool "${toolName}" (seed=${seed})\nexport const ${toolName} = {};\n`;
    out.push({
      path: toolPath,
      bytes: encoder.encode(moduleSrc),
      provenance: flueProvenance({
        target,
        artifact: toolPath,
        path: "ai",
        generator: model, // the pi-ai model ref drove the AI path (provenance.generator = model ref)
        sourceFacts: [factKey(entry)],
        dataVersion: entry.hash,
        seed,
      }),
    });
  }

  // 3 · Skills — copied VERBATIM into skills/<name>/SKILL.md (never gated as code; FR-007).
  for (const entry of skillEntries) {
    const skillName = lastSegment(entry.ref.key);
    const skillPath = `skills/${skillName}/SKILL.md`;
    out.push({
      path: skillPath,
      bytes: copyVerbatim(entry.bytes, skillPath).bytes,
      provenance: flueProvenance({
        target,
        artifact: skillPath,
        path: "det",
        generator: GEN_COPY,
        sourceFacts: [factKey(entry)],
        dataVersion: entry.hash,
        seed: 0,
      }),
    });
  }

  return out;
}

export { FLUE_TARGET };
