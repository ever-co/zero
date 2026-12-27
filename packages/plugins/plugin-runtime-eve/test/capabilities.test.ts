/**
 * @ever-zero/plugin-runtime-eve · test/capabilities.test.ts — T011 (RED-first) for T022.
 *
 * Asserts the honest {@link RuntimeCapabilities} Eve reports PER RUN MODE (FR-009/FR-013,
 * acceptance #8/#9, edge "unsupported capability"):
 *   - request-path is ALWAYS provided (`request: true`) — every runtime exposes it;
 *   - sessions are durable and ALWAYS provided (Eve owns durable session→turn→step), with a
 *     `durable: true` detail — never faked, never silently dropped;
 *   - channels are provided in EVERY mode (Eve serves its eight channels itself), with the enabled
 *     count surfaced as detail; an unsupported/mode-limited capability is a typed `notProvided`;
 *   - schedules are MODE-AWARE: subprocess fires them via Ever Zero-supervised Nitro (`firedBy:
 *     "ever-supervised"`), attach/remote report them HOST-FIRED (`firedBy: "host"`) — present but
 *     not Ever Zero-owned (CL-4) — never silently dropped, never faked.
 *
 * The capabilities are pure over the resolved {@link EveConfig} (creds-free, deterministic). RED
 * until T022 replaces the NotImplemented stub.
 */

import { describe, expect, it } from "vitest";

import { capabilitiesFor } from "../src/index.js";
import type { EveConfig } from "../src/index.js";

/** A minimal resolved config for `mode`, with OSS-first defaults for the rest. */
function configFor(mode: EveConfig["mode"]): EveConfig {
  return { mode, sandbox: "just-bash", commitGenerated: false };
}

describe("capabilities — capabilitiesFor (FR-013; honest, per run mode)", () => {
  it("always provides the request-path facet (request: true) in every mode", () => {
    for (const mode of ["subprocess", "attach", "remote"] as const) {
      expect(capabilitiesFor(configFor(mode)).request).toBe(true);
    }
  });

  it("reports durable sessions as provided in every mode (Eve owns durable conversations)", () => {
    for (const mode of ["subprocess", "attach", "remote"] as const) {
      const caps = capabilitiesFor(configFor(mode));
      expect(caps.sessions.provided).toBe(true);
      // The durable nature is surfaced as honest detail (not faked).
      if (caps.sessions.provided) {
        expect(caps.sessions.detail).toMatchObject({ durable: true });
      }
    }
  });

  it("reports channels as provided in every mode (Eve serves its eight channels)", () => {
    for (const mode of ["subprocess", "attach", "remote"] as const) {
      const caps = capabilitiesFor(configFor(mode));
      expect(caps.channels.provided).toBe(true);
    }
  });

  it("subprocess: schedules are provided and fired by the Ever Zero-supervised runner", () => {
    const caps = capabilitiesFor(configFor("subprocess"));
    expect(caps.schedules.provided).toBe(true);
    if (caps.schedules.provided) {
      expect(caps.schedules.detail).toMatchObject({ firedBy: "ever-supervised" });
    }
  });

  it("attach/remote: schedules are provided but HONESTLY reported as host-fired (CL-4)", () => {
    for (const mode of ["attach", "remote"] as const) {
      const caps = capabilitiesFor(configFor(mode));
      // Present (the external service fires them) — never silently dropped.
      expect(caps.schedules.provided).toBe(true);
      if (caps.schedules.provided) {
        expect(caps.schedules.detail).toMatchObject({ firedBy: "host" });
      }
    }
  });

  it("is deterministic + creds-free: identical config ⇒ identical descriptor", () => {
    const a = capabilitiesFor(configFor("subprocess"));
    const b = capabilitiesFor(configFor("subprocess"));
    expect(a).toEqual(b);
  });

  it("the request facet is the literal `true` (always-present invariant; 035 RuntimeCapabilities)", () => {
    const caps = capabilitiesFor(configFor("attach"));
    // `request` is the non-optional literal `true` field of RuntimeCapabilities.
    expect(caps.request).toBe(true);
    // sessions/channels/schedules are CapabilityState discriminated unions.
    expect(typeof caps.sessions.provided).toBe("boolean");
    expect(typeof caps.channels.provided).toBe("boolean");
    expect(typeof caps.schedules.provided).toBe("boolean");
  });
});
