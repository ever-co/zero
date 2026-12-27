/**
 * @ever-zero/plugin-runtime-eve · test/eve-client-absent.test.ts — the REAL "optional peer absent" arm.
 *
 * `loadEveClient` lazy-loads the OPTIONAL `eve/client` via a dynamic import; when that import REJECTS
 * (the peer is not installed / a peer is unmet in the consumer), it MUST surface a typed, actionable
 * {@link EveClientUnavailableError} carrying the original cause — never a generic crash, never a shim.
 *
 * Eve IS installed in this monorepo, so to exercise the absent-peer catch arm honestly we force the
 * `eve/client` dynamic import to reject via `vi.mock` (the factory throwing simulates the unmet peer).
 * The REAL catch logic then runs: it constructs + throws the REAL `EveClientUnavailableError` with the
 * REAL underlying cause. This asserts genuine observable behavior of the failure path.
 */

import { describe, expect, it, vi } from "vitest";

// Force the optional `eve/client` import to reject (simulates the peer being absent / unmet).
vi.mock("eve/client", () => {
  throw new Error("simulated absent optional peer: Cannot find module 'eve/client'");
});

import { loadEveClient, EveClientUnavailableError } from "../src/index.js";

describe("service/eve-client — loadEveClient when the optional eve/client peer is absent (NFR-006)", () => {
  it("throws a typed, actionable EveClientUnavailableError carrying the underlying cause", async () => {
    let thrown: unknown;
    try {
      await loadEveClient({ baseUrl: "http://127.0.0.1:1/eve/v1" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(EveClientUnavailableError);
    const err = thrown as EveClientUnavailableError;
    // The message is the actionable "install eve" diagnostic, not a raw module error.
    expect(err.message).toMatch(/eve\/client/i);
    expect(err.message).toMatch(/install `eve`/i);
    // The original import failure is preserved as the cause (no swallowed root cause) — the real catch
    // arm constructs the typed error with `{ cause }`, so a cause Error is always attached.
    expect((err as { cause?: unknown }).cause).toBeInstanceOf(Error);
  });
});
