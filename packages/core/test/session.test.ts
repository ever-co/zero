/**
 * Session-facet test for the 035 runtime seam (FR-005/FR-013).
 * @ever-zero/core · packages/core/test/session.test.ts
 *
 * A runtime that declares DURABLE sessions exposes `openSession`/`resumeSession`/`closeSession`
 * as first-class handles that can span turns, and per-turn `generate`/`stream` rides INSIDE a
 * session via `Session.facet`. A runtime that does not support sessions reports the capability
 * absent rather than faking one. Acceptance #5, edge cases.
 */

import { describe, it, expect } from "vitest";
import type { Session } from "../src/index.js";
import { createNativeRuntime, isOutputPayload } from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";
import { makeFakeGuestRuntime } from "./fixtures/runtime.js";

describe("Sessions — first-class, optionally durable (FR-005)", () => {
  it("a session-capable runtime exposes open/resume/close handles", async () => {
    const guest = makeFakeGuestRuntime({ sessions: true });
    expect(guest.sessions).toBeDefined();
    const h = await guest.boot({ options: {}, secret: () => undefined });

    const s: Session = await guest.sessions!.openSession(h);
    expect(typeof s.id).toBe("string");
    expect(s.durable).toBe(true);
    // per-turn generate/stream rides INSIDE the session
    expect(typeof s.facet.generate).toBe("function");
    const out = await s.facet.generate("turn-1");
    expect(isOutputPayload(out)).toBe(true);

    const resumed = await guest.sessions!.resumeSession(h, s.id);
    expect(resumed.id).toBe(s.id);
    expect(resumed.durable).toBe(true);

    await expect(guest.sessions!.closeSession(s)).resolves.toBeUndefined();
  });

  it("a session can span more than one turn (handle outlives a single generate call)", async () => {
    const guest = makeFakeGuestRuntime({ sessions: true });
    const h = await guest.boot({ options: {}, secret: () => undefined });
    const s = await guest.sessions!.openSession(h, "spanning");
    const a = await s.facet.generate("turn-A");
    const b = await s.facet.generate("turn-B");
    expect(isOutputPayload(a)).toBe(true);
    expect(isOutputPayload(b)).toBe(true);
    expect(s.id).toBe("spanning");
  });

  it("a non-session runtime reports the capability absent, never faked", () => {
    const native = createNativeRuntime(makeFakeAgent());
    expect(native.capabilities.sessions.provided).toBe(false);
    expect(native.sessions).toBeUndefined();
  });
});
