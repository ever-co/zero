/**
 * @ever-zero/plugin-runtime-eve · test/channels.test.ts — T014 (RED-first) for T027/T028/T029.
 *
 * Asserts the channels / schedules / connections facets (FR-009/FR-011/FR-013, acceptance #8/#9):
 *   - CHANNELS: `eveChannelDescriptors(config)` maps Eve's eight channels (HTTP/Slack/Discord/
 *     Telegram/Twilio/Teams/Linear/GitHub) to 035 `ChannelDescriptor`s with their inbound verbs;
 *     an explicit `channels` allow-list narrows the set; a channel NOT in Eve's eight is reported
 *     absent (never faked). `bridgeEveChannels(config, bridge)` registers exactly the enabled
 *     descriptors onto the local placeholder `ChannelProviderBridge` (the 038 stand-in; CL-3).
 *   - SCHEDULES: `eveScheduleDescriptors(config)` surfaces the declared schedules (name+cron) as
 *     035 `ScheduleDescriptor`s in EVERY mode — never silently dropped (the firing-owner is reported
 *     by capabilities per CL-4; subprocess = Ever Zero-fired, attach/remote = host-fired).
 *   - CONNECTIONS: `eveConnectionDescriptors(config)` maps the declared MCP/OpenAPI connections to
 *     `EveConnectionDescriptor`s; an unknown kind is rejected; the OSS-default path needs no
 *     commercial backend (NFR-004).
 *
 * Creds-free + offline + deterministic (no `eve`, no network, no model key). RED until T027/T028/T029
 * replace the NotImplemented stubs.
 */

import { describe, expect, it } from "vitest";

import {
  EVE_CHANNEL_NAMES,
  bridgeEveChannels,
  eveChannelDescriptors,
  eveConnectionDescriptors,
  eveScheduleDescriptors,
  parseEveConfig,
} from "../src/index.js";
import type {
  ChannelProviderBridge,
  EveChannelName,
  EveConnectionDescriptor,
} from "../src/index.js";
import type { EveConfig } from "../src/index.js";
import type { ChannelDescriptor } from "@ever-zero/core";

/** A minimal resolved config (OSS-first defaults) with optional channel/schedule/connection lists. */
function configFor(overrides: Partial<EveConfig> = {}): EveConfig {
  return {
    mode: "subprocess",
    sandbox: "just-bash",
    commitGenerated: false,
    ...overrides,
  };
}

/** A recording fake of the local placeholder 038 `ChannelProviderRef` bridge (CL-3). */
function createRecordingBridge(): ChannelProviderBridge & {
  readonly registered: ChannelDescriptor[];
} {
  const registered: ChannelDescriptor[] = [];
  return {
    registered,
    register(descriptor) {
      registered.push(descriptor);
    },
  };
}

// ---------------------------------------------------------------------------
// CHANNELS — eveChannelDescriptors + bridgeEveChannels (FR-009/FR-013; T027).
// ---------------------------------------------------------------------------

describe("channels — eveChannelDescriptors (FR-009; Eve's eight channels)", () => {
  it("maps all eight Eve channels by default (no allow-list) to ChannelDescriptors", () => {
    const descriptors = eveChannelDescriptors(configFor());
    expect(descriptors).toHaveLength(EVE_CHANNEL_NAMES.length);
    const names = descriptors.map((d) => d.name);
    for (const channel of EVE_CHANNEL_NAMES) {
      expect(names).toContain(channel);
    }
  });

  it("declares an inbound verb set for every channel (each non-empty)", () => {
    for (const d of eveChannelDescriptors(configFor())) {
      expect(d.verbs.length).toBeGreaterThan(0);
    }
  });

  it("HTTP accepts GET+POST; the webhook channels (slack/github/...) accept POST", () => {
    const byName = new Map(eveChannelDescriptors(configFor()).map((d) => [d.name, d]));
    expect(byName.get("http")?.verbs).toEqual(expect.arrayContaining(["GET", "POST"]));
    expect(byName.get("slack")?.verbs).toContain("POST");
    expect(byName.get("github")?.verbs).toContain("POST");
  });

  it("narrows to an explicit channels allow-list (subset of the eight)", () => {
    const descriptors = eveChannelDescriptors(configFor({ channels: ["slack", "http"] }));
    expect(descriptors.map((d) => d.name).sort()).toEqual(["http", "slack"]);
  });

  it("reports a channel NOT in Eve's eight as absent (drops it; never faked)", () => {
    // "email" is not one of Eve's eight inbound channels -> it is not surfaced.
    const descriptors = eveChannelDescriptors(
      configFor({ channels: ["slack", "email" as EveChannelName] }),
    );
    expect(descriptors.map((d) => d.name)).toEqual(["slack"]);
  });

  it("is deterministic + frozen (identical config ⇒ identical descriptors)", () => {
    const a = eveChannelDescriptors(configFor());
    const b = eveChannelDescriptors(configFor());
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
  });
});

