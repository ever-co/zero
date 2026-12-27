/**
 * E-F48b · THE SIX REMAINING EXPORT ADAPTERS, end-to-end through the REAL @ever-zero/runtime materialize
 * engine (046-export-adapters · 037 generation/materialization layer). The flagship E-F48 suite proved
 * Claude Code + Cursor emit the right framework-native files through the real engine; the OTHER SIX
 * shipped adapters — Codex, GitHub Copilot, Gemini, GitHub Models, CrewAI, OpenAI Agents SDK — had only
 * UNIT coverage of their manifest/adapter shape and NO e2e proof that driving the REAL engine with the
 * REAL adapter EMITS the right framework-native files with the right bytes. This suite closes that gap.
 *
 * It runs the SAME six-step driver `0 export` reaches, with each REAL adapter as `deps.target`, over a
 * real `ResolvedLayoutView` carrying a recognized `instructions` fact, and asserts the produced
 * artifacts. Drives REAL product code end-to-end (NO mock of the unit under build):
 *   - the REAL `materialize(...)` driver (@ever-zero/runtime) — manifest → gather → strategy → generate →
 *     eval-gate → policy-gate → write → provenance;
 *   - each REAL adapter (`codexAdapter`/`copilotAdapter`/`geminiAdapter`/`githubAdapter`/
 *     `crewaiAdapter`/`openaiAdapter`) + its REAL `declareManifest` as `deps.target`;
 *   - the REAL deterministic templater (`generateDeterministic`) — every artifact these adapters declare
 *     carries `generatorHint: 'deterministic'`, so NO model is ever called (creds-free, byte-stable).
 * Only the HOST-OWNED seams are provided in-test (the host owns disk/cache/gate): an in-memory cache, an
 * allow-all recording policy gate, the adapter's own (absent) L2 validator, an in-memory `readFact`, and
 * an in-memory `emit` byte-writer. None is the unit under test — they are the seams the resolved kernel
 * wires in production. A never-called agent stub proves the deterministic path is creds-free.
 *
 * Per-target shapes (the REAL as-built output of the engine's deterministic templater):
 *   - Codex   : `codex.config.md` (framework-prompt) + `AGENTS.md` (instructions) — both fold the fact 1:1.
 *   - Copilot : `.github/copilot-instructions.md` + `AGENTS.md` — both fold the fact 1:1.
 *   - Gemini  : `.gemini/config.md` + `GEMINI.md` — both fold the fact 1:1.
 *   - GitHub  : `agent.prompt.yml` + `AGENTS.md` — both fold the fact 1:1.
 *   - CrewAI  : `agents.yaml` (framework-prompt, folds the fact 1:1) + `crew.py` (agent-entry scaffold).
 *   - OpenAI  : `instructions.md` (framework-prompt, folds the fact 1:1) + `agent.py` (agent-entry scaffold).
 * NOTE (as-built, pinned NOT changed): the `agent-entry` deterministic body is the engine's generic
 * scaffold (`export default { ... }` carrying the source-fact KEY as a comment) — it references the
 * instructions fact as a source but does NOT fold the verbatim instructions TEXT (only `framework-prompt`
 * + `instructions` kinds fold text 1:1). This suite asserts that exact shape per the templater.
 *
 * Grounding: docs/specs/046-export-adapters (FR-002/FR-005/FR-009/FR-026), docs/specs/037-generation-layer
 *   (FR-007/NFR-002); Principle 6 (born Untrusted → cleared by both gates → Trusted).
 */

import { describe, expect, it } from "vitest";
import { materialize, adaptRuntimeValidator } from "@ever-zero/runtime";
import type {
  MaterializeCachePort,
  MaterializeCacheEntry,
  MaterializePolicyGate,
  MaterializePolicyDecision,
  RawFact,
} from "@ever-zero/runtime";
import { unwrap } from "@ever-zero/core";
import type {
  BuiltArtifact,
  FactRef,
  FactSource,
  MaterializedArtifact,
  ResolvedLayoutView,
} from "@ever-zero/core";

