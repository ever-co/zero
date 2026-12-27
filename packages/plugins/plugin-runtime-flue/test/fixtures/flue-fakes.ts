/**
 * @ever-zero/plugin-runtime-flue · test/fixtures/flue-fakes.ts — the scripted, CREDS-FREE seam fakes.
 *
 * Role (044 testing; NFR-009): the load-bearing offline/Flue-free substrate every Phase-B suite drives
 *   the plugin through — an OFFLINE/deterministic `AgentProvider` (creds-free, schema-valid, honoring a
 *   typed-tool `outputSchema`, modeled on @ever-zero/provider-ai-sdk's `offline.ts` issue-driven fill), a
 *   scripted `PolicyGate`, a `CacheProvider`, a `ProjectLayout`/`ResolvedLayoutView` pointed at the
 *   sample repo, a recording observability `emit` spy, a by-NAME `fakeSecret` handle, and a SCRIPTABLE
 *   fake `flue build` runner (pass/fail). No live credentials, no real Flue toolchain, no network.
 *
 * The seam UNDER BUILD is never mocked — only the EXTERNAL seams the plugin consumes are scripted here.
 * Pure + deterministic so golden snapshots are stable (Principle 3).
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  brandUntrusted,
  makeOutput,
  partial,
  final,
  ALLOW_ALL_GATE,
} from "@ever-zero/core";
import type {
  AgentProvider,
  GenOpts,
  Prompt,
  Output,
  Delta,
  PolicyGate,
  GateResult,
  RejectReason,
  CacheProvider,
  ResolvedLayoutView,
  FactSource,
  FactBundle,
  FactEntry,
  StandardSchema,
  PlanNode,
} from "@ever-zero/core";
import type { FlueBuildRunner } from "../../src/eval-gate-flue.js";

// ---------------------------------------------------------------------------
// Sample-repo location — the shared fixture input (T005). Resolved relative to THIS file so the
// fakes are usable from any suite without a brittle cwd assumption.
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));

/** Absolute path to the code-free sample fact repo fixture (test/fixtures/sample-repo). */
export const SAMPLE_REPO_DIR = join(HERE, "sample-repo");

// ---------------------------------------------------------------------------
// The OFFLINE / deterministic AgentProvider (creds-free) — honors the typed-tool outputSchema.
// Modeled on @ever-zero/provider-ai-sdk/src/offline.ts: synthesize a candidate, validate against the
// turn's outputSchema, fill the fields the schema reports missing, repeat until it accepts. No model.
// ---------------------------------------------------------------------------

/** Options for {@link makeOfflineAgent}. */
export interface OfflineAgentOptions {
  /** Record each generate/stream call so a suite can assert "the AI path ran exactly once" (or zero). */
  readonly onCall?: (info: { method: "generate" | "stream"; target?: string; seed?: number }) => void;
}

/**
 * Build a deterministic, creds-free {@link AgentProvider}. `generate`/`stream` synthesize a
 * schema-valid `Output` from the turn's `providerOptions.outputSchema` (when present) using a bounded
 * issue-driven fill, brand it `Untrusted`, and NEVER call a model. Same input → identical output.
 */
export function makeOfflineAgent(opts: OfflineAgentOptions = {}): AgentProvider {
  const synth = (p: Prompt, o: GenOpts | undefined, method: "generate" | "stream"): Output => {
    const po = (o?.providerOptions ?? {}) as {
      readonly target?: string;
      readonly outputSchema?: StandardSchema<unknown>;
    };
    opts.onCall?.({
      method,
      ...(po.target !== undefined ? { target: po.target } : {}),
      ...(o?.seed !== undefined ? { seed: o.seed } : {}),
    });
    const schema = po.outputSchema;
    const plan = schema
      ? (synthesizeValid(schema, p, o?.seed) as PlanNode)
      : (defaultPlan(p, o?.seed) as PlanNode);
    return makeOutput({
      plan,
      // A permissive carrier schema so the Output is well-formed even when no outputSchema is pinned.
      schema: (schema ?? PASSTHROUGH_SCHEMA) as StandardSchema<unknown>,
    });
  };

  return {
    generate(p: Prompt, o?: GenOpts): Promise<Output> {
      return Promise.resolve(synth(p, o, "generate"));
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
          const out = synth(p, o, "stream");
          yield partial({ partialPlan: (out as { plan: unknown }).plan });
          yield final(out);
        },
      };
    },
  };
}

