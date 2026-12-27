/**
 * @ever-zero/proto-rest — exhaustive REAL tests for the dependency-free FACTS parser (`parseFacts`).
 *
 * Feeds the parser actual fact-file text and asserts the parsed record shape — covering the scalar
 * coercions (quoted strings, booleans, null/`~`, ints, floats, bare strings, empties), the flat-YAML
 * key/value reader (tab→space, comments, missing-colon, empty-key lines), multi-doc `---` splitting,
 * Markdown frontmatter+body extraction, and the JSON array / scalar-wrap / catch arms.
 *
 * Imported from the relative `../src/facts.ts` source so v8 credits the executed lines to the module
 * under test (the public surface re-exports the same symbol from the barrel).
 */

import { describe, expect, it } from "vitest";
import { parseFacts } from "../src/facts.js";

describe("parseFacts — JSON", () => {
  it("parses a single record object", () => {
    expect(parseFacts('{"id":"a","n":1}', ".json")).toEqual([{ id: "a", n: 1 }]);
  });

  it("parses an array of records and wraps scalar elements", () => {
    expect(parseFacts('[{"id":"a"}, 7]', ".json")).toEqual([{ id: "a" }, { value: 7 }]);
  });

  it("wraps a bare JSON scalar in { value }", () => {
    expect(parseFacts("42", ".json")).toEqual([{ value: 42 }]);
  });

  it("returns [] on malformed JSON (fail-safe catch)", () => {
    expect(parseFacts("{not json", ".json")).toEqual([]);
  });
});

describe("parseFacts — empty input", () => {
  it("returns [] for whitespace-only text", () => {
    expect(parseFacts("   \n\t ", ".json")).toEqual([]);
    expect(parseFacts("", ".yml")).toEqual([]);
  });
});

describe("parseFacts — flat YAML scalars", () => {
  it("coerces double-quoted and single-quoted strings", () => {
    expect(parseFacts('a: "hello"\nb: \'world\'', ".yml")).toEqual([
      { a: "hello", b: "world" },
    ]);
  });

  it("coerces booleans, null and ~", () => {
    expect(parseFacts("t: true\nf: false\nn: null\nx: ~", ".yaml")).toEqual([
      { t: true, f: false, n: null, x: null },
    ]);
  });

  it("coerces integers and floats", () => {
    expect(parseFacts("i: -12\nfl: 3.5\nnf: -0.25", ".yml")).toEqual([
      { i: -12, fl: 3.5, nf: -0.25 },
    ]);
  });

  it("leaves an unrecognized bare token as a string and coerces empty to ''", () => {
    expect(parseFacts("k: some-bare-value\ne:", ".yml")).toEqual([
      { k: "some-bare-value", e: "" },
    ]);
  });

  it("expands tabs, skips comments, missing-colon and empty-key lines", () => {
    const text = ["# comment", "noColonHere", ": empties", "\tk: v"].join("\n");
    expect(parseFacts(text, ".yml")).toEqual([{ k: "v" }]);
  });
});

describe("parseFacts — multi-doc YAML", () => {
  it("splits on top-level --- into separate records", () => {
    expect(parseFacts("a: 1\n---\nb: 2\n", ".yml")).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe("parseFacts — Markdown", () => {
  it("extracts frontmatter record + body", () => {
    expect(parseFacts("---\ntitle: Hi\n---\nThe body.", ".md")).toEqual([
      { title: "Hi", body: "The body." },
    ]);
  });

  it("returns only the body when there is no frontmatter", () => {
    expect(parseFacts("just prose", ".mdx")).toEqual([{ body: "just prose" }]);
  });

  it("returns just the frontmatter record when body is empty", () => {
    expect(parseFacts("---\ntitle: Hi\n---\n", ".md")).toEqual([{ title: "Hi" }]);
  });
});
