/**
 * Branch coverage for the agentic primitives family (027-agentic-primitives, §16b/§9.1).
 *
 *   - memory.ts: the `update` method on BOTH the unstorage-backed and data-repo-backed stores, plus
 *     the committed-read / committed-list tolerant-catch arms (a throwing readBlob/listBlobs degrades
 *     to empty, never crashes — FR-021).
 *   - skills.ts: the resource.open() catch in openBundled and the loadBody() catch in activateSkill
 *     (a failed open/load degrades to undefined — FR-021).
 *   - tool-loop.ts: the no-tool-calls-no-output stop-signal arm, the isLoopFinished stop, and the
 *     `default` stop-kind arm (an unknown stop condition never stops mid-step).
 *
 * Every external (the model stepper, the policy gate, storage, the commit/read/list seams) is an
 * in-process fake; no model, no network, no filesystem.
 */

import { describe, it, expect, vi } from "vitest";
import {
  ToolLoop,
  isLoopFinished,
  ALLOW_ALL_GATE,
  openBundled,
  activateSkill,
  createMemoryStore,
  createDataRepoMemoryStore,
} from "../src/index.js";
import type {
  ModelStepper,
  SkillRef,
  SkillBody,
  UnstorageLike,
  CommitPort,
  CommitInput,
  CommitResult,
  StopCondition,
} from "../src/index.js";

function fakeStorage(): UnstorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    getKeys: (base) => [...m.keys()].filter((k) => !base || k.startsWith(base)),
  };
}

function fakeCommit(): { commit: CommitPort; tree: Map<string, string> } {
  const tree = new Map<string, string>();
  const dec = new TextDecoder();
  const commit: CommitPort = async (input: CommitInput) => {
    for (const f of input.files) {
      if ("delete" in f) tree.delete(f.path);
      else tree.set(f.path, dec.decode(f.bytes));
    }
    const result: CommitResult = { sha: "0".repeat(40), dataVersion: { ref: "main", hash: "h1" } };
    return result;
  };
  return { commit, tree };
}

// ── memory.ts — update method + tolerant read/list catch arms ───────────────────

describe("MemoryStore.update + tolerant committed read/list (FR-021)", () => {
  it("the unstorage-backed store's update persists like a write", async () => {
    const storage = fakeStorage();
    const store = createMemoryStore(storage, { gate: ALLOW_ALL_GATE });
    await store.write("/memory/a.md", "first");
    await store.update("/memory/a.md", "second");
    const got = await store.read("/memory/a.md");
    expect(got).toBe("second");
  });

  it("the data-repo store's update lands a commit", async () => {
    const { commit, tree } = fakeCommit();
    const store = createDataRepoMemoryStore(commit, { siteId: "acme", gate: ALLOW_ALL_GATE });
    await store.write("/memory/a.md", "first");
    await store.update("/memory/a.md", "second");
    // the latest committed contents reflect the update
    expect([...tree.values()]).toContain("second");
  });

  it("a throwing readBlob degrades recall to null (the committed-read catch)", async () => {
    const { commit } = fakeCommit();
    const store = createDataRepoMemoryStore(commit, {
      siteId: "acme",
      gate: ALLOW_ALL_GATE,
      readBlob: () => { throw new Error("read seam down"); },
    });
    await expect(store.read("/memory/x.md")).resolves.toBeNull();
  });

  it("a throwing listBlobs degrades list to [] (the committed-list catch)", async () => {
    const { commit } = fakeCommit();
    const store = createDataRepoMemoryStore(commit, {
      siteId: "acme",
      gate: ALLOW_ALL_GATE,
      readBlob: () => null,
      listBlobs: () => { throw new Error("list seam down"); },
    });
    await expect(store.list("/memory/")).resolves.toEqual([]);
  });
});

// ── skills.ts — resource.open + loadBody degrade arms ───────────────────────────

const skillRef: SkillRef = {
  id: "triage",
  manifest: { name: "triage", description: "sort the inbox by urgency" },
  loadBody: async (): Promise<SkillBody> => ({
    instructions: "# Triage",
    bundled: [{ path: "scripts/run.sh", open: async () => { throw new Error("open failed"); } }],
  }),
};

describe("skills openBundled / activateSkill — failed open/load degrade (FR-021)", () => {
  it("openBundled returns undefined when the bundled resource.open() throws", async () => {
    const body = await skillRef.loadBody();
    const result = await openBundled(skillRef, body, "scripts/run.sh", ALLOW_ALL_GATE);
    expect(result).toBeUndefined();
  });

  it("activateSkill returns undefined when loadBody() throws", async () => {
    const throwingSkill: SkillRef = {
      id: "broken",
      manifest: { name: "broken", description: "a skill whose body cannot load" },
      loadBody: async () => { throw new Error("body load failed"); },
    };
    await expect(activateSkill(throwingSkill, ALLOW_ALL_GATE)).resolves.toBeUndefined();
  });
});

// ── tool-loop.ts — stop-signal, isLoopFinished, default stop kind ───────────────

describe("ToolLoop — termination arms", () => {
  it("a step with NO tool calls and NO output ends the loop as a stop-signal", async () => {
    // the first step emits neither tool calls nor an output → isLoopFinished()/stop-signal arm.
    const stepper: ModelStepper = {
      async step() {
        return { toolCalls: [] }; // no output
      },
    };
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run({ intent: "x" } as unknown as Parameters<ToolLoop["run"]>[0], {
      tools: {},
      stopWhen: isLoopFinished(),
    });
    expect(result.termination).toBe("stop-signal");
  });

  it("isLoopFinished stops once a prior step produced an output", async () => {
    let i = 0;
    const stepper: ModelStepper = {
      async step() {
        i++;
        // first step yields an output; the loop should then stop on isLoopFinished (lastOutput defined).
        return i === 1 ? { toolCalls: [], output: { type: "Page" } } : { toolCalls: [] };
      },
    };
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    const result = await loop.run({ intent: "x" } as unknown as Parameters<ToolLoop["run"]>[0], {
      tools: {},
      stopWhen: isLoopFinished(),
    });
    expect(result.termination).toBe("output");
  });

  it("an unknown stop-condition kind never stops mid-step (the default arm)", async () => {
    const stepper: ModelStepper = {
      async step() {
        return { toolCalls: [], output: { type: "Page" } };
      },
    };
    const loop = new ToolLoop(stepper, ALLOW_ALL_GATE);
    // an out-of-contract stop kind exercises shouldStop's default arm (returns false → no early stop).
    const result = await loop.run({ intent: "x" } as unknown as Parameters<ToolLoop["run"]>[0], {
      tools: {},
      stopWhen: { kind: "made-up-kind" } as unknown as StopCondition,
    });
    expect(result.termination).toBe("output");
  });
});
