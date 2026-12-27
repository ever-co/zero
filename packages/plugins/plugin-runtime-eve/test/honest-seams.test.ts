/**
 * @ever-zero/plugin-runtime-eve · test/honest-seams.test.ts — T044 (honest-seams standing guard).
 *
 * Role under test: the integration NEVER fabricates a base URL, NEVER pretends a service is "ready",
 *   and NEVER fakes a capability. The cross-cutting honest-seams contract, asserted in one place:
 *     - an unreachable / never-healthy service ⇒ FAIL LOUD (a typed not-ready / a thrown attach), the
 *       reachable `baseUrl` is only ever the SAME one probed (no fabricated URL);
 *     - an unsupported / mode-limited capability ⇒ a TYPED descriptor (provided / host-fired), never a
 *       silent no-op or a faked-true (CL-4);
 *     - missing materialized artifacts ⇒ TYPED `pending` with the exact gap, never a faked `satisfied`.
 *
 * FR/CON: FR-006 (gate ready on real health), FR-007 (attach probes; never fabricates a URL), FR-013
 *   (honest capabilities per mode), honest-seams (unreachable ⇒ fail loud; unsupported ⇒ typed
 *   not-provided; missing artifacts ⇒ typed pending). Creds-free + offline.
 *
 * TDD: these are the consolidated invariants the prior units must already satisfy; this guard pins them
 *   so a future regression (a fabricated URL / a faked ready / a faked capability) fails loudly here.
 */

import { describe, expect, it } from "vitest";

import {
  capabilitiesFor,
  createAttachedService,
  eveArtifactStatus,
  waitForHealthy,
} from "../src/index.js";
import type { EveConfig } from "../src/config.js";
import type { EveClientApi, EveHealth, EveSession } from "../src/service/eve-client.js";
import { createFakeEveClient, fakeSecret } from "./fixtures/eve.js";
import { createFakeTargetContext } from "./fixtures/materialize.js";

const ATTACH_CONFIG: EveConfig = Object.freeze({
  mode: "attach",
  sandbox: "just-bash",
  commitGenerated: false,
  baseUrlSecretName: "EVE_BASE_URL",
});

/** A client whose health() always throws — the unreachable transport. */
function unreachableClient(): EveClientApi {
  return {
    async createSession(): Promise<EveSession> {
      throw new Error("unreachable");
    },
    async health(): Promise<EveHealth> {
      throw new Error("ECONNREFUSED");
    },
  };
}

/** A client whose health() always reports not-ok — reachable but never healthy. */
function neverHealthyClient(): EveClientApi {
  return {
    async createSession(): Promise<EveSession> {
      throw new Error("not healthy");
    },
    async health(): Promise<EveHealth> {
      return { ok: false };
    },
  };
}

// --- 1. unreachable / never-healthy ⇒ fail loud; never a fabricated URL ----------

describe("honest-seams — no fabricated base URL / ready state (FR-006/FR-007)", () => {
  it("waitForHealthy echoes ONLY the probed baseUrl on ready (never invents one)", async () => {
    const probed = "http://127.0.0.1:43117/eve/v1";
    const readiness = await waitForHealthy(createFakeEveClient({ healthy: true }), {
      baseUrl: probed,
      maxAttempts: 1,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("ready");
    expect(readiness.baseUrl).toBe(probed);
  });

  it("a never-healthy service reports a TYPED unhealthy (never a faked ready)", async () => {
    const readiness = await waitForHealthy(neverHealthyClient(), {
      baseUrl: "http://127.0.0.1:1/eve/v1",
      maxAttempts: 2,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("unhealthy");
    // honest-seams: the result is typed and never carries a different/invented URL.
    expect(readiness.baseUrl).toBe("http://127.0.0.1:1/eve/v1");
  });

  it("an unreachable transport reports a TYPED unreachable with a reason (never ready)", async () => {
    const readiness = await waitForHealthy(unreachableClient(), {
      baseUrl: "http://127.0.0.1:1/eve/v1",
      maxAttempts: 2,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("unreachable");
    expect(readiness.state === "unreachable" && readiness.reason.length).toBeGreaterThan(0);
  });

  it("attach FAILS LOUD on an unreachable service and never exposes a fabricated URL", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => unreachableClient(),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 2, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow();
    // baseUrl must NOT yield a fabricated value before a successful attach.
    expect(() => service.baseUrl).toThrow();
  });

  it("attach FAILS LOUD when the base-URL secret is absent (no default URL invented)", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => createFakeEveClient({ healthy: true }),
      resolveSecret: fakeSecret({ EVE_BASE_URL: "" }), // blank ⇒ absent
    });
    await expect(service.startOrAttach()).rejects.toThrow(/EVE_BASE_URL/);
  });
});

// --- 2. unsupported / mode-limited capability ⇒ typed, never faked --------------

describe("honest-seams — capabilities are typed + honest per mode (FR-013; CL-4)", () => {
  it("attach/remote schedules are PRESENT but honestly host-fired (never silently dropped)", () => {
    for (const mode of ["attach", "remote"] as const) {
      const caps = capabilitiesFor({ ...ATTACH_CONFIG, mode });
      expect(caps.schedules.provided).toBe(true);
      const detail = caps.schedules.detail as { firedBy?: string } | undefined;
      expect(detail?.firedBy).toBe("host");
    }
  });

  it("subprocess schedules are present + Ever Zero-supervised (a real, not faked, owner)", () => {
    const caps = capabilitiesFor({ ...ATTACH_CONFIG, mode: "subprocess" });
    expect(caps.schedules.provided).toBe(true);
    const detail = caps.schedules.detail as { firedBy?: string } | undefined;
    expect(detail?.firedBy).toBe("ever-supervised");
  });
});

// --- 3. missing materialized artifacts ⇒ typed pending, never faked satisfied ----

describe("honest-seams — missing artifacts ⇒ typed pending (FR-004; no faked satisfied)", () => {
  const ctx = createFakeTargetContext;

  it("with materialization OFF and no existing agent/, reports TYPED pending with the gap", () => {
    const status = eveArtifactStatus({ ctx: ctx() });
    expect(status.state).toBe("pending");
    if (status.state === "pending") {
      expect(status.missing.length).toBeGreaterThan(0);
      // It never claims satisfied while artifacts are absent (honest-seams).
      expect(status.target.name).toContain("eve");
    }
  });

  it("only the GAP is reported pending — an existing artifact is used as-is (never re-requested)", () => {
    const all = eveArtifactStatus({ ctx: ctx() });
    expect(all.state).toBe("pending");
    if (all.state !== "pending") return;
    // Mark every-but-one artifact as already present; the gap must shrink to exactly that one.
    const [first, ...rest] = all.missing;
    const status = eveArtifactStatus({ ctx: ctx(), existing: rest });
    expect(status.state).toBe("pending");
    if (status.state === "pending") {
      expect(status.missing).toEqual([first]);
    }
  });
});
