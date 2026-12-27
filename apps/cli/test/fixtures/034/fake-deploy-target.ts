/**
 * FakeDeployTarget — an in-test `DeployTargetOps` (T005).
 *
 * Records `repointTo` (promote/rollback re-point) via a spy, and has NO `rebuildOnPromote` member —
 * the contract test asserts there is no rebuild entry point on the promote/rollback path (FR-004,
 * quickstart §2). All host-specific work is canned; no network, no real deploy.
 */

import { vi } from "vitest";
import type {
  DeployFlags,
  DeployTargetOps,
  ImmutableRender,
  InspectReport,
  RenderTrace,
} from "../../../src/ops/contracts.js";

export interface FakeDeployTarget extends DeployTargetOps {
  /** The spy promote/rollback call through — the single re-point entry point (no rebuild). */
  readonly repointTo: ReturnType<typeof vi.fn>;
  /** The render ids passed to deploy(), in order. */
  readonly deployed: ImmutableRender[];
  /** The pending re-point op state (drives repointStatus). */
  pending: { pending: boolean; from?: string; to?: string };
  /** The current production render id (bare rollback reverts to the previous one). */
  productionRenderId: string | null;
  /** The previous production render id (bare rollback target). */
  previousProductionRenderId: string | null;
}

export function makeFakeDeployTarget(over: Partial<FakeDeployTarget> = {}): FakeDeployTarget {
  const deployed: ImmutableRender[] = [];
  const repointTo = vi.fn(async (_renderId: string): Promise<void> => {});

  const target: FakeDeployTarget = {
    repointTo,
    deployed,
    pending: { pending: false },
    productionRenderId: over.productionRenderId ?? "rndr_002",
    previousProductionRenderId: over.previousProductionRenderId ?? "rndr_001",

    async deploy(render: ImmutableRender, _flags: DeployFlags): Promise<{ url: string }> {
      deployed.push(render);
      return { url: `https://fake.zero.ever.co/${render.id}` };
    },

    async promote(renderId: string): Promise<void> {
      // Re-point ONLY — there is no rebuild entry point on this path (FR-004).
      this.pending = { pending: true, from: this.productionRenderId ?? undefined, to: renderId };
      await repointTo(renderId);
      this.previousProductionRenderId = this.productionRenderId;
      this.productionRenderId = renderId;
    },

    async rollback(renderId?: string): Promise<void> {
      const to = renderId ?? this.previousProductionRenderId;
      if (to === null || to === undefined) {
        throw new Error("nothing to roll back to");
      }
      this.pending = { pending: true, from: this.productionRenderId ?? undefined, to };
      await repointTo(to);
      const prev = this.productionRenderId;
      this.productionRenderId = to;
      this.previousProductionRenderId = prev;
    },

    async repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }> {
      return this.pending;
    },

    async *logs(_opts): AsyncIterable<RenderTrace> {
      yield {
        requestId: "req_1",
        route: "/",
        tier: "synthesis",
        cacheHit: false,
        provenance: { model: "fake-model", version: "1.0.0", seed: 7 },
        timestamp: "2026-06-06T00:00:00.000Z",
      };
    },

    async inspect(id: string, _opts): Promise<InspectReport> {
      return {
        render: {
          id,
          env: "production",
          commit: "aaaa111",
          output: "ever.output/",
          pinnedBy: { intent: "homepage", dataVersion: "v1", seed: 7 },
        },
        routes: ["/", "/about"],
        tierMix: { static: 1, synthesis: 1 },
        resolvedProviders: { agent: "fake-model", deploy: "fake-target" },
        buildLog: "fake build log",
      };
    },

    async domains(_action, _domain): Promise<readonly string[]> {
      return ["example.com"];
    },

    async alias(_deployment: string, _domain: string): Promise<void> {},

    ...over,
  };
  return target;
}
