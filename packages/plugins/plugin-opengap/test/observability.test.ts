/**
 * @ever-zero/plugin-opengap — T034 honest support is OBSERVABLE on the ObservabilityPoint (045, FR-013).
 *
 * Offline-deterministic. The plugin's ONLY real registration channels are `provides`
 * (MaterializationProviderRef) and `register(reg)` (the EXISTING ObservabilityPoint — NO new token /
 * point is minted; CON-001). `register` contributes a named observability sink so the host can EMIT a
 * recognition event carrying the honest support record (honored / partial / unsupported). The plugin
 * never fakes a capability and never silently drops a gap — the record is the source of truth the sink
 * reports. A scripted fake Registrar captures the contribution; no kernel boot, no network.
 */

import { describe, expect, it } from "vitest";

import { ObservabilityPoint } from "@ever-zero/plugin";
import type { ExtensionPoint, ObservabilityContribution, Event } from "@ever-zero/plugin";

import plugin, { OPENGAP_OBSERVABILITY_SINK, openGapRecognitionEvent, supportRecord } from "../src/index.js";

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

describe("T034 — honest support is observable on the EXISTING ObservabilityPoint (FR-013)", () => {
  it("register(reg) contributes a named observability sink (no new token/point minted)", () => {
    expect(plugin.register).toBeTypeOf("function");
    const { reg, added } = fakeRegistrar();
    plugin.register!(reg);
    const sinks = added.get(ObservabilityPoint.id) as ObservabilityContribution[] | undefined;
    expect(sinks).toBeDefined();
    expect(sinks!.length).toBe(1);
    expect(sinks![0]!.name).toBe(OPENGAP_OBSERVABILITY_SINK);
    expect(sinks![0]!.emit).toBeTypeOf("function");
  });

  it("the recognition event carries the honest support record (honored/partial/unsupported)", () => {
    const event = openGapRecognitionEvent();
    const rec = supportRecord();
    expect(event.name).toBe("opengap:recognition");
    expect(event.support.honored).toEqual(rec.honored);
    expect(event.support.partial).toEqual(rec.partial);
    expect(event.support.unsupported).toEqual(rec.unsupported);
  });

  it("the sink emit is fire-and-forget (a side-effect only; returns void, never throws)", () => {
    const { reg, added } = fakeRegistrar();
    plugin.register!(reg);
    const sink = (added.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;
    const event: Event = openGapRecognitionEvent();
    expect(() => sink.emit(event)).not.toThrow();
    expect(sink.emit(event)).toBeUndefined();
  });
});
