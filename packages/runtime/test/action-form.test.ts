/** 058 FR-008. The same form bytes run through both host parsers. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseActionForm } from "../src/actions/form.js";

const fixtures = new URL("../../../docs/specs/058-portable-web/forms-v1.json", import.meta.url);
const cases: [string, string[], Record<string, string> | null][] = JSON.parse(readFileSync(fixtures, "utf8"));
it.each(cases)("parses scalar action fields %#", (wire, names, expected) => {
  expect(parseActionForm(Buffer.from(wire), names)).toEqual(expected ?? undefined);
});
it("bounds input, field declarations and raw bytes", () => {
  expect(parseActionForm(Buffer.from("a=" + "x".repeat(32_766)), ["a"])?.a).toHaveLength(32_766);
  expect(parseActionForm(Buffer.from("a=" + "x".repeat(32_767)), ["a"])).toBeUndefined();
  const names = Array.from({ length: 33 }, (_, i) => "x" + i);
  expect(parseActionForm(Buffer.from(names.map(key => key + "=").join("&")), names)).toBeUndefined();
  expect(parseActionForm(new Uint8Array([97, 61, 255]), ["a"])).toBeUndefined();
});