// The REAL export adapters + their target-relative output paths, imported by SOURCE path (the E-F48
// convention) so this app's tree need not add a dep on each export plugin.
import { codexAdapter } from "../../../packages/plugins/export-codex/src/index.js";
import { CODEX_PROMPT_PATH, CODEX_INSTRUCTIONS_PATH } from "../../../packages/plugins/export-codex/src/manifest.js";
import { copilotAdapter } from "../../../packages/plugins/export-copilot/src/index.js";
import { COPILOT_PROMPT_PATH, COPILOT_INSTRUCTIONS_PATH } from "../../../packages/plugins/export-copilot/src/manifest.js";
import { geminiAdapter } from "../../../packages/plugins/export-gemini/src/index.js";
import { GEMINI_PROMPT_PATH, GEMINI_INSTRUCTIONS_PATH } from "../../../packages/plugins/export-gemini/src/manifest.js";
import { githubAdapter } from "../../../packages/plugins/export-github/src/index.js";
import { GITHUB_PROMPT_PATH, GITHUB_INSTRUCTIONS_PATH } from "../../../packages/plugins/export-github/src/manifest.js";
import { crewaiAdapter } from "../../../packages/plugins/export-crewai/src/index.js";
import { CREWAI_PROMPT_PATH } from "../../../packages/plugins/export-crewai/src/manifest.js";
import { CREWAI_AGENT_ENTRY_PATH } from "../../../packages/plugins/export-crewai/src/tools-ai.js";
import { openaiAdapter } from "../../../packages/plugins/export-openai/src/index.js";
import { OPENAI_PROMPT_PATH } from "../../../packages/plugins/export-openai/src/manifest.js";
import { OPENAI_AGENT_ENTRY_PATH } from "../../../packages/plugins/export-openai/src/tools-ai.js";

const decoder = new TextDecoder();

/** The recognized instructions fact every adapter sources its 1:1 framework-prompt/instructions from. */
const INSTRUCTIONS_TEXT =
  "You are a terse triage assistant. Sort the inbox by urgency and never invent a ticket.";
const INSTRUCTIONS_KEY = "instructions:instructions";

/** A REAL `ResolvedLayoutView` — presence/shape only, never fact bytes (036 contract). */
function layoutWith(origins: Readonly<Record<string, string>>): ResolvedLayoutView {
  return {
    where(source: FactSource, key: string): string | undefined {
      return origins[`${source}:${key}`];
    },
  };
}

/** The layout that recognizes the instructions concept (the present-and-honest happy path). */
function instructionsLayout(): ResolvedLayoutView {
  return layoutWith({ "instructions:instructions": "instructions.md" });
}

/** A `readFact` over an in-memory fact store — the host's disk seam (Principle 1; the host owns disk). */
function readFactFrom(store: Readonly<Record<string, string>>) {
  return (ref: FactRef): RawFact | undefined => {
    const text = store[`${ref.source}:${ref.key}`];
    return text === undefined ? undefined : { text, origin: `e2e:${ref.source}:${ref.key}` };
  };
}

