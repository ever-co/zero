/**
 * Honest-capabilities test for the 035 runtime seam (FR-013).
 * @ever-zero/core · packages/core/test/capabilities.test.ts
 *
 * A runtime reports which facets it provides; an unsupported facet (e.g. channels on a
 * request-only runtime) surfaces as a TYPED "not provided," never faked, never undefined-thrown.
 * Acceptance #6, edge case "unsupported capability". The native runtime reports
 * sessions/channels/schedules all absent today.
 */

import { describe, it, expect } from "vitest";
import type { CapabilityState, RuntimeCapabilities } from "../src/index.js";
import { createNativeRuntime } from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";
import { makeFakeGuestRuntime } from "./fixtures/runtime.js";

function assertNotProvided(state: CapabilityState): void {
  expect(state.provided).toBe(false);
  // typed "not provided" — never thrown, never undefined; the facet object is simply absent
  if (state.provided === false) {
    // reason is optional but, when present, a string
    if (state.reason !== undefined) expect(typeof state.reason).toBe("string");
  }
}

describe("RuntimeCapabilities — honest, introspectable (FR-013)", () => {
  it("request is ALWAYS provided (const true)", () => {
    const caps: RuntimeCapabilities = createNativeRuntime(makeFakeAgent()).capabilities;
    expect(caps.request).toBe(true);
  });

  it("native runtime honestly reports sessions/channels/schedules ABSENT today", () => {
    const native = createNativeRuntime(makeFakeAgent());
    assertNotProvided(native.capabilities.sessions);
    assertNotProvided(native.capabilities.channels);
    assertNotProvided(native.capabilities.schedules);
    // The optional facets are physically absent, not faked no-ops.
    expect(native.sessions).toBeUndefined();
    expect(native.channels).toBeUndefined();
    expect(native.schedules).toBeUndefined();
  });

  it("a request-only guest reports channels as a typed not-provided, never faked", () => {
    const guest = makeFakeGuestRuntime({ channels: false });
    assertNotProvided(guest.capabilities.channels);
    expect(guest.channels).toBeUndefined();
  });

  it("a facet declared provided exposes the corresponding facet object", () => {
    const guest = makeFakeGuestRuntime({ sessions: true, channels: true, schedules: true });
    expect(guest.capabilities.sessions.provided).toBe(true);
    expect(guest.capabilities.channels.provided).toBe(true);
    expect(guest.capabilities.schedules.provided).toBe(true);
    expect(guest.sessions).toBeDefined();
    expect(guest.channels).toBeDefined();
    expect(guest.schedules).toBeDefined();
  });

  it("a provided capability may carry optional detail", () => {
    const guest = makeFakeGuestRuntime({ sessions: true });
    const s = guest.capabilities.sessions;
    expect(s.provided).toBe(true);
    if (s.provided === true) expect(s.detail).toMatchObject({ durable: true });
  });
});
