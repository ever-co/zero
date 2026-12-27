/**
 * Shared in-test fakes for the `0` CLI suite.
 *
 * No network, no real model, no real git. `makeFakeAgent` returns a canned `AgentProvider`
 * that records every call and yields a deterministic streamed Output — the same seam the
 * console turn loop and the teaching verbs drive (Principle 8).
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { vi } from "vitest";
import type {
  AgentProvider,
  Output,
  Delta,
  Prompt,
  GenOpts,
  StandardSchema,
  Untrusted,
  MaterializedArtifact,
  FidelityMap,
  TargetRef,
  SkillManifest,
} from "@ever-zero/core";
import { makeOutput, partial, final, brandUntrusted } from "@ever-zero/core";
import { Registry } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import type {
  ExportReport,
  ExportedArtifact,
  ExportTargetInfo,
  SkillSummary,
  SkillDetail,
} from "../src/ops/agent-verbs-contract.js";

/** A trivial Standard Schema stub (validation is not exercised by these tests). */
const passthroughSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "ever-cli-test",
    validate: (value: unknown) => ({ value }),
  },
};

/** Build a canned, deterministic Output (a one-node UI plan). */
export function cannedOutput(text = "canned"): Output {
  return makeOutput({
    plan: { type: "Text", props: { text } },
    schema: passthroughSchema,
  });
}

export interface FakeAgent extends AgentProvider {
  /** Every prompt handed to generate(), in order. */
  readonly generateCalls: Prompt[];
  /** Every prompt handed to stream(), in order. */
  readonly streamCalls: Prompt[];
}

/**
 * A fake AgentProvider. `generate` resolves to a canned Output; `stream` yields a couple of
 * partial deltas then exactly one terminal `final` (mirrors the real contract: stream MUST
 * terminate in one final).
 */
export function makeFakeAgent(text = "canned"): FakeAgent {
  const generateCalls: Prompt[] = [];
  const streamCalls: Prompt[] = [];
  const output = cannedOutput(text);

  const agent: FakeAgent = {
    generateCalls,
    streamCalls,
    generate: vi.fn(async (p: Prompt, _o?: GenOpts): Promise<Output> => {
      generateCalls.push(p);
      return output;
    }),
    async *stream(p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      streamCalls.push(p);
      yield partial({ step: 1 });
      yield partial({ step: 2 });
      yield final(output);
    },
  };
  return agent;
}

/**
 * A deterministic OFFLINE-style agent that REFLECTS the prompt's intent text into its Output plan.
 *
 * Unlike {@link makeFakeAgent} (which returns a fixed canned plan), this agent derives the plan's
 * text from the structured prompt — the intent's `text`/`goal`/`body`/`route`/`source` — so tests can
 * assert REAL behavior: the dev server renders a route's content, replay reconstructs ABOUT the taught
 * fact, and the loop produces goal-relevant proposals. It satisfies the same vendor-free contract and
 * records every call, mirroring the creds-free offline provider's deterministic synthesis.
 */
export function makeOfflineEchoAgent(): FakeAgent {
  const generateCalls: Prompt[] = [];
  const streamCalls: Prompt[] = [];

  const textFromPrompt = (p: Prompt): string => {
    if (typeof p === "string") return p;
    const intent = (p as { intent?: unknown }).intent;
    if (intent && typeof intent === "object") {
      const o = intent as Record<string, unknown>;
      const parts = ["text", "goal", "body", "route", "source"]
        .map((k) => o[k])
        .filter((v): v is string => typeof v === "string" && v.length > 0);
      if (parts.length > 0) return parts.join(" — ");
    }
    return "offline render";
  };

  const planFor = (p: Prompt): Output =>
    makeOutput({
      plan: { type: "Page", props: { title: textFromPrompt(p) }, children: [
        { type: "Text", props: { text: textFromPrompt(p) } },
      ] } as never,
      schema: passthroughSchema,
    });

  const agent: FakeAgent = {
    generateCalls,
    streamCalls,
    generate: vi.fn(async (p: Prompt, _o?: GenOpts): Promise<Output> => {
      generateCalls.push(p);
      return planFor(p);
    }),
    async *stream(p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      streamCalls.push(p);
      yield partial({ step: 1 });
      yield final(planFor(p));
    },
  };
  return agent;
}

