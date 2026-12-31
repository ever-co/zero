/** 059 FR-019–022. Keep the application value profile portable. */
import { expect, it, vi } from "vitest";
import { applicationDataName, ApplicationDataError, applicationValue } from "../src/index.js";

it("copies ordinary JSON, including own keys and null, without invoking property hooks", () => {
  const input = JSON.parse('{"__proto__":{"a":4},"items":[null,"📕",0.125]}');
  const copy = applicationValue(input);
  expect(copy).toEqual(input);
  expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
  input.items.length = 0;
  expect(copy).toHaveProperty("items", [null, "📕", 0.125]);
  expect(applicationValue(-0)).toBe(0);
  const get = vi.fn();
  for (const bad of [Object.defineProperty({}, "a", { get, enumerable: true }),
    Object.defineProperty([], "0", { get, enumerable: true }), { toJSON: get },
    { [Symbol("private")]: true }, [1, , 2], new Date(), new Map(), 1n, undefined,
    Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, "\ud800", { ["\udfff"]: true }]) {
    expect(() => applicationValue(bad)).toThrow(ApplicationDataError);
  }
  expect(get).not.toHaveBeenCalled();
});

it("applies the portable byte, depth and name limits", () => {
  const exact = "é".repeat(4095);
  expect(applicationValue(exact)).toBe(exact);
  expect(() => applicationValue(exact + "x")).toThrow("limit");
  let nested: unknown = 1;
  for (let i = 0; i < 12; i++) nested = [nested];
  expect(applicationValue(nested)).toEqual(nested);
  expect(() => applicationValue([nested])).toThrow("limit");
  expect(applicationDataName("a" + "_".repeat(63))).toBe(true);
  for (const invalid of ["", null, 2, "É", "a\n", ".a", "1a", "a".repeat(65)]) {
    expect(applicationDataName(invalid)).toBe(false);
  }
});
