/**
 * Shared scripted-seam test fakes for the 037 materialization engine (T005).
 * @ever-zero/runtime · packages/runtime/test/fixtures/materialize-fakes.ts
 *
 * Role: drive the GENERATE half of the materialize engine with NO live credentials / network — every
 * external seam the engine CONSUMES is a small in-process, scripted fake (the engine under build is
 * NEVER mocked, only the seams it consumes). Provides: a scripted `GroundingProvider`, a minimal
 * cache port (`get`/`set`), an OFFLINE/deterministic `AgentProvider` (schema-valid DEV plan, creds-
 * free, with a call SPY so a det/copy test can assert the model was NEVER called), a scripted
 * `PolicyGate`, a `ProjectLayout` (`ResolvedLayoutView`) resolver, a per-target `RuntimeValidator`, a
 * fake `MaterializationTarget` (`declareManifest` + `validate`), a default fact-set + an
 * `ArtifactDescriptor` factory, and an emit spy.
 *
 * FR/CON: CLAUDE.md "creds-free by design"; FR-005 (the engine drives the scripted seams); CON-001 /
 *   NFR-007 (no vendor — the fakes import ONLY the @ever-zero/core seam interfaces + node:crypto).
 */

import { createHash } from "node:crypto";
import type {
  AgentProvider,
  GenOpts,
  Prompt,
  Output,
  Delta,
  GroundingProvider,
  SourceRef,
  Json,
  ArtifactDescriptor,
  ArtifactKind,
  ArtifactManifest,
  FactBundle,
  FactEntry,
  FactRef,
  FactSource,
  GeneratorHint,
  MaterializationTarget,
  MaterializedArtifact,
  BuiltArtifact,
  ResolvedLayoutView,
  TargetContext,
  ValidationReport,
} from "@ever-zero/core";
import { makeOutput, makeSourceRef } from "@ever-zero/core";

// ---------------------------------------------------------------------------
// Fact helpers — a normalized FactEntry + the default fact-set (creds-free, offline).
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

/** Normalize raw text the way the engine does before hashing: CRLF→LF, trailing whitespace trimmed. */
export function normalizeText(raw: string): Uint8Array {
  const lf = raw.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  return enc.encode(lf);
}

/** sha256 hex of bytes — the unit of `dataVersion`. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The `${source}:${key}` bundle key for a {@link FactRef}. */
export function bundleKey(ref: FactRef): string {
  return `${ref.source}:${ref.key}`;
}

/** Build one normalized, hashed {@link FactEntry} from raw text. */
export function makeFactEntry(source: FactSource, key: string, raw: string, origin = `fixture:${source}:${key}`): FactEntry {
  const ref: FactRef = { source, key };
  const bytes = normalizeText(raw);
  return { ref, bytes, hash: sha256Hex(bytes), origin };
}

/** Assemble a {@link FactBundle} from a list of entries (keyed by `${source}:${key}`). */
export function makeBundle(entries: readonly FactEntry[]): FactBundle {
  const map = new Map<string, FactEntry>();
  for (const e of entries) map.set(bundleKey(e.ref), e);
  return { entries: map };
}

/**
 * The default creds-free fact-set: a model/config fact, an instructions fact, a sandbox choice, a
 * verbatim SKILL.md, and a declarative tool YAML with NO body (the AI-path source). Every test can
 * start from this and override one entry to exercise locality.
 */
export function defaultFacts(): FactBundle {
  return makeBundle([
    makeFactEntry("config", "agent.model", "gpt-offline-dev"),
    makeFactEntry("instructions", "identity", "You are a triage assistant. Be terse."),
    makeFactEntry("sandbox", "sandbox", "node:vm"),
    makeFactEntry("schedule", "nightly", "cron: 0 0 * * *"),
    makeFactEntry(
      "skill",
      "triage",
      "---\nname: triage\n---\n# Triage\nSort the inbox by urgency.\n",
    ),
    makeFactEntry(
      "tool",
      "tools/search",
      "name: search\ndescription: search the web\ninput: { q: string }\noutput: { hits: string[] }\n",
    ),
  ]);
}

