/**
 * @ever-zero/plugin-client-sandbox-ses · test/host-branches.test.ts — coverage-guided branch fill for the SES
 * host's wall-clock classification + message extraction + the seam-facing cleared entry + the test reset
 * (026 FR-009; §9.4 HONEST BOUNDARY NOTE). Creds-free; the REAL `ses` Compartment runs (NO mock).
 *
 * The headline ses-sandbox.test.ts drives the benign/hostile/endowment/isolation cases. This file pins
 * the REMAINING real branches:
 *   - the WALL-CLOCK OVERRUN classification: with a `hardTimeoutMs` smaller than the elapsed evaluation,
 *     a completed run is reported `'terminated'` (the Worker shell is the hard bound — see the HONEST
 *     BOUNDARY NOTE; the in-process call cannot pre-empt, so the host CLASSIFIES the overrun). The value
 *     is still carried so the caller/shell sees what completed;
 *   - `messageOf` over a NON-object guest throw (a number / a string) → the `String(err)` arm;
 *   - `runClearedInSes` (the seam entry): the DEFAULT `clearedJs` runs an empty program → 'ok', and a
 *     supplied accessor's compiled JS runs + returns its value (the GatePass proves the gate ran);
 *   - `__resetLockdownFlagForTest` flips the lockdown flag back (the reset branch) while the realm stays
 *     hardened (lockdown is irreversible) — a subsequent run re-applies the flag and still works.
 */

import { describe, it, expect } from "vitest";
import {
  runInSes,
  runClearedInSes,
  ensureLockdown,
  isLockedDown,
  __resetLockdownFlagForTest,
} from "../src/index.js";
import type { GatePass } from "@ever-zero/core";

const PASS = { ok: true, manifest: { generatedAt: new Date(0).toISOString(), deps: [] } } as GatePass;

describe("wall-clock overrun → terminated (the HONEST BOUNDARY classification, §9.4)", () => {
  it("a completed run that exceeds hardTimeoutMs is reported terminated, value still carried", () => {
    // A negative budget means ANY elapsed time exceeds it ⇒ the overrun-classification branch fires even
    // for a trivially-fast benign run. (SES cannot pre-empt in-process; the host CLASSIFIES the overrun.)
    const r = runInSes(`6 * 7`, { hardTimeoutMs: -1 });
    expect(r.outcome).toBe("terminated");
    expect(r.value).toBe(42); // the value that DID complete is still surfaced to the shell
    expect(r.boundary).toBe("worker-ses");
    expect(r.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it("a generous budget keeps a benign run 'ok' (the non-overrun arm)", () => {
    const r = runInSes(`1 + 1`, { hardTimeoutMs: 60_000 });
    expect(r.outcome).toBe("ok");
    expect(r.value).toBe(2);
  });
});

describe("messageOf — a NON-object guest throw is stringified (the String(err) arm)", () => {
  it("a NUMBER throw inside the Compartment is surfaced as its string form", () => {
    const r = runInSes(`throw 5050`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("5050");
  });

  it("a STRING throw inside the Compartment is surfaced verbatim", () => {
    const r = runInSes(`throw "ses plain string"`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("ses plain string");
  });

  it("an Error throw is surfaced via its message (the object-with-message arm)", () => {
    const r = runInSes(`throw new Error("ses boom")`);
    expect(r.outcome).toBe("threw");
    expect(String(r.error)).toMatch(/ses boom/);
  });
});

describe("runClearedInSes — the seam-facing cleared entry (FR-002)", () => {
  it("the DEFAULT clearedJs runs an empty program → ok with undefined value", () => {
    const r = runClearedInSes(PASS); // no accessor ⇒ empty program
    expect(r.outcome).toBe("ok");
    expect(r.value).toBeUndefined();
    expect(r.boundary).toBe("worker-ses");
  });

  it("a supplied accessor's compiled JS runs and its value is returned", () => {
    const r = runClearedInSes(PASS, () => `100 - 58`);
    expect(r.outcome).toBe("ok");
    expect(r.value).toBe(42);
  });

  it("a hostile cleared artifact is contained as 'threw'", () => {
    const r = runClearedInSes(PASS, () => `throw new Error("cleared-ses-hostile")`);
    expect(r.outcome).toBe("threw");
    expect(String(r.error)).toMatch(/cleared-ses-hostile/);
  });
});

describe("__resetLockdownFlagForTest — flips the flag back (lockdown itself is irreversible)", () => {
  it("the flag resets to false, then a run re-applies it; the realm stays hardened throughout", () => {
    ensureLockdown(); // ensure applied (also applied lazily by the runs above)
    expect(isLockedDown()).toBe(true);
    __resetLockdownFlagForTest();
    expect(isLockedDown()).toBe(false); // the flag (not the realm) is reset
    // A subsequent run re-applies the flag idempotently (the second lockdown() is swallowed) and works.
    const r = runInSes(`"hardened"`);
    expect(r.outcome).toBe("ok");
    expect(r.value).toBe("hardened");
    expect(isLockedDown()).toBe(true);
  });
});
