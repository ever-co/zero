/**
 * @ever-zero/export-crewai — scripted, creds-free seam fakes (U4 / T019-T024).
 *
 * Role: every Phase-B suite drives the CrewAI adapter with NO live credentials/network/
 * secrets. These fakes SCRIPT the external seams the adapter consumes (they do NOT mock the adapter
 * under build):
 *   - `fixtureContext` / `fixtureLayout`: a `TargetContext`/`ResolvedLayoutView` over the local
 *     code-shape fixture agent (presence/shape only — never fact bytes), mirroring the 037 minimal
 *     `ResolvedLayoutView` seam, plus the duck-typed `keys(source)` enumerator the richer 036 view
 *     provides (the adapter uses it to enumerate non-1:1 tools).
 *   - `scriptedPolicyGate`: the consumed policy gate — only a pass clears the born-`Untrusted` brand
 *     (Principle 6). The adapter/templates NEVER clear it themselves.
 *   - `scriptedEngineHarness`: a stand-in for the resolved 037 `MaterializationProvider`. It RECORDS
 *     the six-step delegation, renders the `deterministic` CrewAI Python templates (the artifact
 *     LANGUAGE is Python — the adapter is TypeScript), routes `ai` tool bodies through the offline
 *     `AgentProvider` (pinned by `(target, dataVersion, seed)`), asserts the AgentProvider is NEVER
 *     called for a `deterministic`/`copy` artifact, and births every artifact `Untrusted` until the
 *     policy gate clears it (NFR-004 — the adapter owns no engine).
 *   - `offlineAgentProvider`: a creds-free, DETERMINISTIC `AgentProvider` whose body is a pure
 *     function of `(target, dataVersion, seed, path)` — reproducible offline (no live model), and it
 *     RECORDS every call so a suite can assert it was never called for the 1:1 elements.
 *
 * The deterministic Python template is a creds-free stand-in for 037's `generateDeterministic`: it is
 * the SAME engine 037 runs for a 1:1 element — the adapter ships no template/render engine of its own.
 *
 * FR/CON: FR-002, FR-005 (deterministic 1:1 as Python text), FR-006 (non-1:1 tools via the AI path),
 *   FR-009, NFR-003 (byte-stable / reproducible), NFR-004; CLAUDE.md "Creds-free by design".
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { brandUntrusted, type Untrusted } from "@ever-zero/core";
import type {
  ArtifactDescriptor,
  BuiltArtifact,
  FactSource,
  MaterializedArtifact,
  Provenance,
  ResolvedLayoutView,
  TargetContext,
  TargetRef,
} from "@ever-zero/core";

const here = dirname(fileURLToPath(import.meta.url));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Absolute path to the local code-shape fixture agent root. */
export const FIXTURE_ROOT = join(here, "agent");

/* ─────────────────────────────────────────── fixture layout + target context */

/** The fixture agent's recognized concept origins (which concept resolved where). */
const FIXTURE_ORIGINS: Readonly<Record<string, string>> = {
  "instructions:instructions": "instructions.md",
  "tool:search": "tools/search.yaml",
  "config:config": "ever.yml",
  "config:model": "ever.yml",
};

/**
 * A `ResolvedLayoutView` over the fixture — presence/shape only (037 seam placeholder). It also
 * exposes the OPTIONAL `keys(source)` enumerator the richer 036 `ProjectLayout` provides (duck-typed):
 * the adapter uses it to enumerate recognized tools, and falls back to `where`-probing when absent.
 */
export function fixtureLayout(
  overrides: Readonly<Record<string, string>> = {},
): ResolvedLayoutView & { keys(source: FactSource): readonly string[] } {
  const origins = { ...FIXTURE_ORIGINS, ...overrides };
  return {
    where(source: FactSource, key: string): string | undefined {
      return origins[`${source}:${key}`];
    },
    keys(source: FactSource): readonly string[] {
      const prefix = `${source}:`;
      return Object.keys(origins)
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length));
    },
  };
}