/** A permissive Standard-Schema that accepts any value (the offline carrier when none is pinned). */
export const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-flue-fakes",
    validate: (value: unknown) => ({ value }),
  },
};

/** A minimal, deterministic default plan node (used when the turn pins no outputSchema). */
function defaultPlan(p: Prompt, seed?: number): PlanNode {
  return {
    type: "FlueToolModule",
    props: {
      offline: true,
      intent: intentText(p),
      ...(seed !== undefined ? { seed } : {}),
    },
    children: [],
  };
}

/**
 * Synthesize a value the given Standard-Schema accepts, deterministically. Start from a default plan,
 * validate, and fill exactly the fields the schema reports missing/invalid (issue-driven), bounded so
 * the loop can never thrash. Mirrors the offline.ts approach in miniature (creds-free, snapshot-safe).
 */
function synthesizeValid(schema: StandardSchema<unknown>, p: Prompt, seed?: number): unknown {
  const MAX = 40;
  let candidate: unknown = defaultPlan(p, seed);
  for (let i = 0; i < MAX; i++) {
    const res = schema["~standard"].validate(candidate);
    if (res instanceof Promise) {
      // The fakes stay synchronous; a Promise-returning schema is unsupported here by design.
      throw new Error("flue-fakes: offline AgentProvider requires a synchronous outputSchema");
    }
    if (!("issues" in res) || res.issues === undefined) return res.value;
    candidate = fillFromIssues(candidate, res.issues);
  }
  // Last resort: return the accumulated candidate (suites pin schemas the fill converges on).
  return candidate;
}

/** Minimal issue-driven fill: set a deterministic placeholder at each issue path. */
function fillFromIssues(
  current: unknown,
  issues: ReadonlyArray<{ message: string; path?: ReadonlyArray<PropertyKey | { key: PropertyKey }> }>,
): unknown {
  let next = clone(current);
  for (const issue of issues) {
    const path = (issue.path ?? []).map((seg) =>
      typeof seg === "object" && seg !== null ? String((seg as { key: PropertyKey }).key) : String(seg),
    );
    const value = placeholder(issue.message, path[path.length - 1] ?? "value");
    next = path.length === 0 ? value : setAtPath(next, path, value);
  }
  return next;
}

/** A deterministic placeholder inferred from the message + leaf field name. */
function placeholder(message: string, leaf: string): unknown {
  const msg = message.toLowerCase();
  if (/\bnumber|integer\b/.test(msg)) return 0;
  if (/\bboolean\b/.test(msg)) return false;
  if (/\barray\b/.test(msg)) return [];
  if (/\bobject\b/.test(msg)) return {};
  return `offline:${leaf}`;
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => clone(v)) as unknown as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = clone(v);
    return out as unknown as T;
  }
  return value;
}

function setAtPath(target: unknown, path: string[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path as [string, ...string[]];
  const base =
    target !== null && typeof target === "object" && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {};
  base[head] = rest.length === 0 ? value : setAtPath(base[head], rest, value);
  return base;
}

function intentText(p: Prompt): string {
  if (typeof p === "string") return p;
  const inner = (p as { intent?: unknown }).intent;
  return typeof inner === "string" ? inner : "";
}

// ---------------------------------------------------------------------------
// Scripted PolicyGate (016) — defaults to ALLOW_ALL; scriptable to deny so the gate is exercisable.
// ---------------------------------------------------------------------------

/** A scriptable {@link PolicyGate}: ALLOW by default; pass `deny` to force a reject verdict. */
export function makeFakePolicyGate(
  script: { deny?: boolean; reason?: RejectReason } = {},
): PolicyGate {
  return {
    gate(): Promise<GateResult> {
      if (script.deny) {
        return Promise.resolve({ ok: false, reason: script.reason ?? "banned-pattern" });
      }
      return Promise.resolve({ ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } });
    },
  };
}

/** The core's always-allow agentic gate hook, re-exported for suites that drive the tool loop. */
export { ALLOW_ALL_GATE };

// ---------------------------------------------------------------------------
// Fake CacheProvider — an in-memory map with a recording call log (hit/miss assertions).
// ---------------------------------------------------------------------------