// ---------------------------------------------------------------------------
// ArtifactDescriptor factory — the work-list unit, with sensible per-kind defaults.
// ---------------------------------------------------------------------------

const DEFAULT_HINT: Record<ArtifactKind, GeneratorHint> = {
  "agent-entry": "deterministic",
  "tool-module": "ai",
  "channel-module": "deterministic",
  "connection-module": "ai",
  "schedule-module": "deterministic",
  "sandbox-module": "deterministic",
  instructions: "deterministic",
  "skill-copy": "copy",
  "route-handler": "deterministic",
  "framework-prompt": "deterministic",
};

/** Build an {@link ArtifactDescriptor} with per-kind hint defaults; override anything via `over`. */
export function makeDescriptor(
  kind: ArtifactKind,
  path: string,
  sourceFacts: readonly FactRef[],
  over: Partial<ArtifactDescriptor> = {},
): ArtifactDescriptor {
  return {
    path,
    kind,
    generatorHint: over.generatorHint ?? DEFAULT_HINT[kind],
    required: over.required ?? true,
    sourceFacts,
    ...(over.dataVersion !== undefined ? { dataVersion: over.dataVersion } : {}),
  };
}

/** A tool descriptor whose source YAML carries NO concrete impl body → the AI path. */
export function aiToolDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("tool-module", "tools/search.ts", [{ source: "tool", key: "tools/search" }], over);
}

/** A skill descriptor (verbatim copy — never AI). */
export function skillDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("skill-copy", "skills/triage/SKILL.md", [{ source: "skill", key: "triage" }], over);
}

/** An instructions descriptor (1:1 deterministic map). */
export function instructionsDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("instructions", "instructions.txt", [{ source: "instructions", key: "identity" }], over);
}

/** A sandbox-module descriptor (1:1 deterministic map). */
export function sandboxDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("sandbox-module", "sandbox.ts", [{ source: "sandbox", key: "sandbox" }], over);
}

/** An export-adapter (framework-prompt) descriptor — deterministic/copy only, NEVER ai. */
export function exportDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("framework-prompt", "export/agent.md", [{ source: "instructions", key: "identity" }], over);
}

/** A tool descriptor that DOES carry a concrete impl fact → the deterministic path. */
export function concreteToolDescriptor(over: Partial<ArtifactDescriptor> = {}): ArtifactDescriptor {
  return makeDescriptor("tool-module", "tools/echo.ts", [{ source: "tool", key: "tools/echo" }], over);
}

// ---------------------------------------------------------------------------
// Scripted GroundingProvider — returns canned SourceRefs (the AI-path grounding).
// ---------------------------------------------------------------------------

export interface FakeGroundingOptions {
  /** The source refs every `retrieve` returns; defaults to one canned ref. */
  refs?: SourceRef[];
  /** A spy incremented per `retrieve` call. */
  onRetrieve?: (query: string) => void;
}

/** A scripted, offline {@link GroundingProvider} — no vector DB, no network. */
export function makeFakeGrounding(opts: FakeGroundingOptions = {}): GroundingProvider {
  const refs = opts.refs ?? [makeSourceRef({ id: "tools/search.yaml", uri: "datarepo:tools/search.yaml" })];
  return {
    async retrieve(query: string, _filters?: Json): Promise<SourceRef[]> {
      opts.onRetrieve?.(query);
      return refs;
    },
  };
}

// ---------------------------------------------------------------------------
// OFFLINE/deterministic AgentProvider — schema-valid DEV plan; a call SPY.
// ---------------------------------------------------------------------------

export interface FakeAgentOptions {
  /** A spy incremented every time `generate`/`stream` is invoked (the model-call lever). */
  onCall?: (which: "generate" | "stream", opts?: GenOpts) => void;
  /**
   * Override the synthesized module SOURCE. Defaults to a deterministic, seed-stamped TS module so
   * the AI path is reproducible by `(seed)`. The plan node carries this as `props.source`.
   */
  source?: (seed: number | undefined, prompt: Prompt) => string;
}

