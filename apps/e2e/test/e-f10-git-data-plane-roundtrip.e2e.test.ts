/**
 * E-F10 · GIT DATA-PLANE ROUND-TRIP — the data repo IS git facts, proven on disk (Principle 1).
 *
 * Principle 1 says the data repo holds FACTS, never code, and FR-008/-009 say a fact lands as ONE
 * reviewable, reversible commit whose tree drives a deterministic `dataVersion` the runtime caches
 * on. Every other suite consumes that contract through higher layers (the CLI `0 fact` verb, the
 * protocol resolvers); NOTHING in `@ever-zero/e2e` drives the universal data-plane the framework actually
 * ships — `@ever-zero/git-generic`'s `IsomorphicDataPlane` — directly, end to end, against a real on-disk
 * git repo. This closes that gap with a genuine LOCAL round-trip through the public data-plane:
 *
 *   1. COMMIT — `git.init` a fresh temp repo, then `IsomorphicDataPlane.commit(...)` stages a FACT
 *      file (a Markdown front-matter record) and commits it as one unit. We assert the result is a
 *      REAL 40-char object sha and a stable 64-hex `dataVersion` (the sha256 over the tree OID,
 *      FR-008) — and that committing the fact CHANGED the dataVersion off the empty tree.
 *   2. READ — `readBlob` returns the EXACT bytes committed (byte-identity out of the real object
 *      store), `readTree` lists the fact's subtree, and re-reading `dataVersion` at the same ref
 *      yields the SAME hash (determinism — the cache stays valid when nothing changed).
 *   3. FACTS-ONLY GUARD — a `commit` whose path is CODE (`src/x.ts`, and a bare `*.ts`) is REFUSED
 *      with `FactsOnlyViolation` BEFORE anything is staged: the commit throws and the repo tree is
 *      byte-for-byte unchanged — the data-plane has no path that writes code into the repo
 *      (Principle 1, FR-022).
 *
 * CREDS-FREE + OFFLINE: the repo is a local `git.init` working dir; commit + read are pure-fs
 * isomorphic-git over `node:fs` — NO remote, NO push, NO network, NO credential (Principle 4). The
 * data-plane is parameterised over an explicit `http` client used ONLY by clone/pull/push; this
 * round-trip touches none of those, so we pass a never-called stub that THROWS if the local path ever
 * reaches for the wire (a guard proving the round-trip is genuinely offline), and an auth handle whose
 * token/https throw (no credential is consulted on the local data-plane).
 *
 * Import note: `@ever-zero/git-generic` is neither a name dep of this app nor does its `isomorphic-git`
 * vendor resolve from `apps/e2e` — so, exactly like E-F8 imports proto-rest's vendor-light SOURCE by
 * relative path, we import the data-plane's public surface (`IsomorphicDataPlane`, `DEFAULT_AUTHOR`,
 * `normalizeRepoPath`) from `../../../packages/plugins/git-generic/src/index.js`; its internal
 * `import 'isomorphic-git'` resolves from the git-generic package's own dependency edge. The one
 * library call the test itself needs (`git.init`, to create the repo the data-plane has no method
 * for) is taken from the SAME `isomorphic-git` instance, loaded through a `require` rooted at the
 * git-generic source dir — the identical module the data-plane drives, never a second copy.
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

// --- The REAL universal data-plane the framework ships (vendor-light git-generic SOURCE; see note) ---
import {
  IsomorphicDataPlane,
  DEFAULT_AUTHOR,
  normalizeRepoPath,
  type GitAuth,
  type GitFs,
  type GitHttp,
} from "../../../packages/plugins/git-generic/src/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Repo root, derived from this file's location (apps/e2e/test → repo root is three levels up). */
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

/**
 * The `isomorphic-git` instance the data-plane itself uses. `apps/e2e` does not depend on the
 * library, but the git-generic package does — so we resolve it through a `require` rooted at the
 * git-generic SOURCE dir (its own dependency edge) and dynamic-import that exact resolved module.
 * Using the SAME instance the data-plane drives means `git.init` here and the data-plane's commit/read
 * speak to one object store, never two mismatched copies.
 */
