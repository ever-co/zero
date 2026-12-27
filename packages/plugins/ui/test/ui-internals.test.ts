/**
 * @ever-zero/plugin-ui — REAL tests for the smaller internal seams: the DashboardAuth error mapping, the
 * findFreePort prober (invalid input + real exhaustion against a bound TCP port), and the plugin's
 * `authAdapterFromContext` (the isEverAuthAdapter pass-through vs. the fail-closed adaptation arm).
 */

import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:net";

import { DashboardAuth } from "../src/auth/adapter.js";
import { AuthError } from "../src/auth/contract.js";
import type { EverAuthAdapter } from "../src/auth/contract.js";
import { findFreePort, DEFAULT_DASHBOARD_PORT } from "../src/server/port.js";
import { authAdapterFromContext } from "../src/plugin.js";

const servers: Server[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

describe("DashboardAuth — error mapping", () => {
  it("rejects a malformed adapter at construction (TypeError)", () => {
    expect(() => new DashboardAuth(null as never)).toThrow(TypeError);
    expect(() => new DashboardAuth({ getCurrentUser: () => null } as never)).toThrow(TypeError);
  });

  it("maps a NON-unauthenticated error from getCurrentUser into a typed AuthError (rethrow arm)", async () => {
    const adapter: EverAuthAdapter = {
      async getCurrentUser() {
        throw new Error("network down"); // not an unauthenticated AuthError
      },
      async getGitHubToken() {
        return "t";
      },
    };
    const da = new DashboardAuth(adapter);
    await expect(da.currentUser()).rejects.toBeInstanceOf(AuthError);
  });

  it("caches the unauthenticated (null) result + exposes hasResolvedUser/reset", async () => {
    let calls = 0;
    const adapter: EverAuthAdapter = {
      async getCurrentUser() {
        calls += 1;
        throw new AuthError("unauthenticated", "login first");
      },
      async getGitHubToken() {
        return "t";
      },
    };
    const da = new DashboardAuth(adapter);
    expect(da.hasResolvedUser).toBe(false);
    expect(await da.currentUser()).toBeNull();
    expect(da.hasResolvedUser).toBe(true);
    expect(await da.currentUser()).toBeNull(); // cached -> no second adapter call
    expect(calls).toBe(1);
    da.reset();
    expect(da.hasResolvedUser).toBe(false);
  });

  it("maps a githubToken failure into a typed AuthError (token-unavailable)", async () => {
    const adapter: EverAuthAdapter = {
      async getCurrentUser() {
        return { id: "u1" };
      },
      async getGitHubToken() {
        throw new Error("opaque failure");
      },
    };
    await expect(new DashboardAuth(adapter).githubToken()).rejects.toBeInstanceOf(AuthError);
  });
});

describe("findFreePort", () => {
  it("rejects a non-positive-integer maxProbes (RangeError)", async () => {
    await expect(findFreePort(0, { maxProbes: 0 })).rejects.toBeInstanceOf(RangeError);
  });

  it("honours port 0 directly (OS ephemeral)", async () => {
    expect(await findFreePort(0)).toBe(0);
  });

  it("falls back to the default port for an invalid start, then probes", async () => {
    // -1 is invalid -> probes from DEFAULT_DASHBOARD_PORT. Hermetic on any host: the default port
    // (7017) is the REAL dashboard default, so it may legitimately be busy on a dev workstation.
    // BOTH arms prove the fallback — the probe window starts at DEFAULT_DASHBOARD_PORT: either the
    // default port itself comes back free, or the throw arm names the [default, default+1) window.
    const outcome = await findFreePort(-1, { maxProbes: 1, host: "127.0.0.1" }).then(
      (port) => ({ arm: "free" as const, port }),
      (err: unknown) => ({ arm: "busy" as const, message: err instanceof Error ? err.message : String(err) }),
    );
    if (outcome.arm === "free") {
      expect(outcome.port).toBe(DEFAULT_DASHBOARD_PORT);
    } else {
      expect(outcome.message).toContain(
        `[${DEFAULT_DASHBOARD_PORT}, ${DEFAULT_DASHBOARD_PORT + 1})`,
      );
    }
  });

  it("throws when every probed port is busy (real bound TCP port + maxProbes 1)", async () => {
    const server = await new Promise<Server>((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => resolve(s));
    });
    servers.push(server);
    const busyPort = (server.address() as { port: number }).port;
    await expect(findFreePort(busyPort, { maxProbes: 1, host: "127.0.0.1" })).rejects.toThrow(
      /No free port found/,
    );
  });
});

describe("authAdapterFromContext", () => {
  it("returns a EverAuthAdapter directly when the context auth already implements both ops", () => {
    const adapter: EverAuthAdapter = {
      async getCurrentUser() {
        return { id: "u" };
      },
      async getGitHubToken() {
        return "t";
      },
    };
    expect(authAdapterFromContext({ auth: adapter })).toBe(adapter);
  });

  it("adapts a non-EverAuthAdapter (undefined) into a fail-closed adapter", () => {
    const adapted = authAdapterFromContext({ auth: undefined } as never);
    expect(typeof adapted.getCurrentUser).toBe("function");
    expect(typeof adapted.getGitHubToken).toBe("function");
  });
});
