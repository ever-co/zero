import { expect, it } from "vitest";
import { bindTokenWindow } from "../src/index.js";

const base = { capacityTokens: 10, outputTokens: 4, overheadTokens: 1, count: (n: number) => n };

it("reserves prompt overhead and output separately and refuses invalid profiles", () => {
  const meter = bindTokenWindow(base);
  expect(meter.fits(5)).toBe(true);
  expect(meter.fits(6)).toBe(false);
  for (const n of [0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => meter.fits(n)).toThrow("measurement");
    for (const key of ["capacityTokens", "outputTokens"]) {
      expect(() => bindTokenWindow({ ...base, [key]: n })).toThrow("window");
    }
  }
  expect(bindTokenWindow({ ...base, overheadTokens: 5 }).fits(1)).toBe(true);
  for (const extra of [-1, 6, 7, 0.1, NaN]) {
    expect(() => bindTokenWindow({ ...base, overheadTokens: extra })).toThrow("window");
  }
  const broken = bindTokenWindow({ ...base, count() { throw new Error("private diagnostic"); } });
  expect(() => broken.fits(1)).toThrow(/^Token measurement unavailable$/);
});
