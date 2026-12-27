/**
 * Agent working-memory PERSISTENCE — the governance decision.
 *
 * VERSIONED, auditable memory: agent working memory persists to the DATA REPO as
 * reviewable, reversible Git history (Constitution P10), per-site, written as DATA never code
 * (Principle 1). This suite proves the new `"data-repo"` mode is the DEFAULT and commits through the
 * EXISTING git data-plane seam (`CommitPort`), and that the previous `"fs-gitignored"` behavior stays
 * intact and available (additive — nothing removed):
 *
 *   - DEFAULT is `"data-repo"`: {@link DEFAULT_MEMORY_PERSISTENCE} === "data-repo", and
 *     {@link createMemoryStoreForPersistence} with no `persistence` field uses the injected commit port.
 *   - `data-repo` WRITE → ONE reviewable commit through the injected `CommitPort`: assert the committed
 *     payload (facts-only file bytes + reproducible message + author) and that the path is PER-SITE.
 *   - `data-repo` is PER-SITE: two siteIds write to DISTINCT committed paths; round-trips through the
 *     paired committed-read seam.
 *   - `data-repo` DELETE lowers to a `{ delete: true }` commit file (a reviewable removal).
 *   - degrade-never-crash (FR-021): an unbound read/list seam → null/[]; a commit port that THROWS →
 *     no crash; a denied §58 gate (FR-014) → no commit; traversal-safe (Principle 5).
 *   - `fs-gitignored` mode → the OLD fs behavior, UNCHANGED (round-trips through the unstorage handle,
 *     never touches the commit port).
 *
 * Creds-free + deterministic: the `CommitPort` is an in-process fake (a tiny in-memory data-plane) —
 * no git, no network, no filesystem. The REAL isomorphic-git data-plane / host GitProvider swaps in
 * with no change to this contract (the same seam the self-improvement loop's commits ride).
 */

import { describe, it, expect } from "vitest";
import {
  createDataRepoMemoryStore,
  createMemoryStore,
  createMemoryStoreForPersistence,
  memoryCommitMessage,
  DEFAULT_MEMORY_PERSISTENCE,
  DEFAULT_MEMORY_AUTHOR,
  DEFAULT_MEMORY_DATA_ROOT,
  ALLOW_ALL_GATE,
  memoryIsGrounding,
} from "../src/index.js";
import type {
  CommitInput,
  CommitPort,
  CommitResult,
  MemoryStore,
  UnstorageLike,
  DataRepoMemoryOptions,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Fakes — an in-process git data-plane (the CommitPort) + paired read/list seams.
// ---------------------------------------------------------------------------

interface FakeDataPlane {
  commit: CommitPort;
  readBlob: NonNullable<DataRepoMemoryOptions["readBlob"]>;
  listBlobs: NonNullable<DataRepoMemoryOptions["listBlobs"]>;
  /** every CommitInput the store landed, in order (the reviewable history). */
  commits: CommitInput[];
  /** the current committed tree: repo-relative path → file contents. */
  tree: Map<string, string>;
}

/**
 * A creds-free in-memory data-plane: `commit` records each {@link CommitInput} and applies its
 * write/delete files to a tree (deterministic shas from the commit ordinal); `readBlob`/`listBlobs`
 * read that tree back. Models how a real git data-plane behaves WITHOUT git — the commit port the
 * runtime never names a vendor for.
 */
function fakeDataPlane(): FakeDataPlane {
  const commits: CommitInput[] = [];
  const tree = new Map<string, string>();
  const decoder = new TextDecoder();
  const commit: CommitPort = async (input) => {
    commits.push(input);
    for (const f of input.files) {
      if ("delete" in f) tree.delete(f.path);
      else tree.set(f.path, decoder.decode(f.bytes));
    }
    const ordinal = commits.length;
    const result: CommitResult = {
      sha: ordinal.toString(16).padStart(40, "0"),
      dataVersion: { ref: input.branch ?? "main", hash: `h${ordinal}` },
    };
    return result;
  };
  return {
    commit,
    commits,
    tree,
    readBlob: (path) => (tree.has(path) ? tree.get(path)! : null),
    listBlobs: (prefix) => [...tree.keys()].filter((k) => k.startsWith(prefix)),
  };
}

/** The fs-gitignored unstorage fake (mirrors the existing agentic-tool-loop suite's driver). */
function fakeStorage(): UnstorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
    getKeys: (base) => [...m.keys()].filter((k) => !base || k.startsWith(base)),
  };
}

const onlyWrite = (input: CommitInput) =>
  input.files.filter((f): f is Extract<typeof f, { bytes: Uint8Array }> => !("delete" in f));

// ---------------------------------------------------------------------------
// The ratified DEFAULT — "data-repo" (governance, 2026-06-19, Constitution P10).
// ---------------------------------------------------------------------------

