/**
 * @ever-zero/export-core — scripted seam fakes (T005). CREDS-FREE / offline-deterministic.
 *
 * Role: every Phase B suite drives an adapter with NO live credentials/network/secrets. These fakes
 * SCRIPT the external seams export-core consumes — they do NOT mock the seam under build:
 *   - `ScriptedEngineHarness`: a stand-in for the resolved 037 `MaterializationProvider` engine. It
 *     RECORDS that the adapter delegated the pipeline (manifest/gather/generate/cache/eval/commit)
 *     and asserts every returned artifact rides out `Untrusted` until the scripted policy gate clears
 *     it (NFR-004 — the adapter owns no engine).
 *   - `offlineAgentProvider`: a deterministic, creds-free `AgentProvider` returning a schema-valid DEV
 *     plan for the AI path (no live model).
 *   - `scriptedPolicyGate`: the consumed policy gate — only a pass clears the `Untrusted` brand.
 *   - `fixtureLayout` / `fixtureContext`: a `ProjectLayout`/`TargetContext` resolver over the fixture.
 *   - `presentRuntimeValidator` / `absentRuntimeValidator`: the L2 validator, present-and-absent.
 *   - `emitSpy`: a byte-emission spy (the host writes to disk).
 *   - `scriptedCliResolution`: a stand-in for the unlanded 042 `0 export`/registry resolution.
 *
 * FR/CON: FR-002, NFR-004, CON-002 (042 not landed → scripted fake). CLAUDE.md "Creds-free by design".
 */

import { brandUntrusted, type Untrusted } from "@ever-zero/core";
import type {
  AgentProvider,
  ArtifactDescriptor,
  BuiltArtifact,
  FactSource,
  MaterializedArtifact,
  Provenance,
  ResolvedLayoutView,
  TargetContext,
  TargetRef,
} from "@ever-zero/core";

const encoder = new TextEncoder();

/* ─────────────────────────────────────────── policy gate (clears the Untrusted brand) */

export interface ScriptedPolicyDecision {
  readonly allow: boolean;
  readonly reason?: string;
}

export interface ScriptedPolicyGate {
  gate(artifact: BuiltArtifact): Promise<ScriptedPolicyDecision>;
  readonly seen: BuiltArtifact[];
}

/** An always-allow policy gate that records what it cleared. Pass `{ deny: true }` to deny all. */
export function scriptedPolicyGate(opts: { readonly deny?: boolean } = {}): ScriptedPolicyGate {
  const seen: BuiltArtifact[] = [];
  return {
    seen,
    async gate(artifact: BuiltArtifact): Promise<ScriptedPolicyDecision> {
      seen.push(artifact);
      return opts.deny === true ? { allow: false, reason: "scripted-deny" } : { allow: true };
    },
  };
}

/* ─────────────────────────────────────────── offline deterministic AgentProvider (AI path) */

/** A creds-free, deterministic `AgentProvider` that returns a schema-valid DEV plan (no live model). */
export function offlineAgentProvider(): AgentProvider {
  return {
    name: "offline-dev",
    async generate() {
      // Born Untrusted (the AI path output is hostile until the gate clears it).
      return brandUntrusted({
        plan: "// DEV plan — deterministic offline AgentProvider stub\nexport default {};\n",
        text: "// DEV plan — deterministic offline AgentProvider stub\nexport default {};\n",
      }) as unknown as ReturnType<AgentProvider["generate"]> extends Promise<infer R> ? R : never;
    },
  } as unknown as AgentProvider;
}

/* ─────────────────────────────────────────── fixture layout + target context */

/** The fixture agent's resolved concept origins (which concept resolved where). */
const FIXTURE_ORIGINS: Readonly<Record<string, string>> = {
  "instructions:instructions": "instructions.md",
  "tool:search": "tools/search.yaml",
  "skill:triage": "skills/triage/SKILL.md",
  "subagent:researcher": "subagents/researcher.md",
  "schedule:nightly": "schedules/nightly.yaml",
  "sandbox:sandbox": "ever.yml",
  "config:config": "ever.yml",
};

/** A `ResolvedLayoutView` over the fixture — presence/shape only, never fact bytes (036 placeholder). */
export function fixtureLayout(
  overrides: Readonly<Record<string, string>> = {},
): ResolvedLayoutView {
  const origins = { ...FIXTURE_ORIGINS, ...overrides };
  return {
    where(source: FactSource, key: string): string | undefined {
      return origins[`${source}:${key}`];
    },
  };
}

