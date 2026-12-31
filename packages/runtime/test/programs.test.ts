/** 063 T026. Same public decisions and receipts as the Rust host. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { compileProgram, completedValue, type CatalogProgram, type ChildProgram } from "../src/programs.js";

const fixture = JSON.parse(readFileSync(new URL("./programs-v1.json", import.meta.url), "utf8")) as {
  reviews: { review: CatalogProgram | ChildProgram; inventory?: string[]; approved?: string[] }[];
  names: string[];
  invalidNames: string[];
  receipts: { receipt: { result: unknown }; expected: number; valid: boolean }[];
};

it("checks exact coverage and gives each run its own finite budget", () => {
  for (const { review, inventory, approved } of fixture.reviews) {
    if (!approved) {
      assert.throws(() => compileProgram(review, inventory), { message: "Invalid program review" });
      continue;
    }
    const policy = compileProgram(review, inventory);
    assert.equal(policy.mode, review.mode);
    assert.equal(policy.childLimit, review.childLimit);
    assert.equal(policy.allows("unlisted"), false);
    for (const name of inventory ?? []) assert.equal(policy.allows(name), approved.includes(name));
    const direct = (inventory ?? []).filter(name => !approved.includes(name)).sort();
    assert.deepEqual(policy.directOnly, direct);
    const run = policy.start();
    for (let i = 0; i < review.childLimit; i++) assert(run.takeChild());
    assert(!run.takeChild());
    assert(!run.takeChild());
    assert(policy.start().takeChild());
  }
});

it("takes a private copy and bounds the catalog", () => {
  const review = (program: string[]): CatalogProgram => ({ mode: "catalog", program, directOnly: [], childLimit: 1 });
  for (const name of fixture.names) assert(compileProgram(review([name]), [name]).allows(name));
  for (const name of fixture.invalidNames) assert.throws(() => compileProgram(review([name]), [name]));
  const names = Array.from({ length: 512 }, (_, i) => "tool" + i);
  const policy = compileProgram(review(names), names);
  names.push("new");
  assert(!policy.allows("new"));
  assert.throws(() => compileProgram(review(names), names));
});

it("accepts only complete outcomes and returns just the untrusted payload", () => {
  for (const { receipt, expected, valid } of fixture.receipts) {
    if (valid) assert.deepEqual(completedValue(receipt, expected), receipt.result);
    else assert.throws(() => completedValue(receipt, expected), { message: "Incomplete program result" });
  }
});
