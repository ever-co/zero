/**
 * parseCadence — the `0 schedule` cadence grammar (FR-019). Accepts a named bucket, an
 * `every <n><unit>` interval (n positive), or a 5-field cron expression; rejects everything else.
 * The hardened parser additionally rejects a zero interval and accepts named/interval forms
 * case-insensitively (additive — previously-accepted inputs still resolve identically).
 */

import { describe, expect, it } from "vitest";
import { parseCadence } from "../../src/commands/schedule.js";

describe("parseCadence — schedule grammar (FR-019)", () => {
  it.each(["hourly", "daily", "weekly", "monthly"])("accepts the named bucket %s", (name) => {
    expect(parseCadence(name)).toEqual({ kind: "named", value: name });
  });

  it("accepts a named bucket case-insensitively, normalizing to lowercase", () => {
    expect(parseCadence("Daily")).toEqual({ kind: "named", value: "daily" });
    expect(parseCadence("WEEKLY")).toEqual({ kind: "named", value: "weekly" });
  });

  it.each(["every 30m", "every 6h", "every 1d", "every 45s"])(
    "accepts the interval %s",
    (iv) => {
      const r = parseCadence(iv);
      expect(r?.kind).toBe("interval");
      expect(r?.value).toBe(iv.toLowerCase());
    },
  );

  it("accepts an interval case-insensitively", () => {
    expect(parseCadence("Every 30M")).toEqual({ kind: "interval", value: "every 30m" });
  });

  it("rejects a zero interval (a cadence must advance)", () => {
    expect(parseCadence("every 0m")).toBeNull();
    expect(parseCadence("every 0h")).toBeNull();
  });

  it("accepts a 5-field cron expression", () => {
    expect(parseCadence("0 9 * * 1")).toEqual({ kind: "cron", value: "0 9 * * 1" });
    expect(parseCadence("*/15 * * * *")).toEqual({ kind: "cron", value: "*/15 * * * *" });
  });

  it("trims surrounding whitespace", () => {
    expect(parseCadence("  daily  ")).toEqual({ kind: "named", value: "daily" });
  });

  it.each(["", "sometimes", "every", "every m", "every 5 weeks", "0 9 * *", "0 9 * * 1 7"])(
    "rejects the malformed cadence %j",
    (bad) => {
      expect(parseCadence(bad)).toBeNull();
    },
  );
});
