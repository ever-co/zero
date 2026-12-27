/**
 * @ever-zero/plugin-runtime-eve · test/health.test.ts — RED-first for T023 (service/health.ts).
 *
 * Asserts the honest readiness probe shared by supervise + attach (FR-006/FR-007; honest-seams):
 *   - `waitForHealthy` gates "ready" on the REAL `/eve/v1` health via the FAKE {@link EveClientApi};
 *   - a healthy client resolves to `{ state: "ready", baseUrl }` (the SAME baseUrl probed — never a
 *     fabricated URL);
 *   - an unhealthy client (health returns `{ ok: false }`) eventually reports a typed `unhealthy`
 *     after the bounded retry budget — it NEVER fabricates a ready state;
 *   - an UNREACHABLE client (health() throws) reports a typed `unreachable` with a reason, never throws
 *     as-ready;
 *   - the probe is bounded (maxAttempts) and honours an aborted signal.
 *
 * Creds-free + offline: drives the scripted FAKE client only (no real `eve start`, no network).
 * RED until T023 replaces the NotImplemented stub.
 */

import { describe, expect, it } from "vitest";

import { waitForHealthy } from "../src/index.js";
import type { EveClientApi, EveHealth, EveSession } from "../src/service/eve-client.js";
import { createFakeEveClient } from "./fixtures/eve.js";

/** A client whose `health()` always throws (the unreachable transport path). */
function unreachableClient(message = "ECONNREFUSED 127.0.0.1:43117"): EveClientApi {
  return {
    async createSession(): Promise<EveSession> {
      throw new Error("not used");
    },
    async health(): Promise<EveHealth> {
      throw new Error(message);
    },
  };
}

/** A client that is unhealthy for the first `n` probes, then healthy (the slow-boot path). */
function flakyClient(unhealthyProbes: number): EveClientApi & { readonly probes: () => number } {
  let probes = 0;
  return {
    probes: () => probes,
    async createSession(): Promise<EveSession> {
      throw new Error("not used");
    },
    async health(): Promise<EveHealth> {
      probes += 1;
      return { ok: probes > unhealthyProbes };
    },
  };
}

describe("service/health — waitForHealthy (FR-006; honest readiness)", () => {
  it("reports ready against a healthy client, echoing the probed baseUrl (no fabricated URL)", async () => {
    const client = createFakeEveClient({ healthy: true });
    const baseUrl = "http://127.0.0.1:43117/eve/v1";
    const readiness = await waitForHealthy(client, { baseUrl, maxAttempts: 3, intervalMs: 0 });
    expect(readiness.state).toBe("ready");
    expect(readiness.baseUrl).toBe(baseUrl);
    expect(client.healthChecks).toBeGreaterThanOrEqual(1);
  });

  it("polls until a slow-booting service becomes healthy, then reports ready", async () => {
    const client = flakyClient(2);
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 5,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("ready");
    expect(client.probes()).toBe(3); // 2 unhealthy + 1 healthy
  });

  it("reports a typed `unhealthy` after the budget when health never becomes ok (never faked)", async () => {
    const client = createFakeEveClient({ healthy: false });
    const baseUrl = "http://127.0.0.1:43117/eve/v1";
    const readiness = await waitForHealthy(client, { baseUrl, maxAttempts: 3, intervalMs: 0 });
    expect(readiness.state).toBe("unhealthy");
    expect(readiness.baseUrl).toBe(baseUrl);
    if (readiness.state === "unhealthy") expect(readiness.reason).toBeTruthy();
    expect(client.healthChecks).toBe(3);
  });

  it("reports a typed `unreachable` when the transport throws (never throws-as-ready)", async () => {
    const baseUrl = "http://127.0.0.1:1/eve/v1";
    const readiness = await waitForHealthy(unreachableClient(), {
      baseUrl,
      maxAttempts: 2,
      intervalMs: 0,
    });
    expect(readiness.state).toBe("unreachable");
    expect(readiness.baseUrl).toBe(baseUrl);
    if (readiness.state === "unreachable") expect(readiness.reason).toContain("ECONNREFUSED");
  });

  it("stops early and reports unreachable when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = createFakeEveClient({ healthy: false });
    const readiness = await waitForHealthy(client, {
      baseUrl: "http://127.0.0.1:43117/eve/v1",
      maxAttempts: 10,
      intervalMs: 1000,
      signal: controller.signal,
    });
    expect(readiness.state).toBe("unreachable");
    // Aborted before exhausting the budget — far fewer than 10 probes.
    expect(client.healthChecks).toBeLessThan(10);
  });
});
