/**
 * @ever-zero/llms-txt — branch-coverage tests for the dependency-free FACTS parser (`src/facts.ts`).
 *
 * `facts.ts` is a tiny, third-party-free YAML/JSON/frontmatter reader for the local data repo. The
 * existing `local-data-repo.test.ts` exercises only the happy path (a flat nested `site:` block + a
 * frontmatter split). These tests drive the REAL exported parser functions (`parseYamlDoc`,
 * `parseJsonDoc`, `splitFrontmatter`, `getString`) across the scalar-coercion, nested-child,
 * malformed-input, and dotted-path branches that were uncovered — facts are DATA, never instructions:
 * a parse failure must yield an empty result, never a throw (FR-014, §5).
 */

import { describe, expect, it } from "vitest";

import { parseYamlDoc, parseJsonDoc, splitFrontmatter, getString } from "../src/facts.js";

describe("parseYamlDoc — flat scalars + one level of nesting (dependency-free subset)", () => {
  it("coerces bare scalar tokens to their JS types (int, float, negative, bool, null/~, quoted)", () => {
    const doc = parseYamlDoc(
      [
        "count: 42",
        "ratio: -3.5",
        "negative: -7",
        "enabled: true",
        "disabled: false",
        "empty:", // bare key with no value and no children → an (empty) child block
        "missing: null",
        "tilde: ~",
        'quoted: "hi there"',
        "single: 'sq'",
      ].join("\n"),
    );
    expect(doc.count).toBe(42);
    expect(doc.ratio).toBeCloseTo(-3.5);
    expect(doc.negative).toBe(-7);
    expect(doc.enabled).toBe(true);
    expect(doc.disabled).toBe(false);
    expect(doc.missing).toBeNull();
    expect(doc.tilde).toBeNull();
    expect(doc.quoted).toBe("hi there");
    expect(doc.single).toBe("sq");
    // A bare `empty:` with no indented children is a child block that collected nothing → {}.
    expect(doc.empty).toEqual({});
  });

  it("skips comment + blank lines, and lines with no colon, at the top level", () => {
    const doc = parseYamlDoc(
      ["# a comment", "", "not-a-pair-no-colon", "   ", "title: Kept", "# trailing comment"].join(
        "\n",
      ),
    );
    expect(doc.title).toBe("Kept");
    expect(Object.keys(doc)).toEqual(["title"]);
  });

  it("ignores a line whose key is empty (a lone leading colon)", () => {
    const doc = parseYamlDoc([": orphan", "real: value"].join("\n"));
    expect(doc).toEqual({ real: "value" });
  });

  it("collects an indented child block and skips comment/blank/no-colon lines WITHIN it", () => {
    const doc = parseYamlDoc(
      [
        "site:",
        "  # child comment",
        "", // blank inside the block — skipped, does not end the block
        "  name: Acme",
        "  child-no-colon-here", // no colon inside child → skipped
        "  tagline: Robots.",
        "top: back-at-root", // indent 0 ends the child block
      ].join("\n"),
    );
    expect(doc.site).toEqual({ name: "Acme", tagline: "Robots." });
    expect(doc.top).toBe("back-at-root");
  });

  it("expands tabs as two spaces when computing indentation (a tab-indented child is nested)", () => {
    const doc = parseYamlDoc(["site:", "\tname: Tabbed"].join("\n"));
    expect(doc.site).toEqual({ name: "Tabbed" });
  });

  it("treats a child key whose value is empty as not collected (only key+value children kept)", () => {
    const doc = parseYamlDoc(["site:", "  name: Acme", "  blank:"].join("\n"));
    // `blank:` has no value → skipped by the child collector (needs both ck.length and cv.length).
    expect(doc.site).toEqual({ name: "Acme" });
  });
});

describe("splitFrontmatter — optional leading `--- … ---` block", () => {
  it("splits frontmatter from the body and trims the body", () => {
    const { frontmatter, body } = splitFrontmatter("---\ntitle: Hi\n---\n\nProse line.\n\n");
    expect(getString(frontmatter, "title")).toBe("Hi");
    expect(body).toBe("Prose line.");
  });

  it("returns the whole text as the (trimmed) body with empty frontmatter when there is no block", () => {
    const { frontmatter, body } = splitFrontmatter("\n  just a body, no frontmatter  \n");
    expect(frontmatter).toEqual({});
    expect(body).toBe("just a body, no frontmatter");
  });

  it("handles a frontmatter block with an empty body section", () => {
    const { frontmatter, body } = splitFrontmatter("---\ntitle: Only\n---");
    expect(getString(frontmatter, "title")).toBe("Only");
    expect(body).toBe("");
  });
});

describe("getString — dotted-path string leaf reader", () => {
  it("reads a nested string leaf by `a.b` dotted path", () => {
    const doc = parseYamlDoc("site:\n  name: Acme\n");
    expect(getString(doc, "site.name")).toBe("Acme");
  });

  it("coerces a numeric leaf to its string form", () => {
    const doc = parseYamlDoc("port: 8080\n");
    expect(getString(doc, "port")).toBe("8080");
  });

  it("returns undefined when an intermediate segment is not an object", () => {
    const doc = parseYamlDoc("name: Acme\n");
    // `name` is a string scalar, so `name.deep` cannot descend → undefined.
    expect(getString(doc, "name.deep")).toBeUndefined();
  });

  it("returns undefined when the leaf is a boolean/null/object (not a string or number)", () => {
    const doc = parseYamlDoc(["flag: true", "site:", "  name: Acme"].join("\n"));
    expect(getString(doc, "flag")).toBeUndefined(); // boolean leaf
    expect(getString(doc, "site")).toBeUndefined(); // object leaf
    expect(getString(doc, "missing")).toBeUndefined(); // absent key
  });
});

describe("parseJsonDoc — never throws (`{}` on anything non-object)", () => {
  it("parses a JSON object document into a FactDoc", () => {
    const doc = parseJsonDoc('{"site":{"name":"Acme"},"port":8080}');
    expect(doc.port).toBe(8080);
    expect(getString(doc, "site.name")).toBe("Acme");
  });

  it("returns {} for malformed JSON (a parse failure is data-empty, never a throw)", () => {
    expect(parseJsonDoc("{not json,,,")).toEqual({});
  });

  it("returns {} for a JSON array (not a usable top-level object)", () => {
    expect(parseJsonDoc("[1,2,3]")).toEqual({});
  });

  it("returns {} for JSON null and for a bare scalar", () => {
    expect(parseJsonDoc("null")).toEqual({});
    expect(parseJsonDoc('"a string"')).toEqual({});
    expect(parseJsonDoc("123")).toEqual({});
  });
});