/**
 * A deterministic OFFLINE agent that HONORS the threaded output schema, exactly like a conforming
 * real provider: in `generate()` it runs the `providerOptions.outputSchema["~standard"].validate(...)`
 * the caller threads (migration-orchestrator's `MIGRATE_OUTPUT_SCHEMA`, dev-server's
 * `DEV_OUTPUT_SCHEMA`, review-driver's `REVIEW_OUTPUT_SCHEMA`) over its own produced plan, awaiting any
 * async result and surfacing the validated value. This is the SAME contract `@ever-zero/core`'s
 * `validate()` plumbing describes (schema/standard-schema.ts): a provider validates its Output against
 * the schema the pipeline handed it. The `makeOfflineEchoAgent` floor ignores `GenOpts`, so those
 * `(value) => ({ value })` schema callbacks are otherwise never executed; this fake reaches them
 * through the real seam the production code threads — no behavior is stubbed away.
 *
 * It records, per call, the vendor of the schema it validated against (or `null` when none was
 * threaded) so a test can assert the validate leg actually ran for each entry point.
 */
export interface SchemaValidatingAgent extends FakeAgent {
  /** The `vendor` of the schema validated on each generate() call, in order (null = no schema threaded). */
  readonly validatedVendors: Array<string | null>;
}

export function makeSchemaValidatingAgent(): SchemaValidatingAgent {
  const generateCalls: Prompt[] = [];
  const streamCalls: Prompt[] = [];
  const validatedVendors: Array<string | null> = [];

  const textFromPrompt = (p: Prompt): string => {
    if (typeof p === "string") return p;
    const intent = (p as { intent?: unknown }).intent;
    if (intent && typeof intent === "object") {
      const o = intent as Record<string, unknown>;
      const parts = ["text", "goal", "body", "route", "source"]
        .map((k) => o[k])
        .filter((v): v is string => typeof v === "string" && v.length > 0);
      if (parts.length > 0) return parts.join(" — ");
    }
    return "offline render";
  };

  const planFor = (p: Prompt): Output =>
    makeOutput({
      plan: {
        type: "Page",
        props: { title: textFromPrompt(p) },
        children: [{ type: "Text", props: { text: textFromPrompt(p) } }],
      } as never,
      schema: passthroughSchema,
    });

  const agent: SchemaValidatingAgent = {
    generateCalls,
    streamCalls,
    validatedVendors,
    generate: vi.fn(async (p: Prompt, o?: GenOpts): Promise<Output> => {
      generateCalls.push(p);
      const out = planFor(p);
      // Honor the threaded output schema the SAME way a conforming provider does: validate the produced
      // Output against `providerOptions.outputSchema` and surface the validated value. This runs the
      // caller's `(value) => ({ value })` validate callback through the real seam.
      const schema = (o?.providerOptions as { outputSchema?: StandardSchema<unknown> } | undefined)
        ?.outputSchema;
      if (schema && schema["~standard"]) {
        validatedVendors.push(schema["~standard"].vendor);
        const result = await schema["~standard"].validate(out);
        // A conforming success carries `.value`; honor it (no behavior is dropped on the floor here).
        if (result && "value" in result && result.value !== undefined) {
          return result.value as Output;
        }
      } else {
        validatedVendors.push(null);
      }
      return out;
    }),
    async *stream(p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      streamCalls.push(p);
      yield partial({ step: 1 });
      yield final(planFor(p));
    },
  };
  return agent;
}

/** A fake agent whose stream ends WITHOUT a final (aborted-style) — never yields `final`. */
export function makeNoFinalAgent(): AgentProvider {
  return {
    generate: vi.fn(async () => cannedOutput()),
    async *stream(): AsyncIterable<Delta> {
      yield partial({ step: 1 });
      // deliberately no `final`
    },
  };
}

