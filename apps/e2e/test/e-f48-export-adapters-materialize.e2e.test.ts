/**
 * E-F48 · EXPORT-ADAPTERS MATERIALIZE — `0 export` to Claude Code / Cursor produces the CORRECT agent
 * files, deterministically, creds-free (046-export-adapters · 037 generation/materialization layer).
 *
 * What was MISSING: the export-adapter family (`@ever-zero/export-claude-code`, `@ever-zero/export-cursor`) has
 * UNIT coverage of its manifest/adapter shape, but no e2e proof that driving the REAL @ever-zero/runtime
 * `materialize` engine with a REAL adapter actually EMITS the right framework-native files with the
 * right bytes. This flow closes that: it runs the SAME six-step engine `0 export` reaches, with the
 * REAL adapter as `deps.target`, over a real ResolvedLayoutView carrying a recognized `instructions`
 * fact, and asserts the produced artifacts.
 *
 * It drives REAL product code end-to-end (NO mock of the unit under build):
 *   - the REAL `materialize(...)` driver (@ever-zero/runtime) — manifest → gather → strategy → generate →
 *     eval-gate → policy-gate → write → provenance;
 *   - the REAL `claudeCodeAdapter` / `cursorAdapter` (their REAL `declareManifest`) as `deps.target`;
 *   - the REAL deterministic templater (`generateDeterministic`) — the framework-prompt + instructions
 *     artifacts are a 1:1 map from the instructions fact (NO model call → creds-free, byte-stable).
 * Only the HOST-OWNED seams are provided in-test (the spec's design: the host owns disk/cache/gate):
 * an in-memory cache, an allow-all policy gate that records what it cleared, the adapter's own (absent)
 * L2 validator, an in-memory `readFact`, and an in-memory `emit` byte-writer. None of these are the
 * unit under test — they are the surrounding seams the resolved kernel wires in production.
 *
 * Assertions (real outputs):
 *   1. Claude Code emits exactly `CLAUDE.md` (framework-prompt) + `AGENTS.md` (instructions), both with
 *      the instructions fact text folded in 1:1 + the generic generated-artifact banner; both Trusted.
 *   2. Cursor emits exactly `.cursor/rules/agent.mdc` + `AGENTS.md` with the same fact text 1:1.
 *   3. CROSS-ADAPTER ISOLATION: the claude-code run never emits a `.cursor/**` file and vice-versa —
 *      each adapter's `declareManifest` answers ONLY for its own target (accumulating-registry contract).
 *   4. DETERMINISM (NFR-002): a second run over the SAME facts yields BYTE-IDENTICAL artifact bytes.
 *   5. PRESENCE-HONEST: with NO instructions fact recognized, the framework-prompt/instructions sources
 *      are empty (no fabricated content) — the engine still emits the files with only the banner.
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

// The REAL export adapters + their target-relative output paths, imported by SOURCE path (the E-F12
// convention) so this app's tree need not resolve each plugin's package barrel.
import { claudeCodeAdapter } from "../../../packages/plugins/export-claude-code/src/index.js";
import {
  CLAUDE_PROMPT_PATH,
  CLAUDE_INSTRUCTIONS_PATH,
} from "../../../packages/plugins/export-claude-code/src/manifest.js";
import { cursorAdapter } from "../../../packages/plugins/export-cursor/src/index.js";
import {
  CURSOR_PROMPT_PATH,
  CURSOR_INSTRUCTIONS_PATH,
} from "../../../packages/plugins/export-cursor/src/manifest.js";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** The recognized instructions fact both adapters source their 1:1 artifacts from. */
const INSTRUCTIONS_TEXT =
  "You are a terse triage assistant. Sort the inbox by urgency and never invent a ticket.";
const INSTRUCTIONS_REF: FactRef = { source: "instructions", key: "instructions" };

/**
 * A REAL `ResolvedLayoutView` — presence/shape only, never fact bytes (036 contract). `where(...)`
 * returns the origin file of a recognized concept; the adapters call it to decide manifest presence.
 */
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
  adapter: typeof claudeCodeAdapter,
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
          throw new Error("E-F48: deterministic export must NOT call the AgentProvider (no creds)");
        },
      } as never,
      cache: memoryCache(),
      policyGate,
      // The adapter's OWN L2 validator (honestly absent for both → an always-ok adapter; L1 + policy apply).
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