/** A `TargetContext` over the fixture layout (model present; instructions/tools capabilities). */
export function fixtureContext(opts: {
  readonly layout?: ResolvedLayoutView;
  readonly model?: string;
  readonly capabilities?: readonly string[];
} = {}): TargetContext {
  return {
    layout: opts.layout ?? fixtureLayout(),
    config: { model: opts.model ?? "dev-model" },
    capabilities: new Set<string>(opts.capabilities ?? ["instructions", "tools"]),
  };
}

/* ─────────────────────────────────────────── policy gate (clears the Untrusted brand) */

export interface ScriptedPolicyGate {
  gate(artifact: BuiltArtifact): Promise<{ readonly allow: boolean }>;
  readonly seen: BuiltArtifact[];
}

/** An always-allow policy gate that records what it cleared (pass `{ deny: true }` to deny all). */
export function scriptedPolicyGate(opts: { readonly deny?: boolean } = {}): ScriptedPolicyGate {
  const seen: BuiltArtifact[] = [];
  return {
    seen,
    async gate(artifact: BuiltArtifact): Promise<{ readonly allow: boolean }> {
      seen.push(artifact);
      return { allow: opts.deny !== true };
    },
  };
}

/* ─────────────────────────────────────────── offline (creds-free) AgentProvider */

export interface OfflineAgentProvider {
  generate(input: {
    readonly descriptor: ArtifactDescriptor;
    readonly target: TargetRef;
    readonly dataVersion: string;
    readonly seed: number;
  }): Promise<Untrusted<{ text: string }>>;
  readonly calls: ArtifactDescriptor[];
}

/**
 * A DETERMINISTIC, creds-free AgentProvider: the body is a pure function of
 * `(target, dataVersion, seed, path)` — reproducible offline, no live model — and it RECORDS every
 * call so a suite can assert it was never called for a 1:1/copy element. The CrewAI code shape is
 * Python, so the generated tool body is Python text.
 */
export function offlineAgentProvider(): OfflineAgentProvider {
  const calls: ArtifactDescriptor[] = [];
  return {
    calls,
    async generate(input): Promise<Untrusted<{ text: string }>> {
      calls.push(input.descriptor);
      const tool = input.descriptor.path.replace(/\.py$/, "").split("/").pop() ?? "tool";
      const text =
        `# generated tool body (offline, deterministic)\n` +
        `# pinned by target=${String(input.target)} dataVersion=${input.dataVersion} seed=${input.seed}\n` +
        `from crewai.tools import tool\n\n` +
        `@tool("${tool}")\n` +
        `def ${tool}(query: str) -> list[str]:\n` +
        `    """Generated from the recognized tool contract."""\n` +
        `    raise NotImplementedError\n`;
      return brandUntrusted({ text });
    },
  };
}

/* ─────────────────────────────────────────── scripted 037 engine harness (delegation recorder) */

export interface EngineCallLog {
  readonly steps: string[];
  readonly cacheProbes: string[];
  readonly committed: string[];
  readonly gated: BuiltArtifact[];
  readonly strategies: Array<{ readonly path: string; readonly strategy: string }>;
}

export interface ScriptedEngineHarness {
  readonly log: EngineCallLog;
  run(
    descriptors: readonly ArtifactDescriptor[],
    opts: {
      readonly target: TargetRef;
      readonly seed: number;
      readonly commit: boolean;
      readonly dataVersion?: string;
    },
  ): Promise<Untrusted<MaterializedArtifact[]>>;
}

