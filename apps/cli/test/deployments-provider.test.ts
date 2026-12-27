/**
 * 049-deployments — the creds-free DEFAULT `DeploymentsProvider` over the local `DeployStore`
 * (T009; FR-003/FR-004/FR-018/FR-024, I1/I9).
 *
 *   - a READ-ONLY provider (list/get, no promote/rollback) is a VALID, complete provider (I1);
 *   - `list` is newest-first over the locally-recorded rows and `[]` on an empty store (the honest
 *     first-run state — zero cloud credentials involved anywhere);
 *   - `get` rejects typed-not-found for an unknown id (NFR-006);
 *   - `current(env)` exposes the shipped current-pointer default (FR-010/FR-018): `latest` =
 *     newest ready; `current` = the alias target (the newest ready row carrying an alias);
 *     `rolledBack` when they differ — production serving an OLDER deployment is shown distinctly.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Deployment } from "../src/ops/contracts.js";
import { createLocalDeployStore } from "../src/ops/deploy-store.js";
import { createDefaultDeploymentsProvider } from "../src/ops/default-deployments-provider.js";
import { DeploymentNotFoundError } from "../src/ops/deployment.js";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-deployments-provider-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function row(id: string, over: Partial<Deployment> = {}): Deployment {
  return {
    id,
    env: "production",
    target: "node",
    render: {
      id: `rndr_${id}`,
      env: "production",
      commit: `commit_${id}`,
      output: "ever.output/",
      pinnedBy: { intent: "deploy", dataVersion: "v1", seed: 7 },
    },
    status: "ready",
    createdAt: "2026-07-01T00:00:00.000Z",
    readyAt: "2026-07-01T00:00:05.000Z",
    source: "cli",
    ...over,
  };
}

describe("createDefaultDeploymentsProvider — read-first over the local store (FR-024/I9)", () => {
  it("is the creds-free local default: backedBy marker + READ-ONLY (no promote/rollback) is valid (I1)", async () => {
    const provider = createDefaultDeploymentsProvider({ cwd: dir });
    expect(provider.backedBy).toBe("local-deploy-store");
    expect(provider.promote).toBeUndefined();
    expect(provider.rollback).toBeUndefined();
    // A read-only provider still answers the REQUIRED read surface.
    expect(await provider.list({})).toEqual([]);
  });

  it("list returns the recorded history newest-first; an empty store is an honest [] (FR-004)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_old"));
    await store.record(row("dpl_new"));
    const provider = createDefaultDeploymentsProvider({ store });
    const rows = await provider.list({});
    expect(rows.map((d) => d.id)).toEqual(["dpl_new", "dpl_old"]);
    const filtered = await provider.list({ env: "preview" });
    expect(filtered).toEqual([]); // an env with no history is an honest empty list, never a throw.
  });

  it("get resolves a recorded row and rejects TYPED not-found for an unknown id (NFR-006)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_1"));
    const provider = createDefaultDeploymentsProvider({ store });
    expect((await provider.get("dpl_1")).id).toBe("dpl_1");
    await expect(provider.get("dpl_pruned")).rejects.toBeInstanceOf(DeploymentNotFoundError);
  });

  it("current(env): latest = newest ready; no alias ⇒ current = latest, rolledBack = false", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_old"));
    await store.record(row("dpl_new"));
    const provider = createDefaultDeploymentsProvider({ store });
    const pointer = await provider.current!("production");
    expect(pointer.latest?.id).toBe("dpl_new");
    expect(pointer.current?.id).toBe("dpl_new");
    expect(pointer.rolledBack).toBe(false);
  });

  it("current(env): an OLDER aliased row is the alias target ⇒ rolledBack = true (FR-018)", async () => {
    const store = createLocalDeployStore(dir);
    // The rolled-back pair: production was re-pointed at the OLDER deployment (it carries the
    // alias); the newest ready one is no longer serving.
    await store.record(row("dpl_old", { aliasedAs: ["example.com"] }));
    await store.record(row("dpl_new"));
    const provider = createDefaultDeploymentsProvider({ store });
    const pointer = await provider.current!("production");
    expect(pointer.latest?.id).toBe("dpl_new");
    expect(pointer.current?.id).toBe("dpl_old");
    expect(pointer.rolledBack).toBe(true);
  });

  it("current(env): non-ready rows never become the pointer (a queued/error deploy is not live)", async () => {
    const store = createLocalDeployStore(dir);
    await store.record(row("dpl_ok"));
    await store.record(row("dpl_err", { status: "error", readyAt: undefined }));
    await store.record(row("dpl_q", { status: "queued", readyAt: undefined }));
    const provider = createDefaultDeploymentsProvider({ store });
    const pointer = await provider.current!("production");
    expect(pointer.latest?.id).toBe("dpl_ok");
    expect(pointer.current?.id).toBe("dpl_ok");
  });

  it("an empty env yields a null pointer pair (nothing live, honestly)", async () => {
    const provider = createDefaultDeploymentsProvider({ cwd: dir });
    const pointer = await provider.current!("preview");
    expect(pointer).toEqual({ env: "preview", current: null, latest: null, rolledBack: false });
  });
});
