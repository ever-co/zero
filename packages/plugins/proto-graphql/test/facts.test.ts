/**
 * @ever-zero/proto-graphql — exhaustive REAL tests for the dependency-free FACTS parser (`parseFacts`).
 *
 * Each test feeds the parser actual fact-file text (JSON / YAML / Markdown) and asserts the parsed
 * record shape — covering the scalar coercions (quoted strings, booleans, null/`~`, ints, floats),
 * the flat-YAML key/value reader (tab→space, comments, missing-colon, empty-key lines), multi-doc
 * `---` splitting, Markdown frontmatter+body extraction, and the JSON array / scalar-wrap arms.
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

  it("parses an array of records", () => {
    expect(parseFacts('[{"id":"a"},{"id":"b"}]', ".json")).toEqual([
      { id: "a" },
      { id: "b" },
    ]);
  });

  it("wraps a bare JSON scalar in { value } (asRecord scalar arm)", () => {
    expect(parseFacts("42", ".json")).toEqual([{ value: 42 }]);
  });

  it("wraps a JSON array element that is a scalar", () => {
    expect(parseFacts("[1, 2]", ".json")).toEqual([{ value: 1 }, { value: 2 }]);
  });

  it("returns [] on malformed JSON (fail-safe catch)", () => {
    expect(parseFacts("{not json", ".json")).toEqual([]);
  });
});

describe("parseFacts — empty input", () => {
  it("returns [] for whitespace-only text regardless of ext", () => {
    expect(parseFacts("   \n\t ", ".json")).toEqual([]);
    expect(parseFacts("", ".yml")).toEqual([]);
  });
});

describe("parseFacts — flat YAML scalars", () => {
  it("coerces double-quoted and single-quoted strings (slice arm)", () => {
    const [rec] = parseFacts('a: "hello"\nb: \'world\'', ".yml");
    expect(rec).toEqual({ a: "hello", b: "world" });
  });

  it("coerces booleans, null and ~", () => {
    const [rec] = parseFacts("t: true\nf: false\nn: null\nx: ~", ".yaml");
    expect(rec).toEqual({ t: true, f: false, n: null, x: null });
  });

  it("coerces integers and floats", () => {
    const [rec] = parseFacts("i: -12\nfl: 3.5\nnf: -0.25", ".yml");
    expect(rec).toEqual({ i: -12, fl: 3.5, nf: -0.25 });
  });

  it("leaves an unrecognized bare token as a string", () => {
    const [rec] = parseFacts("k: some-bare-value", ".yml");
    expect(rec).toEqual({ k: "some-bare-value" });
  });

  it("coerces an empty value to the empty string", () => {
    const [rec] = parseFacts("k:", ".yml");
    expect(rec).toEqual({ k: "" });
  });

  it("expands tabs, skips comments, missing-colon lines and empty-key lines", () => {
    const text = ["# a comment", "noColonHere", ": valueWithEmptyKey", "\tk: v"].join(
      "\n",
    );
    const [rec] = parseFacts(text, ".yml");
    expect(rec).toEqual({ k: "v" });
  });
});

describe("parseFacts — multi-doc YAML", () => {
  it("splits on top-level --- into separate records", () => {
    const text = "a: 1\n---\nb: 2\n";
    expect(parseFacts(text, ".yml")).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe("parseFacts — Markdown", () => {
  it("extracts frontmatter record + body", () => {
    const text = "---\ntitle: Hi\n---\nThe body prose.";
    expect(parseFacts(text, ".md")).toEqual([{ title: "Hi", body: "The body prose." }]);
  });

  it("returns only the body when there is no frontmatter", () => {
    expect(parseFacts("just prose", ".mdx")).toEqual([{ body: "just prose" }]);
  });

  it("returns an empty record when frontmatter present but body empty", () => {
    const text = "---\ntitle: Hi\n---\n";
    expect(parseFacts(text, ".md")).toEqual([{ title: "Hi" }]);
  });

  it("returns just { body } when frontmatter is empty but body present", () => {
    // A leading `---\n\n---` with empty frontmatter block, then body.
    const text = "---\n\n---\nbody only";
    const out = parseFacts(text, ".md");
    expect(out[0]).toMatchObject({ body: "body only" });
  });
});
