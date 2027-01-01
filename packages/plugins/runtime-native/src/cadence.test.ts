import { describe, expect, it } from "vitest";
import { dueTime } from "./cadence.js";
import { nativeCadence } from "./index.js";

describe("UTC cadence", () => {
  const start = Date.UTC(2026, 11, 29, 11, 42, 0, 1);
  it("uses UTC boundaries for the declarative vocabulary", () => {
    expect(dueTime(nativeCadence("hourly", start))).toBe(Date.UTC(2026, 11, 29, 12));
    expect(dueTime(nativeCadence("daily", start))).toBe(Date.UTC(2026, 11, 30));
    expect(dueTime(nativeCadence("weekly", start))).toBe(Date.UTC(2027, 0, 3));
    expect(dueTime(nativeCadence("monthly", start))).toBe(Date.UTC(2027, 0, 1));
    expect(dueTime(nativeCadence("every 2h", start), start + 7_200_001)).toBe(start + 14_400_000);
  });

  it("honors start, steps and ranges and advances past completion", () => {
    expect(dueTime(nativeCadence("*/15 9-16/2 * * 1-5", start))).toBe(Date.UTC(2026, 11, 29, 11, 45));
    const at = Date.UTC(2026, 11, 29, 11, 45);
    const cadence = nativeCadence("10,45 9-16/2 * * 1-5", at);
    expect(dueTime(cadence)).toBe(at);
    expect(dueTime(cadence, at)).toBe(Date.UTC(2026, 11, 29, 13, 10));
  });

  it("handles Sunday 7, alternative day constraints and incomplete centuries", () => {
    expect(dueTime(nativeCadence("0 0 * * 7", start))).toBe(Date.UTC(2027, 0, 3));
    expect(dueTime(nativeCadence("0 0 1 * 3", start))).toBe(Date.UTC(2026, 11, 30));
    expect(dueTime(nativeCadence("0 0 29 2 *", Date.UTC(2096, 2)))).toBe(Date.UTC(2104, 1, 29));
  });

  it.each(["60 * * * *", "2 * * *", "*/0 * * * *", "1 0 31 2 *", "1 0 1 * 8",
    "1 24 * * *", "1 0 * 8-7 *", "every 0s", "every 1y", "@reboot",
  ])("rejects invalid or unreachable timing %s", expression => {
    expect(() => nativeCadence(expression, start)).toThrow();
  });
});