/** An in-memory `MaterializeCachePort` (the host owns the gitignored build cache). */
function memoryCache(): MaterializeCachePort {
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

/** An allow-all policy gate that RECORDS every artifact it cleared (the brand-clearing seam, FR-010). */
function recordingPolicyGate(): MaterializePolicyGate & { readonly seen: BuiltArtifact[] } {
  const seen: BuiltArtifact[] = [];
  return {
    seen,
    async gate(artifact: BuiltArtifact): Promise<MaterializePolicyDecision> {
      seen.push(artifact);
      return { allow: true };
    },
  };
}

/** An in-memory byte-writer recording every (path, text) the engine asked the host to write. */
function emitSink() {
  const writes: Array<{ path: string; text: string }> = [];
  return {
    writes,
    emit(path: string, bytes: Uint8Array): void {
      writes.push({ path, text: decoder.decode(bytes) });
    },
  };
}

/** Run the REAL materialize engine for one adapter over the given layout + fact store. */
async function runExport(
  adapter: typeof codexAdapter,
  layout: ResolvedLayoutView,
  factStore: Readonly<Record<string, string>>,
) {
  const sink = emitSink();
  const policyGate = recordingPolicyGate();
  const out = await materialize(
    // A non-native TargetRef so the engine is entered; dispatch is on `deps.target` (the adapter).
    `export:${adapter.id}`,
    layout,
    { commit: false, seed: 7, outDir: ".ever-build" },
    {
      target: adapter,
      // The deterministic export path never calls the agent; a never-called stub proves creds-free.
      agent: {
        name: "should-not-be-called",
        async generate() {
          throw new Error("E-F48b: deterministic export must NOT call the AgentProvider (no creds)");
        },
      } as never,
      cache: memoryCache(),
      policyGate,
      runtimeValidator: adaptRuntimeValidator(adapter.validate as never),
      readFact: readFactFrom(factStore),
      emit: sink.emit,
      log: () => {},
    },
  );
  return { artifacts: unwrap(out), writes: sink.writes, policyGate };
}

/** Map artifacts by their target-relative path for direct assertions. */
function byPath(arts: readonly MaterializedArtifact[]): Map<string, MaterializedArtifact> {
  return new Map(arts.map((a) => [a.path, a]));
}

// ===========================================================================
// The four "framework-prompt + instructions file" adapters: both artifacts fold the fact text 1:1.
// ===========================================================================

interface SimpleTarget {
  readonly name: string;
  readonly adapter: typeof codexAdapter;
  readonly promptPath: string;
  readonly instructionsPath: string;
}

const SIMPLE_TARGETS: readonly SimpleTarget[] = [
  { name: "Codex", adapter: codexAdapter, promptPath: CODEX_PROMPT_PATH, instructionsPath: CODEX_INSTRUCTIONS_PATH },
  { name: "GitHub Copilot", adapter: copilotAdapter, promptPath: COPILOT_PROMPT_PATH, instructionsPath: COPILOT_INSTRUCTIONS_PATH },
  { name: "Gemini", adapter: geminiAdapter, promptPath: GEMINI_PROMPT_PATH, instructionsPath: GEMINI_INSTRUCTIONS_PATH },
  { name: "GitHub Models", adapter: githubAdapter, promptPath: GITHUB_PROMPT_PATH, instructionsPath: GITHUB_INSTRUCTIONS_PATH },
];

describe("E-F48b · framework-prompt + instructions adapters emit the right files with the fact 1:1", () => {
  for (const t of SIMPLE_TARGETS) {
    it(`${t.name}: emits exactly ${t.promptPath} + ${t.instructionsPath}, both Trusted, fact folded 1:1`, async () => {
      const { artifacts, writes, policyGate } = await runExport(t.adapter, instructionsLayout(), {
        "instructions:instructions": INSTRUCTIONS_TEXT,
      });
      const map = byPath(artifacts);

      // Exactly the two declared artifacts for this agent (no tools/skills present → nothing else).
      expect(new Set(map.keys())).toEqual(new Set([t.promptPath, t.instructionsPath]));

      for (const path of [t.promptPath, t.instructionsPath]) {
        const art = map.get(path)!;
        const text = decoder.decode(art.bytes);
        // The instructions fact is folded in VERBATIM (deterministic 1:1 map, FR-005/FR-008).
        expect(text).toContain(INSTRUCTIONS_TEXT);
        // The output carries the generic generated-artifact banner (a build artifact, not a fact).
        expect(text).toContain("generated artifact");
        // Born Untrusted, cleared by BOTH gates → Trusted (P6 / FR-010).
        expect(art.provenance.status).toBe("Trusted");
        // Provenance records the instructions fact as the 1:1 source (never the whole repo).
        expect(art.provenance.sourceFacts).toContain(INSTRUCTIONS_KEY);
        // The deterministic path: provenance path `det`, no `ai` in the generator id (creds-free).
        expect(art.provenance.path).toBe("det");
        expect(art.provenance.generator).not.toContain("ai");
      }

      // Every artifact was WRITTEN to the gitignored build cache (never under .ever/), and gated.
      expect(writes.length).toBe(2);
      for (const w of writes) {
        expect(w.path.includes(".ever/")).toBe(false);
        expect(w.path).toContain(".ever-build");
      }
      expect(policyGate.seen.length).toBe(2);
    });
  }

  it("each adapter lands its framework-prompt at its OWN native path (cross-target isolation)", async () => {
    // Run all four and assert no adapter's prompt path collides / leaks into another's output.
    const runs = await Promise.all(
      SIMPLE_TARGETS.map(async (t) => ({ t, paths: new Set((await runExport(t.adapter, instructionsLayout(), { "instructions:instructions": INSTRUCTIONS_TEXT })).artifacts.map((a) => a.path)) })),
    );
    for (const { t, paths } of runs) {
      // This target's own prompt path is present...
      expect(paths.has(t.promptPath)).toBe(true);
      // ...and NO other target's distinct prompt path appears in this run.
      for (const other of SIMPLE_TARGETS) {
        if (other.promptPath === t.promptPath) continue;
        expect(paths.has(other.promptPath)).toBe(false);
      }
    }
  });
});

// ===========================================================================
// The two "framework-prompt + Python agent-entry scaffold" adapters (CrewAI, OpenAI).
// ===========================================================================

interface ScaffoldTarget {
  readonly name: string;
  readonly adapter: typeof codexAdapter;
  readonly promptPath: string;
  readonly entryPath: string;
}

const SCAFFOLD_TARGETS: readonly ScaffoldTarget[] = [
  { name: "CrewAI", adapter: crewaiAdapter, promptPath: CREWAI_PROMPT_PATH, entryPath: CREWAI_AGENT_ENTRY_PATH },
  { name: "OpenAI Agents SDK", adapter: openaiAdapter, promptPath: OPENAI_PROMPT_PATH, entryPath: OPENAI_AGENT_ENTRY_PATH },
];

describe("E-F48b · CrewAI/OpenAI emit a framework-prompt + a deterministic agent-entry scaffold", () => {
  for (const t of SCAFFOLD_TARGETS) {
    it(`${t.name}: emits ${t.promptPath} (fact 1:1) + ${t.entryPath} (scaffold), both Trusted, creds-free`, async () => {
      const { artifacts } = await runExport(t.adapter, instructionsLayout(), {
        "instructions:instructions": INSTRUCTIONS_TEXT,
      });
      const map = byPath(artifacts);

      // Exactly the dominant framework-prompt + the agent-entry scaffold (no tools recognized).
      expect(new Set(map.keys())).toEqual(new Set([t.promptPath, t.entryPath]));

      // The framework-prompt folds the instructions fact VERBATIM (1:1, FR-005).
      const prompt = map.get(t.promptPath)!;
      expect(decoder.decode(prompt.bytes)).toContain(INSTRUCTIONS_TEXT);
      expect(prompt.provenance.status).toBe("Trusted");
      expect(prompt.provenance.sourceFacts).toContain(INSTRUCTIONS_KEY);

      // The agent-entry scaffold is the engine's generic deterministic scaffold: it references the
      // instructions fact as a SOURCE (its key appears as a comment) and is born Untrusted → Trusted,
      // but it does NOT fold the verbatim instructions TEXT (only prompt/instructions kinds do — as-built).
      const entry = map.get(t.entryPath)!;
      const entryText = decoder.decode(entry.bytes);
      expect(entryText).toContain("generated artifact");
      expect(entryText).toContain(`fact ${INSTRUCTIONS_KEY}`);
      expect(entry.provenance.status).toBe("Trusted");
      expect(entry.provenance.sourceFacts).toContain(INSTRUCTIONS_KEY);
      expect(entry.provenance.path).toBe("det"); // deterministic, never a model call
      expect(entry.provenance.generator).not.toContain("ai");
    });
  }
});

// ===========================================================================
// DETERMINISM + PRESENCE-HONESTY across all six (NFR-002, FR-009).
// ===========================================================================

const ALL_ADAPTERS = [...SIMPLE_TARGETS, ...SCAFFOLD_TARGETS];

describe("E-F48b · determinism + presence-honesty hold for all six adapters", () => {
  for (const t of ALL_ADAPTERS) {
    it(`${t.name}: a second run over the SAME facts is BYTE-IDENTICAL (NFR-002)`, async () => {
      const facts = { "instructions:instructions": INSTRUCTIONS_TEXT };
      const a = byPath((await runExport(t.adapter, instructionsLayout(), facts)).artifacts);
      const b = byPath((await runExport(t.adapter, instructionsLayout(), facts)).artifacts);
      expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
      for (const [path, art] of a) {
        const other = b.get(path)!;
        expect(Array.from(art.bytes)).toEqual(Array.from(other.bytes));
      }
    });
  }

  for (const t of SIMPLE_TARGETS) {
    it(`${t.name}: with NO instructions fact recognized, no content is fabricated (FR-009)`, async () => {
      // The layout recognizes nothing → the manifest's instructions sources are EMPTY (present-only).
      const { artifacts } = await runExport(t.adapter, layoutWith({}), {});
      const map = byPath(artifacts);
      // The adapter still declares its two artifacts (the framework expects the files to exist)...
      expect(new Set(map.keys())).toEqual(new Set([t.promptPath, t.instructionsPath]));
      for (const art of map.values()) {
        const text = decoder.decode(art.bytes);
        // ...but with NO source fact, the body carries ONLY the banner — never the fabricated instructions.
        expect(text).toContain("generated artifact");
        expect(text).not.toContain(INSTRUCTIONS_TEXT);
        expect(art.provenance.sourceFacts).toEqual([]);
      }
    });
  }
});