function provenanceFor(
  descriptor: ArtifactDescriptor,
  target: TargetRef,
  seed: number,
  dataVersion: string,
  status: "Untrusted" | "Trusted",
): Provenance {
  return {
    target: String(target),
    artifact: descriptor.path,
    dataVersion,
    seed,
    path: descriptor.generatorHint === "ai" ? "ai" : "det",
    generator: descriptor.generatorHint === "copy" ? "copy" : "template:crewai",
    sourceFacts: descriptor.sourceFacts.map((r) => `${r.source}:${r.key}`),
    validators: [{ kind: "typecheck", tool: "pyright", ok: true }],
    status,
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

/**
 * Render the DETERMINISTIC CrewAI Python for a 1:1 element — a creds-free stand-in for 037's
 * `generateDeterministic`. The artifact LANGUAGE is Python (the adapter stays TypeScript). The output
 * is a pure function of the descriptor (byte-stable across runs; no model call).
 */
function renderDeterministicPython(descriptor: ArtifactDescriptor): string {
  if (descriptor.kind === "agent-entry") {
    return (
      `# CrewAI entry (deterministic 1:1; no model call)\n` +
      `from crewai import Agent, Crew\n\n` +
      `agent = Agent(\n` +
      `    role="agent",\n` +
      `    backstory=open("instructions.md").read(),\n` +
      `)\n` +
      `crew = Crew(agents=[agent])\n`
    );
  }
  // framework-prompt / instructions deterministic 1:1
  return `# ${descriptor.path} (deterministic 1:1 from facts)\n`;
}

/**
 * Build the scripted 037-engine harness. It RUNS the per-descriptor strategy 037 would route from the
 * `generatorHint`: `deterministic` renders the Python template (the AgentProvider is NEVER called);
 * `ai` calls the offline provider (Python tool body); every artifact is born `Untrusted` and only the
 * scripted policy gate flips its provenance to `Trusted` (NFR-004, P6).
 */
export function scriptedEngineHarness(
  policyGate: ScriptedPolicyGate = scriptedPolicyGate(),
  agentProvider: OfflineAgentProvider = offlineAgentProvider(),
): ScriptedEngineHarness {
  const log: EngineCallLog = {
    steps: [],
    cacheProbes: [],
    committed: [],
    gated: [],
    strategies: [],
  };
  return {
    log,
    async run(descriptors, opts): Promise<Untrusted<MaterializedArtifact[]>> {
      const dataVersion = opts.dataVersion ?? "fixed-dv";
      log.steps.push("manifest", "gather");
      const out: MaterializedArtifact[] = [];
      for (const descriptor of descriptors) {
        log.steps.push("generate");
        log.cacheProbes.push(descriptor.path);
        let bytes: Uint8Array;
        if (descriptor.generatorHint === "ai") {
          log.strategies.push({ path: descriptor.path, strategy: "ai" });
          const body = await agentProvider.generate({
            descriptor,
            target: opts.target,
            dataVersion,
            seed: opts.seed,
          });
          bytes = encoder.encode((body as unknown as { text: string }).text);
        } else if (descriptor.generatorHint === "copy") {
          log.strategies.push({ path: descriptor.path, strategy: "copy" });
          bytes = encoder.encode(`# verbatim copy ${descriptor.path}\n`);
        } else {
          log.strategies.push({ path: descriptor.path, strategy: "deterministic" });
          bytes = encoder.encode(renderDeterministicPython(descriptor));
        }
        const born: MaterializedArtifact = {
          path: descriptor.path,
          bytes,
          provenance: provenanceFor(descriptor, opts.target, opts.seed, dataVersion, "Untrusted"),
        };
        log.steps.push("eval-gate");
        const decision = await policyGate.gate({ descriptor, bytes });
        log.steps.push("policy-gate");
        if (!decision.allow) {
          throw new Error(`scripted engine: policy DENIED ${descriptor.path}`);
        }
        log.gated.push({ descriptor, bytes });
        const cleared: MaterializedArtifact = {
          ...born,
          provenance: { ...born.provenance, status: "Trusted" },
        };
        if (opts.commit) {
          log.steps.push("commit");
          log.committed.push(descriptor.path);
        }
        log.steps.push("write", "provenance");
        out.push(cleared);
      }
      return brandUntrusted(out);
    },
  };
}

/** Decode bytes to text (test convenience). */
export function text(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}
