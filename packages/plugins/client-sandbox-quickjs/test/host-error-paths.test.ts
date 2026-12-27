/**
 * @ever-zero/plugin-client-sandbox-quickjs · test/host-error-paths.test.ts — coverage-guided branch fill for
 * the host's error-dumping + the seam-facing cleared entry + the test-hygiene reset (016/026 FR-009/016).
 *
 * The headline quickjs-sandbox.test.ts drives the benign/hostile/isolation cases. This file pins the
 * REMAINING real branches of the host, all through the REAL `quickjs-emscripten` VM (NO mock):
 *   - `dumpError` over a guest throw whose value is NOT a `{message}` Error: a bare STRING throw (the
 *     "dumped is a string" arm), a NUMBER throw (the `String(dumped)` non-object arm), a plain OBJECT
 *     throw with no `message` (the JSON.stringify arm), and an Error WITH a name+message (the
 *     `${name}: ${message}` arm) — each produces a host-realm `error` string, run contained as 'threw';
 *   - `runClearedInQuickJs` (the seam entry): the DEFAULT `clearedJs` runs an empty program → 'ok', and a
 *     supplied accessor's compiled JS runs + its value is returned (the GatePass proves the gate ran);
 *   - `__resetQuickJsModuleForTest` forces a COLD re-instantiation of the memoized WASM module (the reset
 *     branch) and the module still loads + runs afterward.
 * Creds-free; the real WASM module is instantiated and benign + throwing scripts run inside it.
 */

import { describe, it, expect } from "vitest";
import {
  runInQuickJs,
  runClearedInQuickJs,
  loadQuickJsModule,
  __resetQuickJsModuleForTest,
} from "../src/index.js";
import type { GatePass } from "@ever-zero/core";

const PASS = { ok: true, manifest: { generatedAt: new Date(0).toISOString(), deps: [] } } as GatePass;

describe("dumpError — a guest throw of a NON-Error value is dumped to a host string (the dumpError arms)", () => {
  it("a bare STRING throw is surfaced verbatim (the 'dumped is a string' arm)", async () => {
    const r = await runInQuickJs(`throw "a plain string error"`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("a plain string error");
  });

  it("a NUMBER throw is stringified (the String(dumped) non-object arm)", async () => {
    const r = await runInQuickJs(`throw 4040`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("4040");
  });

  it("a plain OBJECT throw with NO message is JSON-stringified (the JSON.stringify arm)", async () => {
    const r = await runInQuickJs(`throw ({ code: "E_NO_MSG", detail: "structured" })`);
    expect(r.outcome).toBe("threw");
    // No `message` ⇒ the classifier JSON-stringifies the dumped object.
    const parsed = JSON.parse(String(r.error));
    expect(parsed).toEqual({ code: "E_NO_MSG", detail: "structured" });
  });

  it("an Error with a name AND message is surfaced as 'name: message' (the named arm)", async () => {
    const r = await runInQuickJs(`throw new TypeError("bad type")`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("TypeError: bad type");
  });

  it("an object throw with a message but NO usable name falls back to just the message", async () => {
    // `{ message }` with no `name` ⇒ the classifier returns the message alone.
    const r = await runInQuickJs(`throw ({ message: "lonely message" })`);
    expect(r.outcome).toBe("threw");
    expect(r.error).toBe("lonely message");
  });

  it("touching an absent banned global throws a ReferenceError surfaced with its name", async () => {
    const r = await runInQuickJs(`process.exit(1)`); // `process` is absent ⇒ ReferenceError
    expect(r.outcome).toBe("threw");
    expect(String(r.error)).toMatch(/ReferenceError|process/);
  });

  it("a CIRCULAR object throw with no message falls to String(dumped) when JSON.stringify fails", async () => {
    // A throw of an object that references itself: dumped to a circular host value with no `message`, so
    // the classifier tries JSON.stringify (which throws on the cycle) and falls to `String(dumped)`.
    const r = await runInQuickJs(`(function(){ const o = {}; o.self = o; throw o; })()`);
    expect(r.outcome).toBe("threw");
    // `String({})` of the dumped object is the host's "[object Object]" — proving the String(dumped) arm.
    expect(r.error).toBe("[object Object]");
  });
});

describe("runClearedInQuickJs — the seam-facing cleared entry (FR-002)", () => {
  it("the DEFAULT clearedJs runs an empty program → ok with undefined value", async () => {
    const r = await runClearedInQuickJs(PASS); // no accessor supplied ⇒ empty program
    expect(r.outcome).toBe("ok");
    expect(r.value).toBeUndefined();
    expect(r.boundary).toBe("worker-quickjs");
  });

  it("a supplied accessor's compiled JS runs and its value is returned", async () => {
    const r = await runClearedInQuickJs(PASS, () => `21 * 2`);
    expect(r.outcome).toBe("ok");
    expect(r.value).toBe(42);
  });

  it("a hostile cleared artifact is contained as 'threw' (never an escape)", async () => {
    const r = await runClearedInQuickJs(PASS, () => `throw new Error("cleared-but-hostile")`);
    expect(r.outcome).toBe("threw");
    expect(String(r.error)).toMatch(/cleared-but-hostile/);
  });
});

describe("__resetQuickJsModuleForTest — cold re-instantiation of the memoized module", () => {
  it("after a reset the module is re-instantiated and still runs", async () => {
    // Warm the memo, reset it (the reset branch), then prove a cold load + run still works.
    await loadQuickJsModule();
    __resetQuickJsModuleForTest();
    const mod = await loadQuickJsModule();
    expect(typeof mod.newRuntime).toBe("function");
    const r = await runInQuickJs(`1 + 1`);
    expect(r.outcome).toBe("ok");
    expect(r.value).toBe(2);
  });
});
