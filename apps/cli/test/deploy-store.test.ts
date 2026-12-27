/**
 * 049-deployments — the local `DeployStore` over `ever.output/deployments.json` (T006; FR-004/
 * FR-006/FR-020). REAL file IO against a temp dir — no mocks, no network, creds-free.
 *
 *   - `record` appends a row (append-only: a duplicate id is rejected, a new event is a new row);
 *   - `update` applies a transition and honors STICKY-TERMINAL (a terminal status never regresses);
 *   - `list` is NEWEST-FIRST, filters by env/limit, and returns `[]` (never throws) when the index
 *     is missing (a usable first-run state) or corrupt;
 *   - `get` rejects the typed `DeploymentNotFoundError` for an unknown/pruned id — never a
 *     fabricated record (NFR-006).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Deployment } from "../src/ops/contracts.js";
import { createLocalDeployStore, DEPLOYMENTS_INDEX } from "../src/ops/deploy-store.js";
import { DeploymentNotFoundError } from "../src/ops/deployment.js";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-deploy-store-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function row(id: string, over: Partial<Deployment> = {}): Deployment {
  return {
    id,
    env: "preview",
    target: "node",
    render: {
      id: `rndr_${id}`,
      env: "preview",
      commit: "aaaa111",
      output: "ever.output/",
      pinnedBy: { intent: "deploy", dataVersion: "v1", seed: 7 },
    },
    status: "queued",
    createdAt: "2026-07-01T00:00:00.000Z",
    source: "cli",
    ...over,
  };
}

describe("createLocalDeployStore — record/update/list/get (FR-004/FR-006)", () => {
  it("record appends a row and persists it under ever.output/deployments.json", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, DEPLOYMENTS_INDEX), "utf8")) as {
      deployments: Deployment[];
    };
    expect(onDisk.deployments).toHaveLength(1);
    expect(onDisk.deployments[0]!.id).toBe("dpl_1");
    // Content-free: the record stores the address, never bytes (I6).
    expect(onDisk.deployments[0]!.render.output).toBe("ever.output/");
  });

  it("record rejects a duplicate id — a new deploy event is a NEW row (append-only)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    await expect(store.record(row("dpl_1"))).rejects.toThrow(/already recorded/);
  });

  it("the same render shipped twice = two rows with DISTINCT deployment ids (FR-002 edge)", async () => {
    const store = createLocalDeployStore(dir);
    const render = row("dpl_a").render;
    await store.record({ ...row("dpl_a"), render });
    await store.record({ ...row("dpl_b"), render });
    const all = await store.list({});
    expect(all).toHaveLength(2);
    expect(all[0]!.render.id).toBe(all[1]!.render.id);
    expect(all[0]!.id).not.toBe(all[1]!.id);
  });

  it("list is NEWEST-FIRST and returns [] on a missing index (first-run, never throws)", async () => {
    const store = createLocalDeployStore(dir);
    expect(await store.list({})).toEqual([]); // no index file at all — honest empty.
    await store.record(row("dpl_old"));
    await store.record(row("dpl_new"));
    const all = await store.list({});
    expect(all.map((d) => d.id)).toEqual(["dpl_new", "dpl_old"]);
  });

  it("list returns [] (never throws) on a CORRUPT index", async () => {
    await fs.mkdir(path.join(dir, "ever.output"), { recursive: true });
    await fs.writeFile(path.join(dir, DEPLOYMENTS_INDEX), "{not json", "utf8");
    const store = createLocalDeployStore(dir);
    expect(await store.list({})).toEqual([]);
  });

  it("list filters by env and honors limit (newest-first)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1", { env: "production" }));
    await store.record(row("dpl_2", { env: "preview" }));
    await store.record(row("dpl_3", { env: "production" }));
    const prod = await store.list({ env: "production" });
    expect(prod.map((d) => d.id)).toEqual(["dpl_3", "dpl_1"]);
    const limited = await store.list({ limit: 1 });
    expect(limited.map((d) => d.id)).toEqual(["dpl_3"]);
  });

  it("get rejects the TYPED DeploymentNotFoundError for an unknown/pruned id (NFR-006)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    await expect(store.get("dpl_gone")).rejects.toBeInstanceOf(DeploymentNotFoundError);
    await expect(store.get("dpl_gone")).rejects.toMatchObject({ code: "deployment-not-found" });
    // A known id resolves the REAL record, never a fabricated one.
    expect((await store.get("dpl_1")).id).toBe("dpl_1");
  });

  it("update applies a transition; update on an unknown id rejects typed-not-found", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    const ready = await store.update("dpl_1", {
      status: "ready",
      readyAt: "2026-07-01T00:00:05.000Z",
      url: "https://fake.zero.ever.co/x",
      provisioning: { status: "provisioned", url: "https://fake.zero.ever.co/x" },
    });
    expect(ready.status).toBe("ready");
    expect(ready.url).toBe("https://fake.zero.ever.co/x");
    expect((await store.get("dpl_1")).status).toBe("ready"); // persisted, not just in-memory.
    await expect(store.update("dpl_gone", { status: "error" })).rejects.toBeInstanceOf(
      DeploymentNotFoundError,
    );
  });

  it("STICKY-TERMINAL (FR-020): a later update never regresses a terminal status", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    await store.update("dpl_1", { status: "error" });
    const after = await store.update("dpl_1", { status: "queued" });
    expect(after.status).toBe("error"); // sticky — the deploy event does not un-finish.
    expect((await store.get("dpl_1")).status).toBe("error");
  });
});
