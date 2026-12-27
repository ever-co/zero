/**
 * @ever-zero/export-claude-code — scripted, creds-free seam fakes (U3 / T012-T018).
 *
 * Role: every Phase-B suite drives the Claude Code adapter with NO live credentials/network/secrets.
 * These fakes SCRIPT the external seams the adapter consumes (they do NOT mock the adapter under
 * build):
 *   - `fixtureContext` / `fixtureLayout`: a `TargetContext`/`ResolvedLayoutView` over the local
 *     code-free fixture agent (presence/shape only — never fact bytes), mirroring the 037 minimal
 *     `ResolvedLayoutView` seam (036 ships the real resolver later).
 *   - `scriptedPolicyGate`: the consumed policy gate — only a pass clears the born-`Untrusted` brand
 *     (Principle 6). The adapter/templates NEVER clear it themselves.
 *   - `scriptedEngineHarness`: a stand-in for the resolved 037 `MaterializationProvider`. It RECORDS
 *     that the adapter delegated the six-step pipeline, runs the `copy` strategy VERBATIM (reading the
 *     fixture SKILL.md bytes) and the deterministic templates, asserts the AgentProvider is NEVER
 *     called for a `deterministic`/`copy` artifact, and births every artifact `Untrusted` until the
 *     policy gate clears it (NFR-004 — the adapter owns no engine).
 *   - `recordingAgentProvider`: a creds-free `AgentProvider` that RECORDS every call (so a suite can
 *     assert it was never called for the 1:1/copy elements).
 *   - `fixtureSkillBytes`: reads the verbatim SKILL.md bytes off disk (the copy oracle).
 *
 * FR/CON: FR-002, FR-003 (verbatim skills), FR-009, NFR-004; CLAUDE.md "Creds-free by design".
 */

import { readFileSync } from "node:fs";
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

/** Absolute path to the local code-free fixture agent root. */
export const FIXTURE_ROOT = join(here, "agent");

/** Read the verbatim bytes of the fixture's triage SKILL.md (the byte-for-byte copy oracle). */
export function fixtureSkillBytes(skill = "triage"): Uint8Array {
  return readFileSync(join(FIXTURE_ROOT, "skills", skill, "SKILL.md"));
}

/* ─────────────────────────────────────────── fixture layout + target context */

/** The fixture agent's recognized concept origins (which concept resolved where). */
const FIXTURE_ORIGINS: Readonly<Record<string, string>> = {
  "instructions:instructions": "instructions.md",
  "skill:triage": "skills/triage/SKILL.md",
  "config:config": "ever.yml",
  "config:model": "ever.yml",
};

/**
 * A `ResolvedLayoutView` over the fixture — presence/shape only (037 seam placeholder). It also
 * exposes the OPTIONAL `keys(source)` enumerator the richer 036 `ProjectLayout` provides (duck-typed):
 * the adapter uses it to enumerate recognized skills, and falls back to `where`-probing when absent.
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

/** A `TargetContext` over the fixture layout (model present; instructions/skills capabilities). */
export function fixtureContext(opts: {
  readonly layout?: ResolvedLayoutView;
  readonly model?: string;
  readonly capabilities?: readonly string[];
} = {}): TargetContext {
  return {
    layout: opts.layout ?? fixtureLayout(),
    config: { model: opts.model ?? "dev-model" },
    capabilities: new Set<string>(opts.capabilities ?? ["instructions", "skills"]),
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

/* ─────────────────────────────────────────── recording (creds-free) AgentProvider */

export interface RecordingAgentProvider {
  generate(input: { readonly descriptor: ArtifactDescriptor }): Promise<Untrusted<{ text: string }>>;
  readonly calls: ArtifactDescriptor[];
}

/** A deterministic, creds-free AgentProvider that RECORDS every call (no live model). */
export function recordingAgentProvider(): RecordingAgentProvider {
  const calls: ArtifactDescriptor[] = [];
  return {
    calls,
    async generate(input): Promise<Untrusted<{ text: string }>> {
      calls.push(input.descriptor);
      return brandUntrusted({ text: `// AI body for ${input.descriptor.path}\n` });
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
    opts: { readonly target: TargetRef; readonly seed: number; readonly commit: boolean },
  ): Promise<Untrusted<MaterializedArtifact[]>>;
}

function provenanceFor(
  descriptor: ArtifactDescriptor,
  target: TargetRef,
  seed: number,
  status: "Untrusted" | "Trusted",
): Provenance {
  return {
    target: String(target),
    artifact: descriptor.path,
    dataVersion: "fixed-dv",
    seed,
    path: descriptor.generatorHint === "ai" ? "ai" : "det",
    generator: descriptor.generatorHint === "copy" ? "copy" : "template:claude-code",
    sourceFacts: descriptor.sourceFacts.map((r) => `${r.source}:${r.key}`),
    validators: [{ kind: "typecheck", tool: "tsc", ok: true }],
    status,
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

/**
 * Build the scripted 037-engine harness. It RUNS the per-descriptor strategy 037 would route from the
 * `generatorHint`: `copy` reads the verbatim fixture bytes (the AgentProvider is NEVER called for a
 * `copy`/`deterministic` artifact); `ai` calls the recording provider. Every artifact is born
 * `Untrusted` and only the scripted policy gate flips its provenance to `Trusted` (NFR-004, P6).
 */
export function scriptedEngineHarness(
  policyGate: ScriptedPolicyGate = scriptedPolicyGate(),
  agentProvider: RecordingAgentProvider = recordingAgentProvider(),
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
      log.steps.push("manifest", "gather");
      const out: MaterializedArtifact[] = [];
      for (const descriptor of descriptors) {
        log.steps.push("generate");
        log.cacheProbes.push(descriptor.path);
        let bytes: Uint8Array;
        if (descriptor.generatorHint === "copy") {
          log.strategies.push({ path: descriptor.path, strategy: "copy" });
          // 037 copySkill: VERBATIM bytes off disk, zero translation (the skill basename keys it).
          const skill = descriptor.path.replace(/\/SKILL\.md$/, "").split("/").pop() ?? "triage";
          bytes = fixtureSkillBytes(skill);
        } else if (descriptor.generatorHint === "ai") {
          log.strategies.push({ path: descriptor.path, strategy: "ai" });
          const body = await agentProvider.generate({ descriptor });
          bytes = encoder.encode((body as unknown as { text: string }).text);
        } else {
          log.strategies.push({ path: descriptor.path, strategy: "deterministic" });
          bytes = encoder.encode(`# ${descriptor.path}\n`);
        }
        const born: MaterializedArtifact = {
          path: descriptor.path,
          bytes,
          provenance: provenanceFor(descriptor, opts.target, opts.seed, "Untrusted"),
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