/** Create a fresh tmp dir and return its absolute path. Caller removes it. */
export async function makeTmpDir(prefix = "ever-cli-test-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/**
 * Create a fresh tmp dir UNDER `baseDir` (instead of `os.tmpdir()`) and return its absolute path.
 *
 * Use this when a test dynamic-`import()`s a file it just wrote into the dir: under Vitest with
 * coverage, dynamic imports run through Vite, whose `server.fs.allow` is scoped to the project root —
 * a file under `os.tmpdir()` is OUTSIDE that allowlist and fails to load ("Failed to load url …
 * Does the file exist?"). Rooting the dir inside the package (pass the test file's own directory)
 * keeps the imported file within `fs.allow`, so the SAME test passes under per-package vitest AND
 * `--coverage`. Caller removes the dir (see {@link rmTmpDir}).
 */
export async function makeTmpDirIn(baseDir: string, prefix = "ever-cli-test-"): Promise<string> {
  await fs.mkdir(baseDir, { recursive: true });
  return fs.mkdtemp(path.join(baseDir, prefix));
}

/**
 * Remove a tmp dir recursively (best-effort).
 *
 * On Windows the git-backed migration tests leave `.git/objects/**` momentarily held by the
 * just-finished `isomorphic-git`/pack writer, so a plain recursive `rm` can race with the open
 * handle and throw `ENOTEMPTY`/`EBUSY` even with `force:true` (which only swallows `ENOENT`).
 * Node's native `maxRetries`/`retryDelay` backoff is the supported remedy for exactly this race;
 * it makes cleanup deterministic without weakening any test, and is a no-op on POSIX.
 */
export async function rmTmpDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Materialize a `.ever/` + `ever.yml` so a dir reads as an Ever Zero repo. */
export async function makeEverRepo(dir: string, yml = "plugins: []\n"): Promise<void> {
  await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
  await fs.writeFile(path.join(dir, "ever.yml"), yml, "utf8");
}

// ─────────────────────────────────────────────────────────────────────────────
// v2 fakes (034-cli-ops-verbs) — bus, MCP server, policy gate (T006)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A fake kernel bus exposing a `hookable`-shaped instance, so tests assert that console hooks
 * register onto the EXISTING bus, NOT a new one (NFR-005). Records every registered hook + every
 * fired event against the SAME instance the bridge is handed.
 */
export interface FakeKernelBus {
  /** The `hookable` surface the bridge registers onto (the single existing instance). */
  readonly hookable: {
    hook(name: string, fn: (...args: never[]) => unknown): void;
    callHook(name: string, ...args: unknown[]): Promise<unknown>;
  };
  /** Hook registrations seen, in order: `{ name, fn }`. */
  readonly registered: Array<{ name: string; fn: (...args: never[]) => unknown }>;
  /** Events fired, in order: `{ name, args }`. */
  readonly fired: Array<{ name: string; args: unknown[] }>;
}

export function makeFakeKernelBus(): FakeKernelBus {
  const registered: FakeKernelBus["registered"] = [];
  const fired: FakeKernelBus["fired"] = [];
  const handlers = new Map<string, Array<(...args: never[]) => unknown>>();
  const hookable = {
    hook(name: string, fn: (...args: never[]) => unknown): void {
      registered.push({ name, fn });
      const list = handlers.get(name) ?? [];
      list.push(fn);
      handlers.set(name, list);
    },
    async callHook(name: string, ...args: unknown[]): Promise<unknown> {
      fired.push({ name, args });
      let last: unknown;
      for (const fn of handlers.get(name) ?? []) last = await (fn as (...a: unknown[]) => unknown)(...args);
      return last;
    },
  };
  return { hookable, registered, fired };
}

/** A fake connected MCP server advertising one prompt (asserts /mcp__<server>__<prompt> discovery). */
export function makeFakeMcpServer(name = "ever", prompts: string[] = ["expose_graphql"]): {
  name: string;
  listPrompts(): Promise<readonly string[]>;
} {
  return {
    name,
    listPrompts: vi.fn(async (): Promise<readonly string[]> => prompts),
  };
}

/** A fake policy gate recording PreToolUse decisions (asserts the gate is REACHED, FR-020). */
export interface FakePolicyGate {
  readonly decisions: Array<{ tool: string; decision: string }>;
  record(tool: string, decision: string): void;
}

export function makeFakePolicyGate(): FakePolicyGate {
  const decisions: FakePolicyGate["decisions"] = [];
  return {
    decisions,
    record(tool: string, decision: string): void {
      decisions.push({ tool, decision });
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 042 agent-verb fakes (T004) — scripted, OFFLINE fakes for the CONSUMED seams the
// thin-ops delegate to. NEVER the verb surface under build (only the seams it consumes are
// scripted; Principle 8): the fake 037 driver, the fake skills registry/catalog, and the fake
// kernel resolution. Creds-free, no network, no model, native-generic (opaque ids only; NFR-007).
// ─────────────────────────────────────────────────────────────────────────────

/** The opaque export target the fake driver advertises + materializes (native-generic, no product). */
export const FAKE_EXPORT_TARGET: TargetRef = "export:a";
/** A second advertised target whose plugin is NOT installed/selected — `available:false`, honest. */
export const FAKE_UNAVAILABLE_TARGET: TargetRef = "export:b";
/** A target the fake driver does NOT advertise — drives the typed `unknown-target` rejection. */
export const FAKE_UNKNOWN_TARGET: TargetRef = "export:nope";

/** Tune the fake 037 driver (T004a). */
export interface FakeMaterializeDriverOptions {
  /** The policy/eval gate verdict the driver reports — 'pass' (default) flips artifacts to gated. */
  readonly gate?: "pass" | "fail";
}

/**
 * A deterministic OFFLINE fake of the 037 materialization driver — the SOLE artifact producer so the
 * front-door-purity guard holds (the verb never fabricates an artifact). It advertises opaque export
 * targets, materializes a fixed batch born `Untrusted` (each artifact carrying a deterministic/ai/copy
 * strategy + a per-element fidelity verdict incl. an 'absent'), writes to a build-cache outDir OUTSIDE
 * the data repo, honors a configurable gate verdict, and rejects an unknown target.
 */
export interface FakeMaterializeDriver {
  /** Discovery: the opaque targets this driver advertises (one available, one not). */
  listTargets(): Promise<readonly ExportTargetInfo[]>;
  /** Produce the artifacts for a known target — born `Untrusted` (gate clears it later, P6). */
  materialize(target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>>;
  /** The honest projected report the verb would surface (strategy/fidelity/outDir/gated, etc.). */
  report(): ExportReport & { readonly artifacts: readonly (ExportedArtifact & { readonly strategy: "deterministic" | "ai" | "copy" })[] };
}

export function makeFakeMaterializeDriver(
  opts: FakeMaterializeDriverOptions = {},
): FakeMaterializeDriver {
  const gated = (opts.gate ?? "pass") === "pass";
  const outDir = path.join(".ever-build", "export", FAKE_EXPORT_TARGET.replace(/:/g, "-"));

  // One artifact per strategy so a verb test sees the full det/ai/copy split (037 step 3).
  const artifacts: readonly (ExportedArtifact & { strategy: "deterministic" | "ai" | "copy" })[] = [
    { path: "agent.entry.ts", kind: "agent-entry", status: "Untrusted", fromCache: false, strategy: "deterministic" },
    { path: "tools/search.ts", kind: "tool-module", status: "Untrusted", fromCache: false, strategy: "ai" },
    { path: "skills/triage/SKILL.md", kind: "skill-copy", status: "Untrusted", fromCache: true, strategy: "copy" },
  ];

  // HONEST per-element lossiness — a full, a partial, and an absent element (037 FidelityMap).
  const fidelity: FidelityMap = new Map<string, "full" | "partial" | "absent">([
    ["agent-entry", "full"],
    ["tool-module", "partial"],
    ["channel-module", "absent"],
  ]);

  const report: ReturnType<FakeMaterializeDriver["report"]> = {
    target: FAKE_EXPORT_TARGET,
    outDir,
    artifacts,
    fidelity,
    gated,
    committed: false,
  };

  return {
    async listTargets(): Promise<readonly ExportTargetInfo[]> {
      return [
        { id: FAKE_EXPORT_TARGET, label: "Export target A", available: true },
        { id: FAKE_UNAVAILABLE_TARGET, label: "Export target B", available: false },
      ];
    },
    async materialize(target: TargetRef): Promise<Untrusted<MaterializedArtifact[]>> {
      if (target !== FAKE_EXPORT_TARGET) {
        // Typed, deterministic — never a fabricated artifact for an unknown target (Principle 5).
        throw new Error(`unknown-target: ${target}`);
      }
      const enc = new TextEncoder();
      const produced: MaterializedArtifact[] = artifacts.map((a) => ({
        path: path.join(outDir, a.path),
        bytes: enc.encode(`// materialized ${a.kind} for ${target} (${a.strategy})\n`),
        provenance: {
          target,
          artifact: a.path,
          dataVersion: "fake-data-version",
          seed: 0,
          path: a.strategy === "ai" ? "ai" : "det",
          generator: a.strategy === "ai" ? "model:offline" : `template:${a.kind}`,
          sourceFacts: [],
          validators: [],
          status: "Untrusted",
          fidelity,
          timestamp: "1970-01-01T00:00:00.000Z",
        },
      }));
      // Born Untrusted — only the policy gate may clear it (P6).
      return brandUntrusted(produced);
    },
    report() {
      return report;
    },
  };
}

/** A fake skills registry/catalog (T004b). */
export interface FakeSkillsRegistry {
  /** Every resolved skill across the recognized locations, in resolution order (incl. a duplicate id). */
  all(): readonly SkillSummary[];
  /** One resolved skill's detail (manifest + provenance + allowed tools), or undefined for unknown. */
  get(id: string): SkillDetail | undefined;
}

/**
 * A deterministic fake skills registry/catalog spanning TWO recognized layout locations and the
 * catalog, INCLUDING a duplicate id (`triage` resolves from both the layout and a plugin point) so the
 * thin-ops' dedup-with-honest-provenance is exercised. Read-only; native-generic.
 */
export function makeFakeSkillsRegistry(): FakeSkillsRegistry {
  const mk = (name: string, description: string): SkillManifest => ({ name, description });
  const rows: readonly SkillSummary[] = [
    { id: "triage", title: "Triage", description: "routes incoming reports", source: "layout", origin: ".ever/skills/triage/SKILL.md" },
    // DUPLICATE id from a second recognized location (a plugin SkillPoint) — dedup must keep provenance.
    { id: "triage", title: "Triage", description: "routes incoming reports", source: "point", origin: "plugin:@ever-zero/example#skills/triage" },
    { id: "summarize", title: "Summarize", description: "condenses a thread", source: "catalog", origin: "@ever-zero/catalog/summarize" },
  ];
  const details = new Map<string, SkillDetail>([
    ["triage", { summary: rows[0]!, manifest: mk("triage", "routes incoming reports"), allowedTools: ["read", "search"] }],
    ["summarize", { summary: rows[2]!, manifest: mk("summarize", "condenses a thread"), allowedTools: ["read"] }],
  ]);
  return {
    all: () => rows,
    get: (id: string) => details.get(id),
  };
}

/**
 * A fake kernel resolution (T004c), `ResolvedRuntime`-shaped, readable via the SAME
 * `registry.boundIds`/`tryResolve`/`isBound` surface a real boot exposes. It binds winners for a few
 * seam tokens, carries the active runtime (035) + the resolved materialize winner (037), and reports
 * ONE selected-but-unresolved seam in `degraded` (honest — never invented/omitted). Creds-free; the
 * runtime/materialize handles are minimal scripted stand-ins (no model, no engine).
 */
export function makeFakeResolution(): ResolvedRuntime {
  const registry = new Registry();
  // Bind a handful of seam winners so listResolvedProviders sees a real boundIds/tryResolve surface.
  for (const id of ["@ever-zero/core:agent-provider", "ever.runtime", "@ever-zero/plugin:materialize"]) {
    registry.bind({ id } as never, { id } as never);
  }
  const driver = makeFakeMaterializeDriver();

  return {
    registry,
    config: {} as never,
    grants: new Map(),
    // ONE selected-but-unresolved seam — reported honestly (selected in ever.yml, not bound).
    degraded: ["deploy-target"],
    runtime: { source: "native" } as never,
    materialize: { provider: driver as never, source: "@ever-zero/example-export" } as never,
  } as ResolvedRuntime;
}