describe("E-F48 · export-adapters materialize (0 export → Claude Code / Cursor agent files)", () => {
  it("Claude Code: emits CLAUDE.md + AGENTS.md with the instructions fact 1:1, both Trusted", async () => {
    const { artifacts, writes } = await runExport(
      claudeCodeAdapter,
      instructionsLayout(),
      { "instructions:instructions": INSTRUCTIONS_TEXT },
    );

    const map = byPath(artifacts);
    // Exactly the two declared artifacts for this agent (no skills present → no skill-copy).
    expect(new Set(map.keys())).toEqual(new Set([CLAUDE_PROMPT_PATH, CLAUDE_INSTRUCTIONS_PATH]));

    for (const path of [CLAUDE_PROMPT_PATH, CLAUDE_INSTRUCTIONS_PATH]) {
      const art = map.get(path)!;
      const text = decoder.decode(art.bytes);
      // The instructions fact is folded in VERBATIM (deterministic 1:1 map, FR-008).
      expect(text).toContain(INSTRUCTIONS_TEXT);
      // The output carries the generic generated-artifact banner (a build artifact, not a fact).
      expect(text).toContain("generated artifact");
      // The brand was cleared by BOTH gates → Trusted (born Untrusted, P6 / I6).
      expect(art.provenance.status).toBe("Trusted");
      // Provenance records the instructions fact as the 1:1 source.
      expect(art.provenance.sourceFacts).toContain("instructions:instructions");
    }

    // Every artifact was WRITTEN to the gitignored build cache (never under .ever/).
    expect(writes.length).toBe(2);
    for (const w of writes) {
      expect(w.path.includes(".ever/")).toBe(false);
      expect(w.path).toContain(".ever-build");
    }
  });

  it("Cursor: emits .cursor/rules/agent.mdc + AGENTS.md with the same instructions fact 1:1", async () => {
    const { artifacts } = await runExport(
      cursorAdapter,
      instructionsLayout(),
      { "instructions:instructions": INSTRUCTIONS_TEXT },
    );
    const map = byPath(artifacts);
    expect(new Set(map.keys())).toEqual(new Set([CURSOR_PROMPT_PATH, CURSOR_INSTRUCTIONS_PATH]));
    for (const path of [CURSOR_PROMPT_PATH, CURSOR_INSTRUCTIONS_PATH]) {
      const text = decoder.decode(map.get(path)!.bytes);
      expect(text).toContain(INSTRUCTIONS_TEXT);
      expect(map.get(path)!.provenance.status).toBe("Trusted");
    }
    // The Cursor framework-prompt lands at Cursor's OWN native path (not Claude Code's CLAUDE.md).
    expect(map.has(CURSOR_PROMPT_PATH)).toBe(true);
    expect(map.has(CLAUDE_PROMPT_PATH)).toBe(false);
  });

  it("CROSS-ADAPTER ISOLATION: each adapter emits ONLY its own target's files", async () => {
    const claude = await runExport(claudeCodeAdapter, instructionsLayout(), {
      "instructions:instructions": INSTRUCTIONS_TEXT,
    });
    const cursor = await runExport(cursorAdapter, instructionsLayout(), {
      "instructions:instructions": INSTRUCTIONS_TEXT,
    });

    const claudePaths = new Set(claude.artifacts.map((a) => a.path));
    const cursorPaths = new Set(cursor.artifacts.map((a) => a.path));
    // The Claude Code run NEVER produces a Cursor `.cursor/**` file...
    expect([...claudePaths].some((p) => p.startsWith(".cursor/"))).toBe(false);
    // ...and the Cursor run NEVER produces Claude Code's CLAUDE.md.
    expect(cursorPaths.has(CLAUDE_PROMPT_PATH)).toBe(false);
    // Both DO assemble the shared AGENTS.md instructions file (each from its own manifest, independently).
    expect(claudePaths.has(CLAUDE_INSTRUCTIONS_PATH)).toBe(true);
    expect(cursorPaths.has(CURSOR_INSTRUCTIONS_PATH)).toBe(true);
  });

  it("DETERMINISM (NFR-002): the same facts yield BYTE-IDENTICAL artifact bytes across runs", async () => {
    const facts = { "instructions:instructions": INSTRUCTIONS_TEXT };
    const a = await runExport(claudeCodeAdapter, instructionsLayout(), facts);
    const b = await runExport(claudeCodeAdapter, instructionsLayout(), facts);
    const am = byPath(a.artifacts);
    const bm = byPath(b.artifacts);
    expect([...am.keys()].sort()).toEqual([...bm.keys()].sort());
    for (const [path, art] of am) {
      const other = bm.get(path)!;
      // Byte-for-byte identical (no timestamp/model/randomness in the deterministic body).
      expect(decoder.decode(art.bytes)).toBe(decoder.decode(other.bytes));
      expect(Array.from(art.bytes)).toEqual(Array.from(other.bytes));
    }
  });

  it("PRESENCE-HONEST: with NO instructions fact recognized, no content is fabricated", async () => {
    // The layout recognizes nothing → the manifest's instructions sources are EMPTY (present-only, FR-009).
    const { artifacts } = await runExport(claudeCodeAdapter, layoutWith({}), {});
    const map = byPath(artifacts);
    // The adapter still declares its two artifacts (the framework expects the files to exist)...
    expect(new Set(map.keys())).toEqual(new Set([CLAUDE_PROMPT_PATH, CLAUDE_INSTRUCTIONS_PATH]));
    for (const art of map.values()) {
      const text = decoder.decode(art.bytes);
      // ...but with NO source fact, the body carries ONLY the banner — never the fabricated instructions.
      expect(text).toContain("generated artifact");
      expect(text).not.toContain(INSTRUCTIONS_TEXT);
      // No fact was claimed as a source (honest provenance).
      expect(art.provenance.sourceFacts).toEqual([]);
    }
  });

  it("sanity: the in-memory fact store wiring resolves the instructions fact (guards the harness)", () => {
    const read = readFactFrom({ "instructions:instructions": INSTRUCTIONS_TEXT });
    expect(read(INSTRUCTIONS_REF)?.text).toBe(INSTRUCTIONS_TEXT);
    expect(read({ source: "tool", key: "missing" })).toBeUndefined();
    // Round-trip the bytes the engine would write, to keep the encoder import load-bearing.
    expect(decoder.decode(encoder.encode(INSTRUCTIONS_TEXT))).toBe(INSTRUCTIONS_TEXT);
  });
});
