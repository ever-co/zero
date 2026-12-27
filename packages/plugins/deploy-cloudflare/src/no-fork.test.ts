/**
 * @ever-zero/deploy-cloudflare — NFR-001 "no fork" contract (R3 v2 surface, feature 031 §15.4).
 *
 * The watch DECISION (classify → decideAction → decide) is implemented ONCE in `@ever-zero/runtime`
 * (`src/watch/decision.ts`); every `deploy-*` adapter MUST delegate to that single policy so it is
 * never forked per target (NFR-001, FR-008; §15.3/§15.4 "same decision, different transport").
 *
 * This test asserts that contract for the Cloudflare package WITHOUT touching any external system
 * (no model, git, network, fs, KV, Clerk, Prisma, MCP — the only seams are in-test fakes / vi.fn):
 *   1. the `decide`/`decideAction` this package re-exports are the SAME function references as the
 *      ones in `@ever-zero/runtime` (referential identity ⇒ a literal re-export, not a copy/fork);
 *   2. the per-target TRANSPORT adapter's `edge.decide()` delegates to that one shared decision —
 *      it returns byte-identical actions to a direct `@ever-zero/runtime` call for the same push.
 */

import { describe, expect, it, vi } from "vitest";

import {
  decideWatch as runtimeDecide,
  decideWatchAction as runtimeDecideAction,
} from "@ever-zero/runtime";

// The package's public R3 v2 surface (re-exported through index → watch-contract → @ever-zero/runtime).
import plugin, {
  cloudflareTarget,
  decideWatchAction as cfDecide,
  decideWatchActionFromClassification as cfDecideAction,
} from "./index.js";
import { DeployTargetRef } from "@ever-zero/plugin";
import { createCloudflareWatchEdge, CLOUDFLARE_WATCH_SECRETS } from "./watch-edge.js";
import type { WorkersKvNamespace } from "./watch-edge.js";
import type { PushEvent, RouteDependencyGraph } from "./watch-contract.js";

// --- in-test fakes (no IO: no network, no KV, no secrets store) -----------------

/** A KNOWN dependency graph: `content/about.md` grounds the `/about` route. */
function knownDeps(): RouteDependencyGraph {
  return {
    routesForDataKey: (key) => (key === "content/about.md" ? ["/about"] : []),
    isKnownFor: () => true,
  };
}

/** A fake KV namespace: never reached by decide(), stubbed only to satisfy the seam. */
const noopKv: WorkersKvNamespace = { delete: vi.fn(async () => undefined) };

const contentPush: PushEvent = {
  headSha: "9f2ac1",
  ref: "refs/heads/main",
  repo: { owner: "acme", name: "site-data" },
  files: { added: [], modified: ["content/about.md"], removed: [] },
};

const structuralPush: PushEvent = {
  headSha: "deadbeef",
  ref: "refs/heads/main",
  repo: { owner: "acme", name: "site-data" },
  files: { added: ["content/new-section/index.md"], modified: ["ever.yml"], removed: [] },
};

// --- 1. referential identity: the re-export IS the one runtime decision (no fork) ---

describe("deploy-cloudflare — re-exports the ONE shared @ever-zero/runtime decision (NFR-001, no fork)", () => {
  it("decideWatchAction is referentially === @ever-zero/runtime's decide (a re-export, not a copy)", () => {
    expect(cfDecide).toBe(runtimeDecide);
  });

  it("decideWatchActionFromClassification is === @ever-zero/runtime's decideAction", () => {
    expect(cfDecideAction).toBe(runtimeDecideAction);
  });
});

// --- 2. the Cloudflare TRANSPORT adapter delegates to that one shared decision ---

describe("deploy-cloudflare — the transport adapter's decide() delegates to the shared policy (FR-008)", () => {
  function makeEdge() {
    return createCloudflareWatchEdge({
      // secrets/kv/fetch are never reached by decide(); stubbed only to satisfy the seam (no IO).
      secrets: { resolve: vi.fn(async (name: string) => `value-of:${name}`) },
      kv: noopKv,
      deps: knownDeps(),
      fetch: vi.fn() as unknown as typeof fetch,
    });
  }

  it("a content push yields exactly the runtime decision (same input ⇒ same action)", () => {
    const viaEdge = makeEdge().decide(contentPush);
    const viaRuntime = runtimeDecide(contentPush, knownDeps(), CLOUDFLARE_WATCH_SECRETS);
    expect(viaEdge).toEqual(viaRuntime);
    expect(viaEdge.kind).toBe("revalidate");
  });

  it("a structural push yields exactly the runtime decision (rebake by name, FR-014/FR-020)", () => {
    const viaEdge = makeEdge().decide(structuralPush);
    const viaRuntime = runtimeDecide(structuralPush, knownDeps(), CLOUDFLARE_WATCH_SECRETS);
    expect(viaEdge).toEqual(viaRuntime);
    expect(viaEdge.kind).toBe("rebake");
  });
});

// --- 3. M0 (DONE): the rich DeployTarget contract now lives in @ever-zero/core ---

describe("deploy-cloudflare — M0: DeployTargetRef provider is cloudflareTarget directly", () => {
  it("M0: DeployTargetRef provider is cloudflareTarget directly (no loose-placeholder adapter)", () => {
    const [registration] = plugin.provides ?? [];
    // The token the plugin binds is the rich socket (`ProviderRef<DeployTarget>` over @ever-zero/core).
    expect(registration?.ref).toBe(DeployTargetRef);
    // The impl IS the rich `cloudflareTarget` itself (referential identity) — not a loose
    // `{ deploy(artifact, opts) }` placeholder wrapper.
    expect(registration?.impl).toBe(cloudflareTarget);
    expect(cloudflareTarget.name).toBe("cloudflare");
    // The rich `deploy(ctx: DeployContext)` is unary (one arg), NOT the loose `deploy(artifact, opts)`.
    expect(cloudflareTarget.deploy).toHaveLength(1);
  });
});
