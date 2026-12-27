/**
 * T032 — the OPT-IN deploy/sdk escalation (`src/run/deploy.ts` + the optional `route` field).
 *
 * Asserts (FR-023/FR-007):
 *   - the DEFAULT (in-process) emits NO `export const route` in the agent module and reports NO
 *     deploy provisioning — selecting Flue changes no default deploy target (additive);
 *   - opting in (`mode: deploy` / an explicit `route`) emits exactly one `export const route` in the
 *     scaffold AND escalates to a typed `FlueProvisioning`;
 *   - HONEST provisioning: a missing credential/base URL returns a typed `pending` that NAMES the
 *     missing key — never a fabricated URL (P11; the @ever-zero/deploy-vercel precedent);
 *   - a real post-deploy base URL yields `provisioned` carrying that URL (never invented).
 *
 * RED first (TDD): drives `escalateToDeploy` + `renderFlueAgent({ route })` before they are real.
 * Creds-free + offline-deterministic (no network, no @flue/sdk install, no secrets).
 */

import { describe, expect, it } from "vitest";
import { escalateToDeploy, type FlueDeployContext } from "../src/run/deploy.js";
import { renderFlueAgent } from "../src/gen/agent-skeleton.js";

const BASE_FACTS = {
  name: "support",
  model: "anthropic/claude-sonnet-4-6",
  instructions: "Be helpful.",
} as const;

describe("deploy opt-in — the agent module `route` field (FR-023)", () => {
  it("the DEFAULT (no deploy opt-in) emits NO `export const route`", () => {
    const src = renderFlueAgent(BASE_FACTS);
    expect(src).not.toContain("export const route");
  });

  it("opting in (`deploy: true`) emits exactly one `export const route`", () => {
    const src = renderFlueAgent({ ...BASE_FACTS, deploy: true });
    const occurrences = src.split("export const route").length - 1;
    expect(occurrences).toBe(1);
    // Still imports only Flue's PUBLISHED surface (no Flue internal leak even on the deploy leg).
    expect(src).toContain('from "@flue/runtime/node"');
  });

  it("the deploy-route emit is byte-stable for fixed facts (Principle 3)", () => {
    const a = renderFlueAgent({ ...BASE_FACTS, deploy: true });
    const b = renderFlueAgent({ ...BASE_FACTS, deploy: true });
    expect(a).toBe(b);
  });
});

describe("deploy opt-in — escalateToDeploy honest provisioning (FR-007/P11)", () => {
  it("the in-process DEFAULT reports no deploy provisioning (status pending, deploy-not-run)", async () => {
    const ctx: FlueDeployContext = { mode: "in-process", secret: () => undefined };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("deploy-not-run");
    expect(prov.baseUrl).toBeUndefined();
  });

  it("deploy mode with a MISSING credential returns pending NAMING the missing key (never a URL)", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "cloudflare",
      secret: () => undefined, // no creds wired
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("creds-missing");
    expect(prov.missing).toBeDefined();
    expect((prov.missing ?? []).length).toBeGreaterThan(0);
    expect(prov.baseUrl).toBeUndefined(); // NEVER fabricated
  });

  it("a BLANK credential is treated as ABSENT (creds-missing, not a fake provision)", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "node",
      secret: () => "   ", // blank ⇒ absent
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("pending");
    expect(prov.reason).toBe("creds-missing");
  });

  it("deploy mode WITH a real credential + a real post-deploy URL reports provisioned with that URL", async () => {
    const ctx: FlueDeployContext = {
      mode: "deploy",
      deployTarget: "node",
      secret: (name) => (name === "FLUE_DEPLOY_TOKEN" ? "tok-real" : undefined),
      // The honest post-deploy value — supplied by the real deploy run, never invented by the plugin.
      resolveBaseUrl: () => "https://support.example.workers.dev",
    };
    const prov = await escalateToDeploy(ctx);
    expect(prov.status).toBe("provisioned");
    expect(prov.baseUrl).toBe("https://support.example.workers.dev");
  });
});