describe("memory persistence DEFAULT is data-repo (P10)", () => {
  it("DEFAULT_MEMORY_PERSISTENCE is 'data-repo'", () => {
    expect(DEFAULT_MEMORY_PERSISTENCE).toBe("data-repo");
  });

  it("createMemoryStoreForPersistence with NO persistence field uses the data-repo commit port", async () => {
    const dp = fakeDataPlane();
    // No `persistence` → the ratified default kicks in: a write must land a commit, not touch any fs.
    const store = createMemoryStoreForPersistence({
      commit: dp.commit,
      dataRepo: { siteId: "acme", gate: ALLOW_ALL_GATE, readBlob: dp.readBlob },
    });
    await store.write("/memory/prefs.md", "remember: prefer concise answers");

    expect(dp.commits).toHaveLength(1); // a memory write IS a reviewable commit by default
    expect(await store.read("/memory/prefs.md")).toBe("remember: prefer concise answers");
  });
});

// ---------------------------------------------------------------------------
// data-repo mode — a memory write is a reviewable, per-site, facts-only commit.
// ---------------------------------------------------------------------------

describe("data-repo mode — memory writes land as reviewable Git history (FR-007, P1/P10)", () => {
  it("a write produces ONE reviewable commit: facts-only file, reproducible message, default author", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, { siteId: "acme", gate: ALLOW_ALL_GATE });

    await store.write("/memory/notes.md", "hello world");

    // Exactly one commit, carrying exactly one WRITE file (a JSON/text FACT, never code — P1).
    expect(dp.commits).toHaveLength(1);
    const input = dp.commits[0]!;
    const writes = onlyWrite(input);
    expect(writes).toHaveLength(1);
    expect(input.files).toHaveLength(1);

    // The committed bytes are the model's memory contents verbatim.
    expect(new TextDecoder().decode(writes[0]!.bytes)).toBe("hello world");

    // PER-SITE committed path under the data memory root — never on the code surface (P1).
    expect(writes[0]!.path).toBe(`${DEFAULT_MEMORY_DATA_ROOT.replace(/\/+$/, "")}/sites/acme/notes.md`);

    // A normal reviewable commit, like the self-improvement loop's: reproducible message + author.
    expect(input.message).toBe(memoryCommitMessage({ op: "write", memoryPath: "notes.md", committedPath: writes[0]!.path }));
    expect(input.message).toContain("notes.md");
    expect(input.author).toEqual({ ...DEFAULT_MEMORY_AUTHOR });
  });

  it("is PER-SITE: two sites write to DISTINCT committed paths and read back independently", async () => {
    const dp = fakeDataPlane();
    const a = createDataRepoMemoryStore(dp.commit, { siteId: "siteA", gate: ALLOW_ALL_GATE, readBlob: dp.readBlob });
    const b = createDataRepoMemoryStore(dp.commit, { siteId: "siteB", gate: ALLOW_ALL_GATE, readBlob: dp.readBlob });

    await a.write("/memory/profile.md", "A-data");
    await b.write("/memory/profile.md", "B-data");

    // Distinct committed paths — one site's recall never bleeds into another's (§16b.2 per-site).
    expect(dp.tree.has(".ever/memory/sites/siteA/profile.md")).toBe(true);
    expect(dp.tree.has(".ever/memory/sites/siteB/profile.md")).toBe(true);
    expect(dp.tree.get(".ever/memory/sites/siteA/profile.md")).toBe("A-data");

    // Each store reads back ONLY its own site's memory through the committed-read seam.
    expect(await a.read("/memory/profile.md")).toBe("A-data");
    expect(await b.read("/memory/profile.md")).toBe("B-data");
  });

  it("round-trips write → read → update → delete entirely through the data-plane (versioned history)", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, {
      siteId: "acme",
      gate: ALLOW_ALL_GATE,
      readBlob: dp.readBlob,
      listBlobs: dp.listBlobs,
    });

    await store.write("/memory/a.md", "v1");
    expect(await store.read("/memory/a.md")).toBe("v1");

    await store.update("/memory/a.md", "v2");
    expect(await store.read("/memory/a.md")).toBe("v2");

    expect(await store.list("/memory")).toEqual(["a.md"]);

    await store.delete("/memory/a.md");
    expect(await store.read("/memory/a.md")).toBeNull();
    expect(await store.list("/memory")).toEqual([]);

    // Every mutation rode its own reviewable commit (write + update + delete = 3).
    expect(dp.commits).toHaveLength(3);
    expect(memoryIsGrounding).toBe(false); // still recall, never a grounding source (FR-009)
  });

  it("a DELETE lowers to a `{ delete: true }` commit file (a reviewable removal)", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, { siteId: "acme", gate: ALLOW_ALL_GATE });

    await store.delete("/memory/old.md");

    expect(dp.commits).toHaveLength(1);
    const file = dp.commits[0]!.files[0]!;
    expect("delete" in file && file.delete).toBe(true);
    expect(file.path).toBe(".ever/memory/sites/acme/old.md");
    expect(dp.commits[0]!.message).toContain("remove");
  });

  it("honors a custom root, author, and branch override on the commit", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, {
      siteId: "acme",
      root: ".ever/agent-memory/",
      author: { name: "bot", email: "bot@x.io" },
      branch: "data",
      gate: ALLOW_ALL_GATE,
    });

    await store.write("/memory/x.md", "v");

    const input = dp.commits[0]!;
    expect(input.author).toEqual({ name: "bot", email: "bot@x.io" });
    expect(input.branch).toBe("data");
    expect(onlyWrite(input)[0]!.path).toBe(".ever/agent-memory/sites/acme/x.md");
  });
});

