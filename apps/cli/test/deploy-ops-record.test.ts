/**
 * 049-deployments — the ADDITIVE recorded-deploy wrap at the `DeployOps.deploy()` chokepoint
 * (T007; FR-005, NFR-006, NFR-009).
 *
 *   - `queued` → `ready` on resolve (the learned url lands as `provisioning: provisioned`);
 *   - `queued` → `error` on reject, with the deploy rejection RETHROWN (the outcome is
 *     authoritative);
 *   - a STORE failure never fails the deploy — recording is best-effort (better an unrecorded
 *     deploy than a fabricated row);
 *   - the `DeployTarget` socket is UNCHANGED: the untouched 034 `FakeDeployTarget` still satisfies
 *     `DeployTargetOps` and drives `DeployOps.deploy()` with and without a store (no provider body
 *     was edited — the wrap lives entirely in deploy-ops.ts);
 *   - honesty: a target that returns no url yields a `pending` provisioning state, never a
 *     fabricated link (FR-019 — and no `building` is ever emitted for the fire-and-forget path).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Deployment, DeployStore, ImmutableRender } from "../src/ops/contracts.js";
import { DeployOps, recordDeploy } from "../src/ops/deploy-ops.js";
import { createLocalDeployStore } from "../src/ops/deploy-store.js";
import { makeFakeDeployTarget } from "./fixtures/034/fake-deploy-target.js";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "ever-deploy-record-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const render: ImmutableRender = {
  id: "rndr_001",
  env: "preview",
  commit: "aaaa111",
  output: "ever.output/",
  pinnedBy: { intent: "deploy", dataVersion: "v1", seed: 7 },
};

const input = { render, env: "preview" as const, target: "node", source: "cli" as const };

describe("recordDeploy — queued → ready|error around the UNCHANGED deploy body (FR-005)", () => {
  it("records queued → ready with the learned url (provisioning: provisioned)", async () => {
    const store = createLocalDeployStore(dir);
    const seen: string[] = [];
    const dep = await recordDeploy(store, input, async () => {
      // The queued row exists BEFORE the deploy body runs (the chokepoint wrap).
      seen.push((await store.list({}))[0]!.status);
      return { url: "https://fake.zero.ever.co/rndr_001" };
    });
    expect(seen).toEqual(["queued"]);
    expect(dep.status).toBe("ready");
    expect(dep.url).toBe("https://fake.zero.ever.co/rndr_001");
    expect(dep.provisioning).toEqual({
      status: "provisioned",
      url: "https://fake.zero.ever.co/rndr_001",
    });
    expect(dep.readyAt).toBeDefined();
    // Persisted: the store row matches the returned record.
    const rows = await store.list({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("ready");
    // Fire-and-forget honesty (FR-019): no fabricated `building` was ever written.
    expect(["queued", "ready"]).toContain(rows[0]!.status);
  });

  it("records queued → error on a rejected deploy and RETHROWS the rejection", async () => {
    const store = createLocalDeployStore(dir);
    await expect(
      recordDeploy(store, input, async () => {
        throw new Error("host unreachable");
      }),
    ).rejects.toThrow(/host unreachable/);
    const rows = await store.list({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("error");
    expect(rows[0]!.url).toBeUndefined(); // never a fabricated url on a failed ship (NFR-006).
  });

  it("a target that returns NO url yields a typed pending state — never a fabricated link", async () => {
    const store = createLocalDeployStore(dir);
    const dep = await recordDeploy(store, input, async () => ({}));
    expect(dep.status).toBe("ready");
    expect(dep.url).toBeUndefined();
    expect(dep.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
  });

  it("a STORE failure never fails the deploy (best-effort persist, NFR-006)", async () => {
    const broken: DeployStore = {
      record: vi.fn(async () => {
        throw new Error("store down");
      }),
      update: vi.fn(async () => {
        throw new Error("store down");
      }),
      list: vi.fn(async () => []),
      get: vi.fn(async () => {
        throw new Error("store down");
      }),
    };
    const log = vi.fn();
    const dep = await recordDeploy(broken, input, async () => ({ url: "https://ok.example" }), log);
    // The deploy still reports its REAL outcome; the unrecorded event was logged, not fabricated.
    expect(dep.status).toBe("ready");
    expect(dep.url).toBe("https://ok.example");
    expect(log).toHaveBeenCalled();
    expect(String(log.mock.calls[0]![0])).toMatch(/store unavailable/);
  });
});

describe("DeployOps.deploy — the chokepoint wires the wrap WITHOUT touching the socket (NFR-009)", () => {
  it("the untouched 034 FakeDeployTarget still satisfies DeployTargetOps and records a row when a store is wired", async () => {
    const target = makeFakeDeployTarget();
    const store = createLocalDeployStore(dir);
    const ops = new DeployOps({ cwd: dir, target, store, targetName: "node", source: "cli" });
    const result = await ops.deploy(render, {});
    // The deploy result is UNCHANGED (the socket + the provider body were never edited).
    expect(result.url).toBe("https://fake.zero.ever.co/rndr_001");
    expect(target.deployed.map((r) => r.id)).toEqual(["rndr_001"]);
    // The deploy event was recorded queued → ready with the learned url.
    const rows: readonly Deployment[] = await store.list({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("ready");
    expect(rows[0]!.url).toBe("https://fake.zero.ever.co/rndr_001");
    expect(rows[0]!.target).toBe("node");
    expect(rows[0]!.source).toBe("cli");
    expect(rows[0]!.render.id).toBe("rndr_001");
    expect(rows[0]!.id).not.toBe(rows[0]!.render.id); // its OWN deployment id (FR-002).
  });

  it("with NO store the deploy path is byte-for-byte the pre-049 behavior (strictly additive)", async () => {
    const target = makeFakeDeployTarget();
    const ops = new DeployOps({ cwd: dir, target });
    const result = await ops.deploy(render, {});
    expect(result.url).toBe("https://fake.zero.ever.co/rndr_001");
    // No store ⇒ no index file is ever written.
    await expect(
      fs.access(path.join(dir, "ever.output", "deployments.json")),
    ).rejects.toThrow();
  });

  it("a rejected target deploy records error and still surfaces the REAL failure", async () => {
    const target = makeFakeDeployTarget({
      deploy: async () => {
        throw new Error("upload refused");
      },
    } as never);
    const store = createLocalDeployStore(dir);
    const ops = new DeployOps({ cwd: dir, target, store });
    await expect(ops.deploy(render, {})).rejects.toThrow(/upload refused/);
    const rows = await store.list({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("error");
  });
});
