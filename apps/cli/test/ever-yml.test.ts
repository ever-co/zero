/**
 * ever.yml helpers — declarative config as a reviewable data diff (Principle 1) with secrets
 * referenced BY NAME, never stored as values (Principle 9 / NFR-009).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readEverYml,
  writeEverYml,
  withPlugin,
  withoutPlugin,
  withSecretRef,
} from "../src/ever-yml.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

describe("read/write ever.yml roundtrip", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("returns {} for a missing file (never throws)", async () => {
    await expect(readEverYml(dir)).resolves.toEqual({});
  });

  it("returns {} for a non-object YAML scalar", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "just a string\n", "utf8");
    await expect(readEverYml(dir)).resolves.toEqual({});
  });

  it("writes deterministic YAML and reads it back equal", async () => {
    const doc = { agent: "ever-provider-ai-sdk", plugins: ["a", "b"] };
    const text = await writeEverYml(dir, doc);
    expect(text).toContain("agent: ever-provider-ai-sdk");
    await expect(readEverYml(dir)).resolves.toEqual(doc);
  });
});

describe("withPlugin / withoutPlugin — idempotent, sorted plugin list", () => {
  it("adds a plugin and sorts the list", () => {
    const doc = withPlugin({ plugins: ["zeta"] }, "alpha");
    expect(doc.plugins).toEqual(["alpha", "zeta"]);
  });

  it("is idempotent — adding the same plugin twice is a no-op", () => {
    const once = withPlugin({}, "x");
    const twice = withPlugin(once, "x");
    expect(twice.plugins).toEqual(["x"]);
  });

  it("removes a plugin, leaving others untouched", () => {
    const doc = withoutPlugin({ plugins: ["a", "b", "c"] }, "b");
    expect(doc.plugins).toEqual(["a", "c"]);
  });

  it("removing an absent plugin leaves the list unchanged", () => {
    const doc = withoutPlugin({ plugins: ["a"] }, "nope");
    expect(doc.plugins).toEqual(["a"]);
  });

  it("does not mutate the input document", () => {
    const input = { plugins: ["a"] };
    withPlugin(input, "b");
    expect(input.plugins).toEqual(["a"]);
  });
});

describe("withSecretRef — secrets by reference, never by value (NFR-009 / Principle 9)", () => {
  it("stores a secret REFERENCE name under env:", () => {
    const doc = withSecretRef({}, "BLOB_TOKEN", "@vercel/blob-token");
    expect(doc.env).toEqual({ BLOB_TOKEN: "@vercel/blob-token" });
  });

  it("REFUSES a high-entropy literal that looks like an actual secret value", () => {
    const literal = "sk_live_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0";
    expect(() => withSecretRef({}, "API_KEY", literal)).toThrow(/Refusing to store a secret value/i);
  });

  it("merges into an existing env map without dropping prior refs", () => {
    const doc = withSecretRef({ env: { A: "@a" } }, "B", "@b");
    expect(doc.env).toEqual({ A: "@a", B: "@b" });
  });

  it("permits a short name even though it is opaque", () => {
    expect(() => withSecretRef({}, "DB", "@neon/url")).not.toThrow();
  });
});