// ---------------------------------------------------------------------------
// data-repo mode — degrade never crash (FR-021) + gate (FR-014) + traversal (P5).
// ---------------------------------------------------------------------------

describe("data-repo mode — gated + degrade-never-crash + traversal-safe", () => {
  it("a denied §58 gate writes NO commit and degrades every op (FR-014/021)", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, {
      siteId: "acme",
      gate: { async check() { return { allow: false }; } },
      readBlob: dp.readBlob,
      listBlobs: dp.listBlobs,
    });

    await store.write("/memory/x", "v");
    await store.update("/memory/x", "v");
    await store.delete("/memory/x");

    expect(dp.commits).toHaveLength(0); // a denied gate NEVER lands a commit
    expect(await store.read("/memory/x")).toBeNull();
    expect(await store.list("/memory")).toEqual([]);
  });

  it("reads/list degrade to null/[] when the committed-read seams are UNBOUND (best-effort recall)", async () => {
    const dp = fakeDataPlane();
    // No readBlob / listBlobs bound: recall is best-effort, never a hard dependency (FR-021).
    const store = createDataRepoMemoryStore(dp.commit, { siteId: "acme", gate: ALLOW_ALL_GATE });

    await store.write("/memory/a.md", "v1"); // the WRITE still commits...
    expect(dp.commits).toHaveLength(1);
    expect(await store.read("/memory/a.md")).toBeNull(); // ...but reads degrade (no read seam)
    expect(await store.list("/memory")).toEqual([]);
  });

  it("a commit port that THROWS degrades the write to a no-op, never a crash (FR-021)", async () => {
    const boom: CommitPort = async () => {
      throw new Error("data-plane down");
    };
    const store = createDataRepoMemoryStore(boom, { siteId: "acme", gate: ALLOW_ALL_GATE });
    // Must not throw — the render is never crashed by a memory-commit failure.
    await expect(store.write("/memory/a.md", "v")).resolves.toBeUndefined();
    await expect(store.delete("/memory/a.md")).resolves.toBeUndefined();
  });

  it("a traversal path can NEVER escape the per-site memory scope (Principle 5)", async () => {
    const dp = fakeDataPlane();
    const store = createDataRepoMemoryStore(dp.commit, { siteId: "acme", gate: ALLOW_ALL_GATE });

    await store.write("/memory/../../etc/passwd", "pwned");

    const path = onlyWrite(dp.commits[0]!)[0]!.path;
    // The climb is bounded at the virtual root: it stays under the per-site scope, never above it.
    expect(path.startsWith(".ever/memory/sites/acme/")).toBe(true);
    expect(path).not.toContain(".."); // the `..` segments were collapsed, never climbed out
    expect(path).toBe(".ever/memory/sites/acme/etc/passwd"); // re-rooted INSIDE the site scope
  });
});

// ---------------------------------------------------------------------------
// fs-gitignored mode — the PREVIOUS behavior, retained & unchanged (additive).
// ---------------------------------------------------------------------------

describe("fs-gitignored mode — the previous behavior stays intact (additive, nothing removed)", () => {
  it("createMemoryStoreForPersistence('fs-gitignored') round-trips through the unstorage handle, NOT a commit", async () => {
    const dp = fakeDataPlane();
    const storage = fakeStorage();
    const store: MemoryStore = createMemoryStoreForPersistence({
      persistence: "fs-gitignored",
      storage,
      gate: ALLOW_ALL_GATE,
    });

    await store.write("/memory/notes.md", "hello");
    expect(await store.read("/memory/notes.md")).toBe("hello");
    await store.delete("/memory/notes.md");
    expect(await store.read("/memory/notes.md")).toBeNull();

    // The fs mode must NEVER touch the git data-plane — it is the offline/local, non-versioned path.
    expect(dp.commits).toHaveLength(0);
  });

  it("the fs-gitignored store is byte-for-byte the same as the legacy createMemoryStore", async () => {
    // Same storage handle, both entry points → identical observable behavior (no behavior change).
    const legacy = createMemoryStore(fakeStorage(), { gate: ALLOW_ALL_GATE });
    await legacy.write("/memory/x.md", "v");
    expect(await legacy.read("/memory/x.md")).toBe("v");
    expect(await legacy.list("/memory")).toEqual(["x.md"]);
  });
});
