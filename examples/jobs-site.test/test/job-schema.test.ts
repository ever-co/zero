import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { JobFields, Seniority } from "../src/contracts.js";

/**
 * T009 — the job item schema is the extraction target AND the kit-fill shape (FR-002/003/016). We
 * validate the expected-extraction fixtures structurally against the contract's required fields, the
 * seniority enum, and additionalProperties:false. (A full JSON-Schema validator is the importer's
 * job; here we assert the fixtures conform so the one schema stays the single source.)
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const EXPECTED = join(HERE, "..", "fixtures", "expected");

const REQUIRED: (keyof JobFields)[] = [
  "title",
  "location",
  "team",
  "seniority",
  "description",
  "applyUrl",
];
const ALLOWED = new Set<keyof JobFields>([
  ...REQUIRED,
  "salary",
  "postedAt",
]);
const SENIORITY: Seniority[] = ["junior", "mid", "senior", "staff", "lead"];

function loadFields(name: string): JobFields {
  const rec = JSON.parse(
    readFileSync(join(EXPECTED, name), "utf8"),
  ) as { fields: JobFields };
  return rec.fields;
}

describe("job item schema conformance", () => {
  for (const name of ["senior-rust.json", "staff-sre.json"]) {
    it(`${name}: a complete record validates`, () => {
      const f = loadFields(name);
      for (const key of REQUIRED) expect(f[key]).toBeDefined();
      expect(SENIORITY).toContain(f.seniority);
      // additionalProperties:false — no extras beyond the schema's keys
      for (const key of Object.keys(f) as (keyof JobFields)[]) {
        expect(ALLOWED.has(key)).toBe(true);
      }
    });
  }

  it("salary is nullable-optional", () => {
    const f = loadFields("senior-rust.json");
    expect(f.salary === null || typeof f.salary === "object").toBe(true);
  });
});
