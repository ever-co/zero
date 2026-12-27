/**
 * @ever-zero/shadow · test/data-repo-facts.test.ts — T045 guard (NFR-002; Constitution Principles 1 & 10).
 *
 * The confirmed-facts-on-promote writer (T045) is the seam by which ONLY confirmed route config /
 * confirmed kit schemas / bound data-source references would flow into `.ever/` via the existing
 * reviewable-commit writer on a cut-over — NEVER code, NEVER a corpus, NEVER a render. That git seam is
 * a RUNTIME integration (it needs the host's reviewable-commit `GitProvider`, the same one the teaching
 * verbs commit through) and is DEFERRED with the runtime branch (T042).
 *
 * This guard pins the load-bearing SAFETY half of T045, so the invariant can never silently regress:
 * the DEFAULT (no `factsWriter`) cut-over path is storage-only and writes NOTHING to the data repo (no
 * corpus, no render, and above all no code). It asserts:
 *   1. `promote` (no writer) produces NO filesystem side effect under a fresh temp dir (no `.ever/`,
 *      nothing) — the route flip lands ONLY in the injected runtime store, never on the data repo;
 *   2. the storage surface exposes NO data-repo / git / code writer.
 *
 * The ACTIVE half of T045 (SHIPPED) is asserted below (`facts-only writer`): when the reviewable-commit
 * `GitProvider` seam IS wired (the boot seam token-resolves the host provider — see boot.ts), a cleared
 * cut-over commits ONLY the confirmed route config + confirmed kit schemas + bound data-source ref into
 * `.ever/` through that seam, NEVER the corpus/render and NEVER code (NFR-002, Principles 1 & 10). The
 * full boot→runtime-branch drive lives in `boot-loop.test.ts`.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createCutoverController, type FactsCommitter } from "../src/cutover-controller.js";
import { createShadowStorage } from "../src/storage.js";
import type { LearnedRoute, CutoverBar, ParityScore } from "@ever-zero/core/shadow";
import type { CommitInput, CommitResult } from "@ever-zero/core/git";

const tenantId = "t1";
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

function route(routePattern: string, over: Partial<LearnedRoute> = {}): LearnedRoute {
  return {
    routePattern,
    tenantId,
    kind: "read",
    state: "eligible",
    extractedData: { products: [{ id: "1" }] },
    candidateKitSchemas: [{ name: "ProductCard", schema: {} }],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId }],
    ...over,
  };
}

function score(routePattern: string, contentParity: number): ParityScore {
  return { routePattern, tenantId, contentParity, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };
}

describe("cut-over writes NOTHING executable to the data repo (T045 guard; NFR-002, Principles 1 & 10)", () => {
  let dir: string;
  let cwd: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-shadow-facts-"));
    cwd = process.cwd();
    // Run from the temp dir so any accidental relative `.ever/` write would land here and be detected.
    process.chdir(dir);
  });
  afterEach(async () => {
    process.chdir(cwd);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("a promote produces NO filesystem side effect (no .ever/, nothing) — storage-only", async () => {
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/products"));
    await storage.appendParity(score("/products", 0.96));
    const ctl = createCutoverController({ storage, tenantId, bar });

    const before = await fs.readdir(dir);
    const cutover = await ctl.promote("/products", "owner@acme.example");
    // The promote succeeded (the route flipped to cut-over IN THE STORE)…
    expect(cutover.routePattern).toBe("/products");
    expect((await storage.getRoutes(tenantId)).find((r) => r.routePattern === "/products")!.state).toBe("cutover");

    // …yet NOTHING was written to disk: no `.ever/`, no corpus dump, no render, no code (NFR-002).
    const after = await fs.readdir(dir);
    expect(after).toEqual(before);
    await expect(fs.access(path.join(dir, ".ever"))).rejects.toThrow();
  });

  it("a DEFAULT controller (no writer) exposes NO data-repo / git / code writer", () => {
    const storage = createShadowStorage({ tenantId });
    const ctl = createCutoverController({ storage, tenantId, bar }) as unknown as Record<string, unknown>;
    // Without a wired `factsWriter` it holds only the contract methods + the additive §35 binder — it
    // has no seam by which it could write `.ever/`. The facts writer is INJECTED (see below), never
    // a built-in vendor wire, so the storage-only default can never silently start writing the repo.
    for (const forbidden of ["commitProjection", "writeDataRepo", "commitFacts", "writeRepo", "writeCode", "git"]) {
      expect(ctl[forbidden]).toBeUndefined();
    }
  });

  it("a WIRED facts writer commits ONLY confirmed facts on cut-over (route config + kit schemas + bound ref)", async () => {
    const commits: CommitInput[] = [];
    const factsWriter: FactsCommitter = {
      async commit(input: CommitInput): Promise<CommitResult> {
        commits.push(input);
        return { sha: "sha1", dataVersion: { ref: "refs/heads/main", hash: "h1" } };
      },
    };
    const storage = createShadowStorage({ tenantId });
    await storage.putRoute(route("/products"));
    await storage.appendParity(score("/products", 0.96));
    const ctl = createCutoverController({
      storage,
      tenantId,
      bar,
      factsWriter,
      author: { name: "owner", email: "owner@acme.example" },
    });

    // Bind a real §35 data source (R3) so the committed facts carry the bound ref (FR-017).
    await ctl.bindDataSource("/products", "datasource:catalog@main");
    await ctl.promote("/products", "owner@acme.example");

    // Exactly one reviewable, facts-only commit — a declarative JSON file under `.ever/shadow/routes/`.
    expect(commits.length).toBe(1);
    const commit = commits[0]!;
    expect(commit.files.length).toBe(1);
    const file = commit.files[0]!;
    expect(file.path).toBe(".ever/shadow/routes/products.json");
    expect("bytes" in file).toBe(true);
    const facts = JSON.parse(new TextDecoder().decode((file as { bytes: Uint8Array }).bytes));
    // FACTS ONLY (FR-017): route config + kit schemas + bound data-source ref.
    expect(facts.routePattern).toBe("/products");
    expect(facts.kind).toBe("read");
    expect(facts.kitSchemas).toEqual([{ name: "ProductCard", schema: {} }]);
    expect(facts.boundDataSourceRef).toBe("datasource:catalog@main");
    // NEVER a render, NEVER a corpus body, NEVER code (NFR-002). The route's `extractedData`
    // (`{ products: [{ id: "1" }] }`) is a corpus artifact and MUST NOT be committed.
    expect(facts.output).toBeUndefined();
    expect(facts.body).toBeUndefined();
    expect(facts.extractedData).toBeUndefined();
    // The extractedData product id is corpus content — it must be absent from the confirmed facts.
    expect(JSON.stringify(facts)).not.toContain('"id":"1"');
    expect(commit.author).toEqual({ name: "owner", email: "owner@acme.example" });
    expect(commit.message).toContain("cut over /products");
  });
});