describe("channels — bridgeEveChannels (CL-3; registers onto the placeholder 038 bridge)", () => {
  it("registers exactly the enabled descriptors onto the bridge", () => {
    const bridge = createRecordingBridge();
    bridgeEveChannels(configFor({ channels: ["slack", "http"] }), bridge);
    expect(bridge.registered.map((d) => d.name).sort()).toEqual(["http", "slack"]);
  });

  it("registers all eight by default", () => {
    const bridge = createRecordingBridge();
    bridgeEveChannels(configFor(), bridge);
    expect(bridge.registered).toHaveLength(EVE_CHANNEL_NAMES.length);
  });

  it("registers nothing when the allow-list is empty (honest absence, never faked)", () => {
    const bridge = createRecordingBridge();
    bridgeEveChannels(configFor({ channels: [] }), bridge);
    expect(bridge.registered).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// SCHEDULES — eveScheduleDescriptors (FR-009/FR-013; CL-4; T028).
// ---------------------------------------------------------------------------

describe("schedules — eveScheduleDescriptors (FR-009; surfaced honestly in every mode)", () => {
  it("returns no descriptors when none are declared", () => {
    expect(eveScheduleDescriptors(configFor())).toHaveLength(0);
  });

  it("surfaces declared schedules (name+cron) as ScheduleDescriptors", () => {
    const descriptors = eveScheduleDescriptors(
      configFor({ schedules: [{ name: "nightly", cron: "0 0 * * *" }] }),
    );
    expect(descriptors).toHaveLength(1);
    expect(descriptors[0]?.name).toBe("nightly");
    expect(descriptors[0]?.cron).toBe("0 0 * * *");
  });

  it("preserves declared calendar zones and rejects invalid service descriptors", () => {
    const schedule = { name: "nightly", cron: "30 2 * * *" };
    const read = (timezone: unknown) =>
      eveScheduleDescriptors(parseEveConfig({ schedules: [{ ...schedule, timezone }] }));
    expect(read("America/New_York")).toEqual([{ ...schedule, timezone: "America/New_York" }]);
    expect(read("utc")).toEqual([{ ...schedule, timezone: "UTC" }]);
    for (const zone of ["", 0, "Mars/New_York", "+03:00"]) expect(() => read(zone)).toThrow(/timezone/);
  });

  it("surfaces schedules in attach/remote too (never silently dropped — CL-4)", () => {
    for (const mode of ["subprocess", "attach", "remote"] as const) {
      const descriptors = eveScheduleDescriptors(
        configFor({ mode, schedules: [{ name: "nightly", cron: "0 0 * * *" }] }),
      );
      expect(descriptors).toHaveLength(1);
    }
  });

  it("is deterministic + frozen", () => {
    const cfg = configFor({ schedules: [{ name: "a", cron: "* * * * *" }] });
    const a = eveScheduleDescriptors(cfg);
    const b = eveScheduleDescriptors(cfg);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// CONNECTIONS — eveConnectionDescriptors (FR-011; NFR-004; T029).
// ---------------------------------------------------------------------------

describe("connections — eveConnectionDescriptors (FR-011; MCP/OpenAPI mapping)", () => {
  it("returns no descriptors when none are declared (OSS default needs no backend)", () => {
    expect(eveConnectionDescriptors(configFor())).toHaveLength(0);
  });

  it("maps declared MCP + OpenAPI connections to EveConnectionDescriptors", () => {
    const descriptors = eveConnectionDescriptors(
      configFor({
        connections: [
          { name: "github", kind: "mcp" },
          { name: "petstore", kind: "openapi" },
        ],
      }),
    );
    expect(descriptors).toHaveLength(2);
    const byName = new Map<string, EveConnectionDescriptor>(descriptors.map((d) => [d.name, d]));
    expect(byName.get("github")?.kind).toBe("mcp");
    expect(byName.get("petstore")?.kind).toBe("openapi");
  });

  it("rejects an unknown connection kind (fails loud; never faked)", () => {
    expect(() =>
      eveConnectionDescriptors(
        configFor({
          connections: [{ name: "x", kind: "ftp" as EveConnectionDescriptor["kind"] }],
        }),
      ),
    ).toThrow();
  });

  it("is deterministic + frozen", () => {
    const cfg = configFor({ connections: [{ name: "github", kind: "mcp" }] });
    const a = eveConnectionDescriptors(cfg);
    const b = eveConnectionDescriptors(cfg);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
  });
});