let git: typeof import("isomorphic-git");
beforeAll(async () => {
  const ggSrc = path.join(REPO_ROOT, "packages", "plugins", "git-generic", "src", "_resolver.cjs");
  const ggRequire = createRequire(pathToFileURL(ggSrc).href);
  const mod = (await import(pathToFileURL(ggRequire.resolve("isomorphic-git")).href)) as unknown as {
    default?: typeof import("isomorphic-git");
  } & typeof import("isomorphic-git");
  // isomorphic-git ships as CJS; its ESM interop exposes the namespace on `default` under some
  // loaders and at the top level under others — take whichever carries `init`.
  git = typeof mod.init === "function" ? mod : (mod.default as typeof import("isomorphic-git"));
  if (typeof git.init !== "function") throw new Error("could not load isomorphic-git's init() from the git-generic edge");
});

/**
 * A never-called HTTP client. The local commit/read/dataVersion paths use ONLY `node:fs`; if any of
 * them reaches for the wire this throws and fails the test loudly — a positive proof the round-trip is
 * genuinely offline (the data-plane uses `http` exclusively in clone/pull/push, none of which run here).
 */
const throwingHttp: GitHttp = {
  request: () => {
    throw new Error("E-F10 round-trip must be OFFLINE: isomorphic-git http was called (no clone/pull/push here)");
  },
} as unknown as GitHttp;

/**
 * A credential handle whose token/https THROW. The local data-plane never consults a credential
 * (auth is resolved by reference only for remote transports, FR-020) — passing a throwing handle
 * proves the commit/read path is creds-free, exactly as the universal floor advertises.
 */
const noCreds: GitAuth = {
  token: () => {
    throw new Error("no token: local data-plane is creds-free");
  },
  webhookSecret: () => {
    throw new Error("no webhook secret on the local floor");
  },
  https: () => {
    throw new Error("no https credential: local data-plane is creds-free");
  },
};

/** The committer identity — the data-plane's own DEFAULT_AUTHOR (a real `{ name, email }`). */
const AUTHOR = { ...DEFAULT_AUTHOR };

/**
 * The dataVersion hash an EMPTY git tree yields. `makeDataVersion` (the data-plane's derivation) is
 * `sha256(treeOid)` over git's content-addressed tree OID; the empty tree's OID is the universal git
 * constant `4b825dc642cb6eb9a060e54bf8d69288fbee4904`. Recomputing it here (the SAME scheme the
 * data-plane uses, not a copied literal) lets us prove a committed fact's tree is non-empty without
 * reading an unborn ref. Pure, no I/O.
 */
function makeDataVersionHashOfEmptyTree(): string {
  const EMPTY_TREE_OID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  return createHash("sha256").update(EMPTY_TREE_OID, "utf8").digest("hex");
}

/** A single grounded FACT: a Markdown front-matter record, the §11 data-repo encoding. */
const FACT_PATH = "jobs/robotics-engineer.md";
const FACT_BYTES = new TextEncoder().encode(
  "---\ntitle: Robotics Engineer\nteam: robotics\nlocation: remote\n---\nWork on grounded retrieval.\n",
);

