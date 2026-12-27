/**
 * 049-deployments — the canonical `Deployment` model invariants (T005; spec.md I1–I7).
 *
 *   - UNION (FR-001): a row carries every `ImmutableRender` field (via `render`) + every
 *     `DeployResult` field (`target`/`url?`/`provisioning?`) + the NEW
 *     `status`/`createdAt`/`readyAt?`/`source`/`aliasedAs?`.
 *   - TWO-AXES (FR-008): `status: 'ready'` + `provisioning: pending` is a VALID row — the build
 *     lifecycle and the url knowledge are independent signals; `url` is absent in that case.
 *   - ID-DISTINCT (FR-002): `id !== render.id` is allowed (1 render : N deployments) and the
 *     minted id is structurally distinct from a render id.
 *   - STICKY-TERMINAL (FR-020): a terminal status never regresses to `queued`/`building`.
 *   - HONESTY (NFR-006): a `url` alongside `provisioning: pending` is rejected — never a
 *     fabricated link; `readyAt` present implies the row reached `ready` (I7).
 */

import { describe, expect, it } from "vitest";
import type { Deployment } from "../src/ops/contracts.js";
import { TERMINAL_DEPLOYMENT_STATUSES } from "../src/ops/contracts.js";
import {
  applyDeploymentUpdate,
  assertHonestDeployment,
  DishonestDeploymentError,
  isTerminalDeploymentStatus,
  mintDeploymentId,
} from "../src/ops/deployment.js";

/** A golden `ready` + `provisioned` row — the full union populated. */
function readyRow(over: Partial<Deployment> = {}): Deployment {
  return {
    id: "dpl_11111111-aaaa-bbbb-cccc-000000000001",
    env: "production",
    target: "node",
    render: {
      id: "rndr_001",
      env: "production",
      commit: "aaaa111",
      output: "ever.output/",
      pinnedBy: { intent: "homepage", dataVersion: "v1", seed: 7 },
    },
    status: "ready",
    provisioning: { status: "provisioned", url: "https://fake.zero.ever.co/rndr_001" },
    url: "https://fake.zero.ever.co/rndr_001",
    createdAt: "2026-07-01T00:00:00.000Z",
    readyAt: "2026-07-01T00:00:05.000Z",
    source: "cli",
    aliasedAs: ["production"],
    ...over,
  };
}

describe("Deployment — the additive union (FR-001)", () => {
  it("carries the ImmutableRender fragment (via render) + the DeployResult fragment + the NEW lifecycle fields", () => {
    const d = readyRow();
    // ImmutableRender fragment — nothing dropped or narrowed (I1).
    expect(d.render.id).toBe("rndr_001");
    expect(d.render.commit).toBe("aaaa111");
    expect(d.render.output).toBe("ever.output/"); // content-free: the literal dir, never bytes (I6).
    expect(d.render.pinnedBy).toEqual({ intent: "homepage", dataVersion: "v1", seed: 7 });
    // DeployResult fragment.
    expect(d.target).toBe("node");
    expect(d.url).toBe("https://fake.zero.ever.co/rndr_001");
    expect(d.provisioning).toEqual({ status: "provisioned", url: "https://fake.zero.ever.co/rndr_001" });
    // NEW lifecycle fields.
    expect(d.status).toBe("ready");
    expect(d.createdAt).toBe("2026-07-01T00:00:00.000Z");
    expect(d.readyAt).toBe("2026-07-01T00:00:05.000Z");
    expect(d.source).toBe("cli");
    expect(d.aliasedAs).toEqual(["production"]);
  });

  it("TWO-AXES (FR-008/I2): status 'ready' + provisioning 'pending' is a VALID row with url ABSENT", () => {
    const d = readyRow({
      provisioning: { status: "pending", reason: "publish-not-run" },
      url: undefined,
    });
    expect(() => assertHonestDeployment(d)).not.toThrow();
    expect(d.status).toBe("ready");
    expect(d.provisioning).toEqual({ status: "pending", reason: "publish-not-run" });
    expect(d.url).toBeUndefined();
  });

  it("ID-DISTINCT (FR-002/I5): id !== render.id is allowed; the minted id is its own opaque id", () => {
    const d = readyRow();
    expect(d.id).not.toBe(d.render.id);
    const minted = mintDeploymentId();
    expect(minted).toMatch(/^dpl_[0-9a-f-]{36}$/);
    expect(minted).not.toBe(mintDeploymentId()); // opaque + unique per event.
  });
});

describe("honesty rule (NFR-006/I3) + readyAt (FR-020/I7)", () => {
  it("rejects a fabricated url alongside a pending provisioning state", () => {
    const dishonest = readyRow({
      provisioning: { status: "pending", reason: "upload-failed" },
      // url left populated by readyRow → a fabricated link for a pending provisioning.
    });
    expect(() => assertHonestDeployment(dishonest)).toThrow(DishonestDeploymentError);
  });

  it("rejects readyAt on a non-terminal row (timestamps never lead the lifecycle)", () => {
    const early = readyRow({ status: "queued", provisioning: undefined, url: undefined });
    expect(() => assertHonestDeployment(early)).toThrow(DishonestDeploymentError);
  });

  it("accepts readyAt on a row that reached ready (and on a later terminal transition)", () => {
    expect(() => assertHonestDeployment(readyRow())).not.toThrow();
    expect(() =>
      assertHonestDeployment(readyRow({ status: "canceled" })),
    ).not.toThrow(); // ready once, then canceled — the timestamp is kept.
  });
});

describe("sticky-terminal transitions (FR-020/I4)", () => {
  it("a terminal status never regresses to queued/building on a later update", () => {
    for (const terminal of TERMINAL_DEPLOYMENT_STATUSES) {
      const row = readyRow({
        status: terminal,
        ...(terminal !== "ready" ? {} : {}),
      });
      const afterQueued = applyDeploymentUpdate(row, { status: "queued" });
      expect(afterQueued.status).toBe(terminal);
      const afterBuilding = applyDeploymentUpdate(row, { status: "building" });
      expect(afterBuilding.status).toBe(terminal);
    }
  });

  it("a non-terminal row still transitions forward (queued → ready stamps readyAt)", () => {
    const queued = readyRow({
      status: "queued",
      provisioning: undefined,
      url: undefined,
      readyAt: undefined,
    });
    const ready = applyDeploymentUpdate(queued, {
      status: "ready",
      readyAt: "2026-07-01T00:00:09.000Z",
      url: "https://fake.zero.ever.co/rndr_001",
      provisioning: { status: "provisioned", url: "https://fake.zero.ever.co/rndr_001" },
    });
    expect(ready.status).toBe("ready");
    expect(ready.readyAt).toBe("2026-07-01T00:00:09.000Z");
    expect(ready.url).toBe("https://fake.zero.ever.co/rndr_001");
    // Pure: the input row is untouched.
    expect(queued.status).toBe("queued");
  });

  it("isTerminalDeploymentStatus matches exactly the terminal set", () => {
    expect(isTerminalDeploymentStatus("ready")).toBe(true);
    expect(isTerminalDeploymentStatus("error")).toBe(true);
    expect(isTerminalDeploymentStatus("canceled")).toBe(true);
    expect(isTerminalDeploymentStatus("queued")).toBe(false);
    expect(isTerminalDeploymentStatus("building")).toBe(false);
    expect(isTerminalDeploymentStatus("unknown")).toBe(false);
  });
});