/** A `TargetContext` over the fixture layout with a model + the requested capabilities present. */
export function fixtureContext(opts: {
  readonly layout?: ResolvedLayoutView;
  readonly model?: string;
  readonly sandbox?: string;
  readonly capabilities?: readonly string[];
} = {}): TargetContext {
  return {
    layout: opts.layout ?? fixtureLayout(),
    config: {
      ...(opts.model !== undefined ? { model: opts.model } : { model: "dev-model" }),
      ...(opts.sandbox !== undefined ? { sandbox: opts.sandbox } : {}),
    },
    capabilities: new Set<string>(opts.capabilities ?? ["instructions", "tools", "skills"]),
  };
}

/* ─────────────────────────────────────────── L2 runtime validators (present + absent) */

export interface ScriptedValidationReport {
  readonly ok: boolean;
  readonly diagnostics: string;
}

export interface ScriptedRuntimeValidator {
  validate(built: readonly BuiltArtifact[]): Promise<ScriptedValidationReport>;
  readonly calls: number;
}

/** A present L2 validator (records that it ran) — returns ok. */
export function presentRuntimeValidator(ok = true): ScriptedRuntimeValidator {
  const state = { calls: 0 };
  return {
    get calls() {
      return state.calls;
    },
    async validate(): Promise<ScriptedValidationReport> {
      state.calls += 1;
      return { ok, diagnostics: ok ? "" : "scripted-validator-fail" };
    },
  };
}

/** The absent L2 validator — `undefined` (no own validator; L1 + policy gate still apply). */
export const absentRuntimeValidator: undefined = undefined;

/* ─────────────────────────────────────────── emit spy (host byte writer) */

export interface EmitSpy {
  (path: string, bytes: Uint8Array): void;
  readonly writes: Array<{ readonly path: string; readonly bytes: Uint8Array }>;
}

/** A byte-emission spy recording every (path, bytes) the host was asked to write. */
export function emitSpy(): EmitSpy {
  const writes: Array<{ path: string; bytes: Uint8Array }> = [];
  const fn = ((path: string, bytes: Uint8Array) => {
    writes.push({ path, bytes });
  }) as EmitSpy;
  Object.defineProperty(fn, "writes", { value: writes, enumerable: true });
  return fn;
}

/* ─────────────────────────────────────────── scripted 037 engine harness (delegation recorder) */

/** Records each pipeline step the engine ran on the adapter's behalf (proves delegation, NFR-004). */
export interface EngineCallLog {
  readonly steps: string[];
  readonly cacheProbes: string[];
  readonly committed: string[];
  readonly gated: BuiltArtifact[];
}

export interface ScriptedEngineHarness {
  readonly log: EngineCallLog;
  /**
   * Stand in for 037's `materialize(...)` driver: run manifest → gather → generate → cache →
   * eval-gate → policy-gate → write, recording each step. Every produced artifact is BORN
   * `Untrusted` and only the scripted policy gate flips its provenance to `Trusted`.
   */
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
    generator: descriptor.generatorHint === "copy" ? "copy" : "template:fixture",
    sourceFacts: descriptor.sourceFacts.map((r) => `${r.source}:${r.key}`),
    validators: [{ kind: "typecheck", tool: "tsc", ok: true }],
    status,
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

/** Build the scripted 037-engine harness used to assert the adapter DELEGATES (owns no engine). */
export function scriptedEngineHarness(
  policyGate: ScriptedPolicyGate = scriptedPolicyGate(),
): ScriptedEngineHarness {
  const log: EngineCallLog = { steps: [], cacheProbes: [], committed: [], gated: [] };
  return {
    log,
    async run(descriptors, opts): Promise<Untrusted<MaterializedArtifact[]>> {
      log.steps.push("manifest", "gather");
      const out: MaterializedArtifact[] = [];
      for (const descriptor of descriptors) {
        log.steps.push("generate");
        log.cacheProbes.push(descriptor.path);
        const bytes = encoder.encode(`// ${descriptor.path}\n`);
        // Born Untrusted.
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
      // The set rides out branded Untrusted (the brand is compile-time; provenance is Trusted).
      return brandUntrusted(out);
    },
  };
}

/* ─────────────────────────────────────────── scripted 042 `0 export` / registry resolution fake */

export interface ScriptedCliResolution {
  /** Resolve a target token to a registered adapter id, or a typed unrecognized result. */
  resolve(token: string): { readonly ok: true; readonly target: string } | { readonly ok: false };
  readonly resolved: string[];
}

/** Stand in for the unlanded 042 `0 export <target>` / kernel registry resolution (CON-002). */
export function scriptedCliResolution(known: readonly string[]): ScriptedCliResolution {
  const resolved: string[] = [];
  const set = new Set(known);
  return {
    resolved,
    resolve(token: string) {
      resolved.push(token);
      return set.has(token) ? { ok: true, target: token } : { ok: false };
    },
  };
}
