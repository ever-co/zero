/**
 * @ever-zero/proto-rest — REAL fs tests for the creds-free DEFAULT pipeline (`localDataRepoPipeline`) and
 * its projection engine (`localDataRepoProjection`), exercising the paths the dir-only serve-e2e suite
 * doesn't reach:
 *   - a SINGLE-FILE collection (`<root>/<collection>.json` array) -> readRecordsFromFile (id = index),
 *   - an ABSOLUTE `root` (the `path.isAbsolute` true arm),
 *   - a directory entry that is unreadable (a subdir named like a fact file) -> the `continue` skip,
 *   - the projection over a plan WITH and WITHOUT records (the `?? []` empty arm).
 *
 * Everything is real fs under an OS temp dir + the real pipeline; no model, no network, no mock.
 */

import { afterEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  localDataRepoPipeline,
  localDataRepoProjection,
} from "../src/local-data-repo.js";

const made: string[] = [];
afterEach(async () => {
  while (made.length) await fs.rm(made.pop()!, { recursive: true, force: true });
});

async function tmp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

describe("localDataRepoPipeline.resolve — single-file collection", () => {
  it("reads a <collection>.json array (absolute root), each row id = its index", async () => {
    const root = await tmp("ever-rest-file-");
    await fs.writeFile(
      path.join(root, "jobs.json"),
      JSON.stringify([
        { title: "A", team: "robotics" },
        { title: "B", team: "ml" },
      ]),
      "utf8",
    );
    // root is ABSOLUTE -> the `path.isAbsolute(opts.root)` true arm.
    const pipeline = localDataRepoPipeline({ root });
    const plan = await pipeline.resolve({ collection: "jobs" });
    expect(plan.records.map((r) => r.title)).toEqual(["A", "B"]);
    expect(plan.records.map((r) => r.id)).toEqual(["0", "1"]);
    expect(plan.provenance).toEqual([
      { id: "datarepo:jobs/0", uri: "datarepo:jobs/0" },
      { id: "datarepo:jobs/1", uri: "datarepo:jobs/1" },
    ]);
    expect(plan.dataVersion).toMatch(/^[0-9a-f]{12}$/);
  });

  it("falls back to the index stem when a single-file record declares an EMPTY id (recordId arm)", async () => {
    const root = await tmp("ever-rest-emptyid-");
    await fs.writeFile(
      path.join(root, "jobs.json"),
      JSON.stringify([{ id: "kept", title: "A" }, { id: "", title: "B" }]),
      "utf8",
    );
    const plan = await localDataRepoPipeline({ root }).resolve({ collection: "jobs" });
    expect(plan.records.map((r) => r.id)).toEqual(["kept", "1"]);
  });

  it("applies an equality filter over single-file rows (?team=ml narrows to one)", async () => {
    const root = await tmp("ever-rest-file2-");
    await fs.writeFile(
      path.join(root, "jobs.json"),
      JSON.stringify([
        { title: "A", team: "robotics", remote: true },
        { title: "B", team: "ml", remote: false },
      ]),
      "utf8",
    );
    const plan = await localDataRepoPipeline({ root }).resolve({
      collection: "jobs",
      filters: { team: "ml" },
    });
    expect(plan.records.map((r) => r.title)).toEqual(["B"]);
    // boolean coercion: ?remote=false matches the boolean false fact.
    const remote = await localDataRepoPipeline({ root }).resolve({
      collection: "jobs",
      filters: { remote: "false" },
    });
    expect(remote.records.map((r) => r.title)).toEqual(["B"]);
  });
});

describe("localDataRepoPipeline.resolve — directory collection edge cases", () => {
  it("skips an unreadable directory entry whose name has a fact extension (the continue arm)", async () => {
    const root = await tmp("ever-rest-dir-");
    const dir = path.join(root, "jobs");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ title: "Real" }), "utf8");
    // A SUBDIRECTORY named like a fact file: readdir lists it, but readFile on a dir throws ->
    // readTextIfPresent undefined -> the `continue` skip in readRecordsFromDir.
    await fs.mkdir(path.join(dir, "b.json"), { recursive: true });
    const plan = await localDataRepoPipeline({ root }).resolve({ collection: "jobs" });
    expect(plan.records.map((r) => r.title)).toEqual(["Real"]);
  });

  it("returns an empty plan for an absent collection (locateCollection undefined)", async () => {
    const root = await tmp("ever-rest-empty-");
    const plan = await localDataRepoPipeline({ root }).resolve({ collection: "missing" });
    expect(plan).toEqual({ catalogId: "missing", dataVersion: "", records: [], provenance: [] });
  });

  it("defaults to ./data relative to cwd when no root is given (opts.root ?? '' + default 'data')", async () => {
    // No `root` at all -> `opts.root ?? ""` is "" (not absolute) -> resolves `data` against cwd.
    const base = await tmp("ever-rest-default-");
    const dir = path.join(base, "data", "jobs");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ title: "Default" }), "utf8");
    const plan = await localDataRepoPipeline({ cwd: base }).resolve({ collection: "jobs" });
    expect(plan.records.map((r) => r.title)).toEqual(["Default"]);
  });

  it("resolves a RELATIVE root against the supplied cwd (path.resolve arm)", async () => {
    // A relative `root` ("repo") is resolved against `cwd` -> the `path.resolve(cwd, root)` branch.
    const base = await tmp("ever-rest-rel-");
    const dir = path.join(base, "repo", "jobs");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ title: "Rel" }), "utf8");
    const plan = await localDataRepoPipeline({ root: "repo", cwd: base }).resolve({
      collection: "jobs",
    });
    expect(plan.records.map((r) => r.title)).toEqual(["Rel"]);
  });
});

describe("localDataRepoProjection.project — agent-json with provenance _source", () => {
  it("stamps each record with its datarepo _source pointer", () => {
    const proj = localDataRepoProjection.project(
      { catalogId: "jobs", dataVersion: "x", records: [{ id: "0", title: "A" }], provenance: [] },
      "agent-json",
    );
    expect(proj.contentType).toBe("application/json");
    expect(JSON.parse(proj.body)).toEqual([
      { id: "0", title: "A", _source: "datarepo:jobs/0" },
    ]);
  });

  it("projects an empty body for a plan with no records (the `?? []` arm)", () => {
    const proj = localDataRepoProjection.project(undefined, "agent-json");
    expect(JSON.parse(proj.body)).toEqual([]);
    expect(proj.audience).toBe("agent-json");
  });
});