describe("E-F10 · git data-plane round-trip (real local repo: commit → read → facts-only guard)", () => {
  let dir: string;
  let plane: IsomorphicDataPlane;

  beforeEach(async () => {
    // A fresh, isolated on-disk git working dir per test — `git.init` creates a real `.git/`.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef10-"));
    await git.init({ fs: nodeFs as unknown as GitFs as never, dir, defaultBranch: "main" });
    // One data-plane bound to this working dir + the Node fs backend (the §75.3 boot shape), with a
    // throwing http/auth so any accidental network/credential use fails loudly (this path needs none).
    plane = new IsomorphicDataPlane({
      dir,
      fs: nodeFs as unknown as GitFs,
      http: throwingHttp,
      auth: noCreds,
      author: AUTHOR,
    });
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("COMMIT stages a FACT as one reversible unit → a real 40-char sha + a stable dataVersion (FR-008/-009)", async () => {
    // A freshly-`init`ed repo has an UNBORN `main` (no commit for the ref to point at yet), so there
    // is no resolvable baseline ref to read — the first fact is what creates the branch. We instead
    // pin the "the fact made a non-empty tree" property against git's well-known EMPTY-tree OID below.
    const EMPTY_TREE_DV = makeDataVersionHashOfEmptyTree();

    // COMMIT the fact through the public data-plane — one reviewable, reversible unit (FR-009).
    const committed = await plane.commit({
      files: [{ path: FACT_PATH, bytes: FACT_BYTES }],
      message: "add a fact: robotics-engineer",
      author: AUTHOR,
    });

    // A REAL git object sha — a full 40-char hex commit id, never a placeholder.
    expect(committed.sha).toMatch(/^[0-9a-f]{40}$/);
    // The dataVersion is the deterministic sha256 over the new tree OID (FR-008) ...
    expect(committed.dataVersion.hash).toMatch(/^[0-9a-f]{64}$/);
    // ... and committing the fact made a NON-EMPTY tree, so its dataVersion differs from the hash an
    // empty tree would yield (the cache-invalidation trigger fires when a fact lands, FR-008/AC-7).
    expect(committed.dataVersion.hash).not.toBe(EMPTY_TREE_DV);

    // The commit is REAL git history: isomorphic-git resolves `main` to the same sha we got back.
    const resolved = await git.resolveRef({ fs: nodeFs as unknown as GitFs as never, dir, ref: "main" });
    expect(resolved).toBe(committed.sha);
  });

  it("READ returns the EXACT bytes committed, lists the subtree, and re-reads a STABLE dataVersion (determinism)", async () => {
    const committed = await plane.commit({
      files: [{ path: FACT_PATH, bytes: FACT_BYTES }],
      message: "add a fact: robotics-engineer",
      author: AUTHOR,
    });

    // readBlob returns the byte-identical fact out of the real object store (round-trip fidelity).
    const blob = await plane.readBlob("main", FACT_PATH);
    expect(blob.path).toBe(FACT_PATH);
    expect(Buffer.from(blob.bytes).equals(Buffer.from(FACT_BYTES))).toBe(true);
    // And it decodes to the exact text we wrote (a human-readable spot-check on the same bytes).
    expect(new TextDecoder().decode(blob.bytes)).toContain("title: Robotics Engineer");

    // readTree lists the fact's containing subtree at the root, and scoped to `jobs/` the file itself.
    const root = await plane.readTree("main");
    expect(root.entries.map((e) => e.path)).toContain("jobs");
    // The tree the read was taken at carries the SAME dataVersion the commit reported (one truth).
    expect(root.dataVersion.hash).toBe(committed.dataVersion.hash);

    const scoped = await plane.readTree("main", "jobs");
    const scopedEntry = scoped.entries.find((e) => e.path === FACT_PATH);
    expect(scopedEntry).toBeDefined();
    expect(scopedEntry!.type).toBe("blob");
    expect(scopedEntry!.oid).toMatch(/^[0-9a-f]{40}$/); // a real blob OID

    // Re-reading dataVersion at the same ref is STABLE — content-addressed, path/mtime-independent —
    // so the runtime cache stays valid when nothing the grounding depends on actually changed (FR-008).
    const reread = await plane.dataVersion("main");
    expect(reread.hash).toBe(committed.dataVersion.hash);
  });

  it("the FACTS-ONLY guard REFUSES a code-shaped path and writes NOTHING (Principle 1, FR-022)", async () => {
    // Land a legitimate fact first, so we have a concrete tree to prove the refusal leaves untouched.
    const baseline = await plane.commit({
      files: [{ path: FACT_PATH, bytes: FACT_BYTES }],
      message: "add a fact: robotics-engineer",
      author: AUTHOR,
    });
    const headBefore = await git.resolveRef({ fs: nodeFs as unknown as GitFs as never, dir, ref: "main" });

    // A commit whose path is application CODE is REFUSED before anything is staged — the data repo
    // holds facts, never code. The guard fires per file BEFORE the first write (total, atomic refusal).
    await expect(
      plane.commit({
        files: [{ path: "src/x.ts", bytes: new TextEncoder().encode("export const x = 1;\n") }],
        message: "sneak in code",
        author: AUTHOR,
      }),
    ).rejects.toMatchObject({ name: "FactsOnlyViolation", path: "src/x.ts" });

    // A bare `*.ts` at the repo root is refused too (it is code by extension, not a fact).
    await expect(
      plane.commit({
        files: [{ path: "evil.ts", bytes: new TextEncoder().encode("console.log('x')\n") }],
        message: "sneak in code",
        author: AUTHOR,
      }),
    ).rejects.toMatchObject({ name: "FactsOnlyViolation" });

    // A mixed commit (one fact + one code file) is refused WHOLESALE — the fact is NOT partially
    // committed, because the guard validates every path before staging any (Principle 1).
    await expect(
      plane.commit({
        files: [
          { path: "jobs/ml-researcher.md", bytes: new TextEncoder().encode("---\ntitle: ML\n---\n") },
          { path: "components/Button.tsx", bytes: new TextEncoder().encode("export const B = () => null;\n") },
        ],
        message: "fact plus code",
        author: AUTHOR,
      }),
    ).rejects.toMatchObject({ name: "FactsOnlyViolation" });

    // NOTHING was written by any refused commit: HEAD has not moved and the tree is byte-identical.
    const headAfter = await git.resolveRef({ fs: nodeFs as unknown as GitFs as never, dir, ref: "main" });
    expect(headAfter).toBe(headBefore);
    expect(headAfter).toBe(baseline.sha);

    const treeAfter = await plane.readTree("main");
    expect(treeAfter.dataVersion.hash).toBe(baseline.dataVersion.hash); // tree unchanged
    // The refused code paths left no trace — neither the would-be `src`/`components` dirs nor the
    // sneaked `ml-researcher.md` fact (it shared a wholesale-refused commit) are present.
    const rootPaths = treeAfter.entries.map((e) => e.path);
    expect(rootPaths).not.toContain("src");
    expect(rootPaths).not.toContain("components");
    expect(rootPaths).toContain("jobs");
    const jobs = await plane.readTree("main", "jobs");
    expect(jobs.entries.map((e) => e.path)).not.toContain("jobs/ml-researcher.md");

    // Sanity on the same rule the commit path uses: a code path is code; a fact path normalizes clean
    // (the guard the data-plane runs is the public, testable `assertFactPath` via the commit gate; the
    // path normalizer is exported so the rule is inspectable here too).
    expect(normalizeRepoPath("jobs/robotics-engineer.md")).toBe("jobs/robotics-engineer.md");
  });

  it("a SECOND fact commit advances history and moves the dataVersion (reversible, append-only facts)", async () => {
    const first = await plane.commit({
      files: [{ path: FACT_PATH, bytes: FACT_BYTES }],
      message: "add fact one",
      author: AUTHOR,
    });
    const second = await plane.commit({
      files: [
        {
          path: "jobs/ml-researcher.md",
          bytes: new TextEncoder().encode("---\ntitle: ML Researcher\nteam: ml\n---\nGrounded retrieval.\n"),
        },
      ],
      message: "add fact two",
      author: AUTHOR,
    });

    // Two distinct real commits, and the second tree differs from the first → a new dataVersion.
    expect(second.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(second.sha).not.toBe(first.sha);
    expect(second.dataVersion.hash).not.toBe(first.dataVersion.hash);

    // BOTH facts are present in the latest tree, and each reads back its exact bytes (history is real).
    const jobs = await plane.readTree("main", "jobs");
    const names = jobs.entries.map((e) => e.path);
    expect(names).toContain("jobs/robotics-engineer.md");
    expect(names).toContain("jobs/ml-researcher.md");
    const one = await plane.readBlob("main", "jobs/robotics-engineer.md");
    expect(Buffer.from(one.bytes).equals(Buffer.from(FACT_BYTES))).toBe(true);
  });
});
