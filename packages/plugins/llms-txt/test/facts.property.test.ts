/**
 * PROPERTY tests for the dependency-free FACTS parser (facts.ts).
 *
 * The data repo is UNTRUSTED input (FR-014, §5): a parse failure must NEVER throw and must NEVER
 * execute a value — it yields data only. These parsers are also security-relevant: an exception on a
 * hostile file would crash a fire-and-forget harvest. Invariants over thousands of generated inputs:
 *
 *   - NEVER THROW: parseYamlDoc / splitFrontmatter / parseJsonDoc / getString tolerate ARBITRARY text.
 *   - ROUND-TRIP: a flat record of safe scalars survives serialize→parseYamlDoc; JSON.stringify of a
 *     flat object survives parseJsonDoc verbatim.
 *   - FRONTMATTER ISOLATION: splitFrontmatter never loses the body; absent `---` ⇒ empty frontmatter +
 *     the whole text (trimmed) as body.
 *   - SCALAR DETERMINISM: parseScalar is a pure function of its trimmed token; quoted strings stay
 *     strings; ints/floats/bools/null map to the right JS type and never throw.
 *   - getString isolation: only string/number leaves project to a string; objects/booleans ⇒ undefined.
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  parseYamlDoc,
  splitFrontmatter,
  parseJsonDoc,
  getString,
  type FactDoc,
} from "../src/facts.js";

/** A YAML-safe identifier key (no colon, no leading indent, no `#`, no leading digit). */
const arbSafeKey = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9_]{0,11}$/).filter((s) => s.length > 0);

/** A value that survives a flat YAML `key: value` round-trip (no quotes/newlines/leading-trailing ws). */
const arbPlainStringValue = fc
  .stringMatching(/^[a-zA-Z0-9 ._-]{1,20}$/)
  .map((s) => s.trim())
  .filter((s) => s.length > 0 && s !== "true" && s !== "false" && s !== "null" && s !== "~")
  // a purely numeric-looking value would parse back as a number, not the string — exclude it.
  .filter((s) => !/^-?\d+$/.test(s) && !/^-?\d*\.\d+$/.test(s));

describe("facts parser — NEVER-THROW over arbitrary input", () => {
  it("parseYamlDoc never throws on any string", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(() => parseYamlDoc(text)).not.toThrow();
        const doc = parseYamlDoc(text);
        expect(typeof doc).toBe("object");
        expect(doc).not.toBeNull();
      }),
    );
  });

  it("parseYamlDoc never throws on arbitrary multi-line text (incl. fake nesting/comments)", () => {
    const arbLine = fc.oneof(
      fc.string(),
      fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}: ${b}`),
      fc.string().map((s) => `  ${s}`),
      fc.string().map((s) => `# ${s}`),
    );
    fc.assert(
      fc.property(fc.array(arbLine, { maxLength: 20 }), (lines) => {
        expect(() => parseYamlDoc(lines.join("\n"))).not.toThrow();
      }),
    );
  });

  it("splitFrontmatter never throws and never loses the body content", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(() => splitFrontmatter(text)).not.toThrow();
        const { frontmatter, body } = splitFrontmatter(text);
        expect(typeof frontmatter).toBe("object");
        expect(typeof body).toBe("string");
        // The body's non-whitespace content is always present in the source (frontmatter merely peels
        // a leading `--- … ---` block; it never invents body bytes).
        const stripped = body.replace(/\s/g, "");
        if (stripped.length > 0) expect(text.replace(/\s/g, "")).toContain(stripped);
      }),
    );
  });

  it("parseJsonDoc never throws; returns {} for non-object JSON or invalid JSON", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(() => parseJsonDoc(text)).not.toThrow();
        const doc = parseJsonDoc(text);
        expect(typeof doc).toBe("object");
        expect(Array.isArray(doc)).toBe(false);
      }),
    );
  });

  it("getString never throws on any doc + any dotted path", () => {
    fc.assert(
      fc.property(fc.object() as fc.Arbitrary<FactDoc>, fc.string(), (doc, path) => {
        expect(() => getString(doc, path)).not.toThrow();
      }),
    );
  });
});

