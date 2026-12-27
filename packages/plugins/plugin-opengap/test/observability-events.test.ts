/**
 * @ever-zero/plugin-opengap — T042 detection / precedence / support-level / materialization events on the
 * EXISTING ObservabilityPoint (045, NFR-007).
 *
 * Offline-deterministic. So an operator can answer "did Ever Zero recognize my OpenGap repo, and which
 * conventions did it honor?", the plugin emits typed telemetry events from `detect`, `support`, and
 * `materialize-target` through the SAME named sink the plugin contributes to the EXISTING
 * `ObservabilityPoint` (NO new token/point minted; CON-001). Each event is a PURE builder over already-
 * computed facts — deterministic, fire-and-forget when emitted, never throws, never performs I/O.
 *
 * RED first (TDD): drives the new event builders (`openGapDetectionEvent`,
 * `openGapMaterializationEvent`) + their shared event-name constants before they exist.
 */

import { describe, expect, it } from "vitest";

import { ObservabilityPoint } from "@ever-zero/plugin";
import type { ExtensionPoint, ObservabilityContribution, Event } from "@ever-zero/plugin";

import plugin, {
  // detection
  openGapDetectionEvent,
  OPENGAP_DETECTION_EVENT,
  // support (already landed in U4) — kept observable here too
  openGapRecognitionEvent,
  OPENGAP_RECOGNITION_EVENT,
  // materialization
  openGapMaterializationEvent,
  OPENGAP_MATERIALIZATION_EVENT,
} from "../src/index.js";
import type { DetectionSignal } from "../src/detect.js";

/** A scripted fake Registrar — captures `.add(item)` per point id; no kernel, no network. */
function fakeRegistrar() {
  const added = new Map<string, unknown[]>();
  return {
    added,
    reg: {
      get<T>(point: ExtensionPoint<T>) {
        const id = point.id;
        return {
          add(item: T): void {
            const list = added.get(id) ?? [];
            list.push(item);
            added.set(id, list);
          },
        };
      },
    },
  };
}

const DETECTED: DetectionSignal = {
  isOpenGap: true,
  incomplete: false,
  hasManifest: true,
  hasSoul: true,
};

describe("T042 — detection event (NFR-007)", () => {
  it("packages the detection signal as a typed telemetry event", () => {
    const event = openGapDetectionEvent(DETECTED);
    expect(event.name).toBe(OPENGAP_DETECTION_EVENT);
    expect(event.signal).toEqual(DETECTED);
  });

  it("is a PURE builder — the SAME signal always yields the SAME event (deterministic)", () => {
    expect(openGapDetectionEvent(DETECTED)).toEqual(openGapDetectionEvent(DETECTED));
  });

  it("an incomplete (lone-signal) repo is reported honestly, not as recognized", () => {
    const incomplete: DetectionSignal = {
      isOpenGap: false,
      incomplete: true,
      hasManifest: true,
      hasSoul: false,
    };
    const event = openGapDetectionEvent(incomplete);
    expect(event.signal.isOpenGap).toBe(false);
    expect(event.signal.incomplete).toBe(true);
  });
});

describe("T042 — materialization event (NFR-007)", () => {
  it("packages the materialization outcome (target + artifact count) as a typed event", () => {
    const event = openGapMaterializationEvent({ target: "guest-a", artifactCount: 3 });
    expect(event.name).toBe(OPENGAP_MATERIALIZATION_EVENT);
    expect(event.target).toBe("guest-a");
    expect(event.artifactCount).toBe(3);
  });

  it("the NATIVE path reports ZERO artifacts (the engine was never entered; FR-014)", () => {
    const event = openGapMaterializationEvent({ target: "native", artifactCount: 0 });
    expect(event.artifactCount).toBe(0);
  });
});

describe("T042 — every event flows through the SAME existing ObservabilityPoint sink (CON-001)", () => {
  it("the plugin's single contributed sink accepts all three event kinds fire-and-forget", () => {
    const { reg, added } = fakeRegistrar();
    plugin.register!(reg);
    const sinks = added.get(ObservabilityPoint.id) as ObservabilityContribution[];
    expect(sinks.length).toBe(1); // still ONE sink — no new point/token minted
    const sink = sinks[0]!;
    const events: Event[] = [
      openGapDetectionEvent(DETECTED),
      openGapRecognitionEvent(),
      openGapMaterializationEvent({ target: "guest-a", artifactCount: 1 }),
    ];
    for (const e of events) {
      expect(() => sink.emit(e)).not.toThrow();
      expect(sink.emit(e)).toBeUndefined();
    }
  });

  it("the three event names are distinct + stable (attribution)", () => {
    expect(new Set([
      OPENGAP_DETECTION_EVENT,
      OPENGAP_RECOGNITION_EVENT,
      OPENGAP_MATERIALIZATION_EVENT,
    ]).size).toBe(3);
  });
});