/** A pass-through, no-op Standard Schema (validates anything) for the offline plan. */
const PASSTHROUGH_SCHEMA = {
  "~standard": {
    version: 1 as const,
    vendor: "fixture",
    validate: (value: unknown) => ({ value }),
  },
};

/**
 * The OFFLINE/deterministic {@link AgentProvider}: it NEVER calls a model — it synthesizes a schema-
 * valid DEV `Output` whose `plan.props.source` is a deterministic, seed-pinned TS module string. The
 * `onCall` spy is the hard assertion lever for "the deterministic / copy paths NEVER call the agent".
 */
export function makeFakeAgent(opts: FakeAgentOptions = {}): AgentProvider {
  const synth =
    opts.source ??
    ((seed: number | undefined, prompt: Prompt): string => {
      const intent = typeof prompt === "string" ? prompt : JSON.stringify((prompt as { intent?: unknown }).intent ?? "");
      const tag = seed === undefined ? "" : `#${seed}`;
      // Deterministic + seed-pinned: same (prompt, seed) → byte-identical module.
      return `// @offline-generated${tag}\nexport default function tool(input) {\n  return { ok: true, intent: ${JSON.stringify(intent)} };\n}\n`;
    });

  function planFor(p: Prompt, o?: GenOpts): Output {
    const source = synth(o?.seed, p);
    return makeOutput({
      plan: { type: "module", props: { source, offline: true, seed: o?.seed }, children: [] },
      schema: PASSTHROUGH_SCHEMA,
    });
  }

  return {
    async generate(p: Prompt, o?: GenOpts): Promise<Output> {
      opts.onCall?.("generate", o);
      return planFor(p, o);
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      opts.onCall?.("stream", o);
      const out = planFor(p, o);
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
          yield { kind: "final", output: out };
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Minimal cache port — get/set by string key over the gated materialize entry.
// ---------------------------------------------------------------------------

/** The value stored per cache entry: an already-gated materialize artifact (bytes + provenance). */
export interface CacheEntry {
  readonly artifact: MaterializedArtifact;
}

/** The minimal cache port the engine depends on (get/set by string key). A CacheProvider adapts to it. */
export interface MaterializeCachePort {
  get(key: string): Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export interface FakeCacheOptions {
  onGet?: (key: string) => void;
  onSet?: (key: string) => void;
}

/** A scripted in-memory cache port + the backing map (so a test can pre-seed a hit). */
export function makeFakeCache(opts: FakeCacheOptions = {}): MaterializeCachePort & { readonly store: Map<string, CacheEntry> } {
  const store = new Map<string, CacheEntry>();
  return {
    store,
    async get(key: string): Promise<CacheEntry | undefined> {
      opts.onGet?.(key);
      return store.get(key);
    },
    async set(key: string, entry: CacheEntry): Promise<void> {
      opts.onSet?.(key);
      store.set(key, entry);
    },
  };
}

// ---------------------------------------------------------------------------
// Scripted PolicyGate — clears (or denies) the Untrusted brand (the gate that clears).
// ---------------------------------------------------------------------------

export interface FakePolicyGateDecision {
  readonly allow: boolean;
  readonly reason?: string;
}

/** A scripted policy gate: a plain `gate(bytes) → {allow, reason?}` the engine consults to clear the brand. */
export interface FakePolicyGate {
  gate(artifact: BuiltArtifact): Promise<FakePolicyGateDecision>;
}

/** A scripted {@link FakePolicyGate}; defaults to ALLOW-ALL, or scripts a deny. */
export function makeFakePolicyGate(decision: FakePolicyGateDecision = { allow: true }): FakePolicyGate {
  return {
    async gate(): Promise<FakePolicyGateDecision> {
      return decision;
    },
  };
}

// ---------------------------------------------------------------------------
// ProjectLayout resolver — the minimal ResolvedLayoutView (036 placeholder).
// ---------------------------------------------------------------------------

/** Build a {@link ResolvedLayoutView} from a `${source}:${key}` → origin map (presence/shape only). */
export function makeFakeLayout(origins: Record<string, string>): ResolvedLayoutView {
  return {
    where(source: FactSource, key: string): string | undefined {
      return origins[`${source}:${key}`];
    },
  };
}

/** A default layout resolving every default fact to a recognized origin. */
export function defaultLayout(): ResolvedLayoutView {
  return makeFakeLayout({
    "config:agent.model": "ever.yml#agent.model",
    "instructions:identity": "instructions/identity.md",
    "sandbox:sandbox": "ever.yml#sandbox",
    "schedule:nightly": "ever.yml#schedule.nightly",
    "skill:triage": "skills/triage/SKILL.md",
    "tool:tools/search": "tools/search.yaml",
    "tool:tools/echo": "tools/echo.yaml",
  });
}

/** A default {@link TargetContext} over the default layout. */
export function makeTargetContext(over: Partial<TargetContext> = {}): TargetContext {
  return {
    layout: over.layout ?? defaultLayout(),
    config: over.config ?? { model: "gpt-offline-dev", sandbox: "node:vm" },
    capabilities: over.capabilities ?? new Set<string>(["schedules"]),
  };
}

// ---------------------------------------------------------------------------
// Per-target RuntimeValidator — the L2 validator (the runtime's OWN, public surface).
// ---------------------------------------------------------------------------

export interface FakeRuntimeValidatorOptions {
  ok?: boolean;
  diagnostics?: string;
  onValidate?: (built: readonly BuiltArtifact[]) => void;
}

/** A scripted per-target runtime validator returning a {@link ValidationReport}. */
export function makeFakeRuntimeValidator(opts: FakeRuntimeValidatorOptions = {}) {
  return {
    async validate(built: readonly BuiltArtifact[]): Promise<ValidationReport> {
      opts.onValidate?.(built);
      return { ok: opts.ok ?? true, diagnostics: opts.diagnostics ?? "" };
    },
  };
}

// ---------------------------------------------------------------------------
// Fake MaterializationTarget — declareManifest + validate (a code-shaped guest).
// ---------------------------------------------------------------------------

export interface FakeTargetOptions {
  id?: string;
  /** The artifacts the target declares it needs; defaults to a mixed manifest. */
  artifacts?: readonly ArtifactDescriptor[];
  validator?: FakeRuntimeValidatorOptions;
}

/** A fake {@link MaterializationTarget}: a code-shaped guest declaring a mixed manifest + an L2 validator. */
export function makeFakeTarget(opts: FakeTargetOptions = {}): MaterializationTarget {
  const id = opts.id ?? "runtime:a";
  const artifacts =
    opts.artifacts ?? [instructionsDescriptor(), sandboxDescriptor(), aiToolDescriptor(), skillDescriptor()];
  const validator = makeFakeRuntimeValidator(opts.validator);
  return {
    id,
    declareManifest(_ctx: TargetContext): ArtifactManifest {
      return { target: id, artifacts };
    },
    async validate(built, _ctx): Promise<ValidationReport> {
      return validator.validate(built);
    },
  };
}

// ---------------------------------------------------------------------------
// Emit spy — record every write the engine emits (the materialize-write seam).
// ---------------------------------------------------------------------------

export interface EmitRecord {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** A spy capturing every emitted artifact + a helper to read back the UTF-8 text written to a path. */
export function makeEmitSpy() {
  const writes: EmitRecord[] = [];
  return {
    writes,
    emit(path: string, bytes: Uint8Array): void {
      writes.push({ path, bytes });
    },
    textAt(path: string): string | undefined {
      const w = writes.find((r) => r.path === path);
      return w ? new TextDecoder().decode(w.bytes) : undefined;
    },
  };
}

/** Decode a Uint8Array as UTF-8 (test convenience). */
export function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
