/** 058 FR-007, 059 T005. Export public files or compare to another host's export. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { library } from "./library.js";

const files = await library(new Map()).exportStaticFiles(["/"]);
const comparison = process.argv[2];
if (comparison) {
  assert.deepEqual(files, JSON.parse(readFileSync(comparison, "utf8")));
  console.log("Matched HTML, JSON and Markdown across both hosts.");
} else {
  process.stdout.write(JSON.stringify(files));
}
