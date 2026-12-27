/**
 * @ever-zero/plugin-runtime-eve · test/eve-client-no-ctor.test.ts — the typed-diagnostic path for an
 * incompatible `eve/client` that loads but exports NO `Client` constructor (NFR-006).
 *
 * This branch lives in its own file because the `vi.mock("eve/client", …)` factory commits to a
 * single module shape on first import; here that shape is a Client-LESS module, so `loadEveClient`
 * must reject with a typed {@link EveClientUnavailableError} naming the missing Client constructor —
 * never a generic crash, never an Eve shim. Creds-free + offline (the FAKE module IS the boundary).
 */

import { describe, expect, it, vi } from "vitest";

import { loadEveClient, EveClientUnavailableError } from "../src/index.js";

vi.mock("eve/client", () => ({
  // A module that resolves but is the WRONG shape — `Client` is not a constructor (incompatible eve).
  Client: undefined,
  somethingElse: () => "not the client",
}));

describe("service/eve-client — module without a Client constructor (NFR-006)", () => {
  it("rejects with a typed EveClientUnavailableError naming the missing Client constructor", async () => {
    await expect(loadEveClient({ baseUrl: "http://eve.local/eve/v1" })).rejects.toBeInstanceOf(
      EveClientUnavailableError,
    );
    await expect(loadEveClient({ baseUrl: "http://eve.local/eve/v1" })).rejects.toThrow(
      /Client constructor/i,
    );
  });
});
