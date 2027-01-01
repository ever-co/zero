/** 058 FR-011. Exercise the same original multipart bytes in both native hosts. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseConversationForm } from "../src/actions/uploads.js";

const media = 'multipart/form-data; boundary="Desk"';
const fixtures = new URL("../../../docs/specs/058-portable-web/uploads-v1.json", import.meta.url);
const cases: { name: string; wire: string; expected: unknown }[] = JSON.parse(readFileSync(fixtures, "utf8"));

it.each(cases)("$name", ({ wire, expected }) => {
  const form = parseConversationForm(media, Buffer.from(wire));
  expect(form ? { ...form, files: form.files.map(f =>
    [f.filename, f.mediaType, new TextDecoder().decode(f.data)]) } : null).toEqual(expected);
});

it("checks file bytes independently of headers and multipart overhead", () => {
  const file = (length: number) => Buffer.from(cases[0]!.wire.replace("oak", "x".repeat(length)));
  expect(parseConversationForm(media, file(65_536))?.files[0]?.data.length).toBe(65_536);
  expect(parseConversationForm(media, file(65_537))).toBeUndefined();
  const invalid = file(2);
  invalid[invalid.indexOf("xx")] = 255;
  expect(parseConversationForm(media, invalid)).toBeUndefined();
  expect(parseConversationForm(media + "; boundary=Desk", file(2))).toBeUndefined();
});