describe("facts parser — ROUND-TRIP + structural invariants", () => {
  it("ROUND-TRIP: flat `key: value` of plain strings survives parseYamlDoc", () => {
    fc.assert(
      fc.property(
        fc.dictionary(arbSafeKey, arbPlainStringValue, { minKeys: 1, maxKeys: 8 }),
        (rec) => {
          const text = Object.entries(rec)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");
          const parsed = parseYamlDoc(text);
          for (const [k, v] of Object.entries(rec)) {
            expect(parsed[k]).toBe(v);
          }
        },
      ),
    );
  });

  it("ROUND-TRIP: JSON.stringify of a flat object survives parseJsonDoc", () => {
    const arbFlat = fc.dictionary(
      arbSafeKey,
      fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null)),
      { maxKeys: 8 },
    );
    fc.assert(
      fc.property(arbFlat, (obj) => {
        const parsed = parseJsonDoc(JSON.stringify(obj));
        expect(parsed).toEqual(obj);
      }),
    );
  });

  it("FRONTMATTER: a `--- yaml --- body` doc splits frontmatter from body deterministically", () => {
    fc.assert(
      fc.property(
        fc.dictionary(arbSafeKey, arbPlainStringValue, { minKeys: 1, maxKeys: 5 }),
        fc.stringMatching(/^[a-zA-Z0-9 .\n]{0,40}$/),
        (fm, bodyText) => {
          const body = bodyText.trim();
          const yaml = Object.entries(fm)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");
          const doc = `---\n${yaml}\n---\n${body}`;
          const split = splitFrontmatter(doc);
          for (const [k, v] of Object.entries(fm)) {
            expect(split.frontmatter[k]).toBe(v);
          }
          expect(split.body).toBe(body);
        },
      ),
    );
  });

  it("FRONTMATTER: text with NO leading `---` ⇒ empty frontmatter + whole text as body", () => {
    fc.assert(
      fc.property(
        fc.string().filter((s) => !s.trimStart().startsWith("---")),
        (text) => {
          const { frontmatter, body } = splitFrontmatter(text);
          expect(frontmatter).toEqual({});
          expect(body).toBe(text.trim());
        },
      ),
    );
  });

  it("getString PROJECTION: string/number leaves stringify; object/bool/null ⇒ undefined", () => {
    fc.assert(
      fc.property(
        arbSafeKey,
        fc.oneof(
          fc.string(),
          fc.integer(),
          fc.boolean(),
          fc.constant(null),
          fc.dictionary(arbSafeKey, fc.string(), { maxKeys: 2 }),
        ),
        (key, leaf) => {
          const doc: FactDoc = { [key]: leaf as never };
          const got = getString(doc, key);
          if (typeof leaf === "string") expect(got).toBe(leaf);
          else if (typeof leaf === "number") expect(got).toBe(String(leaf));
          else expect(got).toBeUndefined();
        },
      ),
    );
  });

  it("DETERMINISM: parseYamlDoc(text) === parseYamlDoc(text) (structurally)", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(parseYamlDoc(text)).toEqual(parseYamlDoc(text));
      }),
    );
  });

  it("ONE-LEVEL nesting: `parent:` + indented children parse into a child object", () => {
    fc.assert(
      fc.property(
        arbSafeKey,
        fc.dictionary(arbSafeKey, arbPlainStringValue, { minKeys: 1, maxKeys: 4 }),
        (parent, children) => {
          const lines = [`${parent}:`, ...Object.entries(children).map(([k, v]) => `  ${k}: ${v}`)];
          const doc = parseYamlDoc(lines.join("\n"));
          const block = doc[parent];
          expect(typeof block).toBe("object");
          expect(block).not.toBeNull();
          for (const [k, v] of Object.entries(children)) {
            expect((block as FactDoc)[k]).toBe(v);
          }
        },
      ),
    );
  });
});
