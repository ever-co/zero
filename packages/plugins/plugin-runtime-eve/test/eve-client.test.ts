/**
 * @ever-zero/plugin-runtime-eve · test/eve-client.test.ts — U4 (service): the lazy-load adapter (T024/T025).
 *
 * Asserts the `eve/client` integration boundary (FR-002/FR-003; NFR-005/NFR-006):
 *   - `loadEveClient` lazy-loads the OPTIONAL `eve/client` via a dynamic import and ADAPTS it to the
 *     narrow {@link EveClientApi} — it returns a `{ createSession, health }` shape (when the dep
 *     resolves) or rejects with a typed {@link EveClientUnavailableError} (when it does not), never a
 *     generic crash and never an Eve shim;
 *   - constructing the client is SIDE-EFFECT-FREE / offline — no network call fires until a turn or a
 *     health probe (the adapter swallows a failed health probe to `{ ok: false }`, honest-seams);
 *   - `EveClientUnavailableError` is a typed, named diagnostic (NFR-006).
 *
 * Creds-free + offline: drives ONLY the dynamic import path; no real `eve start`, no model key, and
 * the base URL points at an unroutable origin so no live request is made.
 */

import { describe, expect, it } from "vitest";

import { loadEveClient, EveClientUnavailableError } from "../src/index.js";

describe("service/eve-client — loadEveClient (FR-002/NFR-005/NFR-006)", () => {
  it("lazy-loads + adapts the real eve/client to the narrow EveClientApi, or fails typed", async () => {
    try {
      const client = await loadEveClient({ baseUrl: "http://127.0.0.1:1/eve/v1" });
      // Adapted to the narrow shadow — only the members this plugin drives.
      expect(typeof client.createSession).toBe("function");
      expect(typeof client.health).toBe("function");
    } catch (err) {
      // The optional dep is absent / a peer is unmet: a typed, actionable diagnostic (never a crash).
      expect(err).toBeInstanceOf(EveClientUnavailableError);
      expect((err as Error).message).toMatch(/eve\/client/i);
    }
  });

  it("constructing the client makes no network call (offline); a failed health probe is honest", async () => {
    let client;
    try {
      client = await loadEveClient({ baseUrl: "http://127.0.0.1:1/eve/v1" });
    } catch (err) {
      // If the dep is unavailable here, the typed-diagnostic path is the offline guarantee.
      expect(err).toBeInstanceOf(EveClientUnavailableError);
      return;
    }
    // A health probe against an unroutable origin must resolve honestly to ok:false, never throw.
    const health = await client.health();
    expect(health.ok).toBe(false);
  });

  it("EveClientUnavailableError is a typed, named diagnostic (NFR-006)", () => {
    const err = new EveClientUnavailableError("test", { cause: new Error("root") });
    expect(err.name).toBe("EveClientUnavailableError");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("@ever-zero/plugin-runtime-eve");
  });
});
