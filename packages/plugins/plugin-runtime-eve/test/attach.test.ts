/**
 * @ever-zero/plugin-runtime-eve · test/attach.test.ts — T013 (RED-first) for T025.
 *
 * Asserts the attach / remote run topologies (FR-007, acceptance #5, edge "unreachable"):
 *   - `createAttachedService` does NOT spawn; it connects the client to `EVE_BASE_URL` (resolved BY
 *     NAME, P9) + an optional bearer (by name) and verifies health/info;
 *   - an UNREACHABLE base URL FAILS LOUD and NO URL is fabricated;
 *   - a MISSING `EVE_BASE_URL` secret fails loud (the plugin never invents an origin);
 *   - `remote` drives the SAME client path as attach;
 *   - `stop()` is a NO-OP — an attached service is never owned and never stopped;
 *   - `authHeaders()` surfaces the by-name route bearer (value resolved by name; never inlined).
 *
 * Creds-free + offline: injects the FAKE EveClientApi (no real `eve`, no network).
 * RED until T025 replaces the NotImplemented stub.
 */

import { describe, expect, it } from "vitest";

import { createAttachedService } from "../src/index.js";
import type { EveConfig } from "../src/config.js";
import type { EveClientApi, EveClientOptions, EveHealth, EveSession } from "../src/service/eve-client.js";
import { createFakeEveClient, fakeSecret } from "./fixtures/eve.js";

const ATTACH_CONFIG: EveConfig = Object.freeze({
  mode: "attach",
  sandbox: "just-bash",
  commitGenerated: false,
  baseUrlSecretName: "EVE_BASE_URL",
});

const REMOTE_CONFIG: EveConfig = Object.freeze({ ...ATTACH_CONFIG, mode: "remote" });

/** A client whose health() always throws (the unreachable transport). */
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

describe("service/attach — createAttachedService (FR-007; connect, never spawn)", () => {
  it("connects to EVE_BASE_URL by name + verifies health (no spawn)", async () => {
    let seenOptions: EveClientOptions | undefined;
    const client = createFakeEveClient({ healthy: true });
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: (o) => {
        seenOptions = o;
        return client;
      },
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    expect(seenOptions?.baseUrl).toBe("http://127.0.0.1:43117/eve/v1");
    expect(service.baseUrl).toBe("http://127.0.0.1:43117/eve/v1");
    expect(client.healthChecks).toBeGreaterThanOrEqual(1);
  });

  it("presents the route bearer header resolved BY NAME (never inlined)", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => createFakeEveClient({ healthy: true }),
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    const headers = service.authHeaders();
    const value = Object.values(headers).join(" ");
    expect(value).toContain("fake-route-bearer");
  });

  it("FAILS LOUD and fabricates NO URL when the base-URL secret is absent", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => createFakeEveClient({ healthy: true }),
      // EVE_BASE_URL deliberately absent (blank ⇒ absent).
      resolveSecret: fakeSecret({ EVE_BASE_URL: "" }),
    });
    await expect(service.startOrAttach()).rejects.toThrow(/EVE_BASE_URL/);
  });

  it("FAILS LOUD on an unreachable base URL and fabricates NO URL", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => unreachableClient(),
      resolveSecret: fakeSecret(),
      readiness: { maxAttempts: 2, intervalMs: 0 },
    });
    await expect(service.startOrAttach()).rejects.toThrow(/unreachable|attach|EVE_BASE_URL/i);
  });

  it("drives the SAME client path for remote mode", async () => {
    let connected = false;
    const service = createAttachedService({
      config: REMOTE_CONFIG,
      makeClient: () => {
        connected = true;
        return createFakeEveClient({ healthy: true });
      },
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    expect(connected).toBe(true);
    expect(service.baseUrl).toContain("/eve/v1");
  });

  it("stop() is a NO-OP — an attached service is never owned, never stopped", async () => {
    const service = createAttachedService({
      config: ATTACH_CONFIG,
      makeClient: () => createFakeEveClient({ healthy: true }),
      resolveSecret: fakeSecret(),
    });
    await service.startOrAttach();
    await expect(service.stop()).resolves.toBeUndefined();
    // Still reachable after stop() — nothing was torn down.
    expect(service.baseUrl).toContain("/eve/v1");
  });
});