/** An in-memory {@link CacheProvider} with a `calls` log so a suite can assert hits/misses. */
export interface RecordingCache extends CacheProvider {
  readonly store: Map<string, unknown>;
  readonly calls: Array<{ op: "get" | "set"; key: string }>;
}

/** Build an in-memory recording {@link CacheProvider} (creds-free; deterministic). */
export function makeFakeCache(seed: Iterable<[string, unknown]> = []): RecordingCache {
  const store = new Map<string, unknown>(seed);
  const calls: Array<{ op: "get" | "set"; key: string }> = [];
  return {
    store,
    calls,
    get(key: string): unknown {
      calls.push({ op: "get", key });
      return store.get(key);
    },
    set(key: string, value: unknown): void {
      calls.push({ op: "set", key });
      store.set(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// Fake ProjectLayout / ResolvedLayoutView (036) — pointed at the sample repo. Never re-resolves
// layout in the plugin; this is the minimal placeholder the plugin consumes (036 ships it later).
// ---------------------------------------------------------------------------

/** The minimal layout the plugin consumes: where each concept resolved (origin path). */
export interface FakeProjectLayout {
  /** The 037 `ResolvedLayoutView` (presence/origin lookups). */
  readonly view: ResolvedLayoutView;
  /** The repo root the view's origins are relative to (the sample repo). */
  readonly root: string;
}

/**
 * Build a {@link ResolvedLayoutView} pointed at the sample repo. `where(source,key)` returns the
 * repo-relative origin for the facts the sample repo declares (instructions / skill / both tools), or
 * `undefined` when absent — so a step-1 manifest can be PURE over presence (never fact bytes).
 */
export function makeFakeLayout(root: string = SAMPLE_REPO_DIR): FakeProjectLayout {
  const origins: Record<string, string> = {
    "instructions:instructions": ".ever/instructions.md",
    "skill:triage": "skills/triage/SKILL.md",
    "tool:search": "tools/search.yaml",
    "tool:x": "tools/x.ts",
    "config:agent.model": "ever.yml",
  };
  const view: ResolvedLayoutView = {
    where(source: FactSource, key: string): string | undefined {
      return origins[`${source}:${key}`];
    },
  };
  return { view, root };
}

// ---------------------------------------------------------------------------
// Sample gathered FactBundle (037 `gather` output) — what the self-contained materialize provider
// consumes. The code-free sample repo: instructions + the model config fact + a declarative
// `tools/search.yaml` (→ ai) + a user-authored `tools/x.ts` (→ copy) + a `skills/triage/SKILL.md`
// (→ copy). Deterministic content hashes give the per-artifact cache locality its dataVersion.
// ---------------------------------------------------------------------------

/** A tiny deterministic content hash (FNV-1a 32-bit hex) — no crypto import; stable across runs. */
function fnv1a(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Build one gathered {@link FactEntry} from a source/key + UTF-8 text + its resolved origin path. */
function factEntry(source: FactSource, key: string, text: string, origin: string): FactEntry {
  const bytes = new TextEncoder().encode(text);
  return { ref: { source, key }, bytes, hash: fnv1a(bytes), origin };
}

/** Per-fact text overrides — change one fact's bytes to drive a regenerate / cache-locality test. */
export interface SampleFactOverrides {
  readonly instructions?: string;
  readonly model?: string;
  readonly searchYaml?: string;
  readonly xTs?: string;
  readonly skillMd?: string;
}

/** The default sample-repo fact texts (the byte source of the deterministic FactBundle). */
export const SAMPLE_FACTS = {
  instructions: "You are the Acme support agent. Ground every answer in the careers facts.",
  model: "anthropic/claude-sonnet-4-6",
  searchYaml: "name: search\ndescription: Search the Acme careers knowledge base.\n",
  xTs: 'export const x = { name: "x", run: () => "x" };\n',
  skillMd: "# Triage\n\nClassify the incoming question, then answer from grounded facts.\n",
} as const;

/**
 * Build the code-free sample repo's gathered {@link FactBundle} (the 037 `gather` output the
 * self-contained materialize provider consumes). Keyed by `${source}:${key}`. A `tools/search.yaml`
 * has no `.ts` origin → the AI path; a user-authored `tools/x.ts` → verbatim copy; `skills/triage`
 * → verbatim copy; the `config:agent.model` fact is required (createAgent's model field).
 */
export function makeSampleFactBundle(overrides: SampleFactOverrides = {}): FactBundle {
  const f = { ...SAMPLE_FACTS, ...overrides };
  const entries = new Map<string, FactEntry>([
    [
      "instructions:instructions",
      factEntry("instructions", "instructions", f.instructions, ".ever/instructions.md"),
    ],
    ["config:agent.model", factEntry("config", "agent.model", f.model, "ever.yml")],
    ["tool:search", factEntry("tool", "search", f.searchYaml, "tools/search.yaml")],
    ["tool:x", factEntry("tool", "x", f.xTs, "tools/x.ts")],
    ["skill:triage", factEntry("skill", "triage", f.skillMd, "skills/triage/SKILL.md")],
  ]);
  return { entries };
}

// ---------------------------------------------------------------------------
// Recording observability emit spy (FR-012) — a SpanSink-shaped sink that records emitted spans.
// ---------------------------------------------------------------------------

/** A recording observability sink: `emit` records `{ name, attrs }` so a suite can assert spans. */
export interface RecordingObservability {
  emit(name: string, attrs?: Record<string, unknown>): void;
  readonly events: Array<{ name: string; attrs?: Record<string, unknown> }>;
}

/** Build a recording observability `emit` spy (SpanSink-shaped; creds-free). */
export function makeObservabilitySpy(): RecordingObservability {
  const events: Array<{ name: string; attrs?: Record<string, unknown> }> = [];
  return {
    events,
    emit(name: string, attrs?: Record<string, unknown>): void {
      events.push(attrs === undefined ? { name } : { name, attrs });
    },
  };
}

// ---------------------------------------------------------------------------
// By-name secret handle (P9) — resolves a secret by NAME; a blank value is treated as ABSENT.
// ---------------------------------------------------------------------------

/**
 * Build a by-NAME secret resolver from a name→value map. Returns `undefined` for an unknown name OR a
 * BLANK value (a blank credential is treated as ABSENT, never an empty token; NFR-002). The default
 * map is EMPTY so suites are creds-free unless they opt a name in explicitly.
 */
export function makeFakeSecret(
  names: Readonly<Record<string, string>> = {},
): (name: string) => string | undefined {
  return (name: string): string | undefined => {
    const value = names[name];
    if (value === undefined || value.trim() === "") return undefined;
    return value;
  };
}

// ---------------------------------------------------------------------------
// Scriptable fake `flue build` runner (L2 eval-gate) — pass/fail, with verbatim diagnostics.
// ---------------------------------------------------------------------------

/** How the fake `flue build` runner should behave for a suite. */
export interface FlueBuildScript {
  /** When false, `build` returns a failing verdict with {@link diagnostics}. Default true (pass). */
  readonly ok?: boolean;
  /** Verbatim diagnostics returned on failure (the retry grounding). */
  readonly diagnostics?: string;
  /** When true, `build` throws (simulating an ABSENT `flue` CLI — fail-closed path, CL-2). */
  readonly absent?: boolean;
}

/** A {@link FlueBuildRunner} whose verdict is scripted (no real `flue` CLI, no toolchain). */
export interface RecordingFlueBuildRunner extends FlueBuildRunner {
  /** The staged dirs `build` was invoked with (so a suite can assert it ran / did not run). */
  readonly calls: string[];
}

/** Build a scriptable fake `flue build` runner. Default: pass. */
export function makeFakeFlueBuild(script: FlueBuildScript = {}): RecordingFlueBuildRunner {
  const calls: string[] = [];
  return {
    calls,
    build(stagedDir: string): Promise<{ ok: boolean; diagnostics: string }> {
      calls.push(stagedDir);
      if (script.absent) {
        return Promise.reject(
          new Error("flue: command not found (fake: the flue CLI is absent — fail closed)"),
        );
      }
      const ok = script.ok ?? true;
      return Promise.resolve({
        ok,
        diagnostics: ok ? "" : script.diagnostics ?? "flue build failed (fake)",
      });
    },
  };
}

/** Re-export `brandUntrusted` so suites can build born-`Untrusted` fixtures without a second import. */
export { brandUntrusted };
