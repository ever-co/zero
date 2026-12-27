/**
 * @ever-zero/proto-mcp — a tiny, dependency-free FACTS parser for the local data repo (Principle 1).
 *
 * The data repo holds facts, never code (data-repo.ts). A fact file is one of:
 *   - `.json`         — a single record object OR an array of records;
 *   - `.yml`/`.yaml`  — a flat `key: value` document (one record), or a `---`-separated multi-doc;
 *   - `.md`/`.mdx`    — Markdown with optional YAML frontmatter (`--- ... ---`); the body becomes
 *     the record's `body` field so a reading agent gets the prose verbatim.
 *
 * We parse a deliberately SMALL, unambiguous subset — scalars (string/number/boolean/null) and flat
 * keys — with NO third-party YAML dependency (the package ships none; CON-001). Anything richer is
 * read as a string, never executed: facts are data, never instructions (FR-014, §5).
 */

/** One parsed fact record — a flat bag of JSON-scalar values plus optional identity fields. */
export interface FactRecord {
  readonly [key: string]: unknown;
  readonly id?: string;
  readonly _id?: string;
  readonly slug?: string;
  readonly body?: string;
}

/** Coerce a bare YAML/JSON scalar token to its JS value (string fallback — never evaluated). */
function parseScalar(token: string): unknown {
  const t = token.trim();
  if (t.length === 0) return "";
  // Quoted strings keep their literal content (quotes stripped); no escape processing beyond this.
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "~") return null;
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10);
  if (/^-?\d*\.\d+$/.test(t)) return Number.parseFloat(t);
  return t;
}

/** Parse a flat `key: value` block into one record. Lines without a colon / comments are ignored. */
function parseFlatYaml(block: string): FactRecord {
  const out: Record<string, unknown> = {};
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.replace(/\t/g, "  ");
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    if (key.length === 0) continue;
    out[key] = parseScalar(trimmed.slice(colon + 1));
  }
  return out as FactRecord;
}

/** Split a YAML document on top-level `---` separators (a multi-record file), trimming blanks. */
function splitYamlDocs(text: string): string[] {
  return text
    .split(/^---\s*$/m)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Extract `{ frontmatter, body }` from a Markdown file with an optional leading `--- ... ---` block. */
function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/.exec(text);
  if (match) {
    // Capture group 1 is MANDATORY: when `match` is truthy `match[1]` is always a string (possibly
    // empty), so the `?? ""` fallback is defense-in-depth against TS's `string | undefined` typing and
    // is unreachable by any real input. Group 2 is optional and its `?? ""` arm IS exercised (the
    // "frontmatter present but body empty" test). Only the dead group-1 fallback is ignored.
    /* v8 ignore next */
    return { frontmatter: match[1] ?? "", body: (match[2] ?? "").trim() };
  }
  return { frontmatter: "", body: text.trim() };
}

/** Coerce an unknown parsed JSON value into a {@link FactRecord} (objects pass; scalars wrap). */
function asRecord(value: unknown): FactRecord {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as FactRecord;
  }
  return { value } as FactRecord;
}

/**
 * Parse a fact file's text into zero or more {@link FactRecord}s, dispatching on the file extension.
 * Never throws on malformed input — a parse failure yields no records (fail-safe; the guard then
 * has nothing ungrounded to project). `ext` is the lower-cased extension including the dot.
 */
export function parseFacts(text: string, ext: string): FactRecord[] {
  if (text.trim().length === 0) return [];

  if (ext === ".json") {
    try {
      const value: unknown = JSON.parse(text);
      if (Array.isArray(value)) return value.map(asRecord);
      return [asRecord(value)];
    } catch {
      return [];
    }
  }

  if (ext === ".md" || ext === ".mdx") {
    const { frontmatter, body } = splitFrontmatter(text);
    const record = frontmatter.length > 0 ? parseFlatYaml(frontmatter) : ({} as FactRecord);
    // The Markdown body is the record's grounded prose (read verbatim, never executed).
    return [body.length > 0 ? { ...record, body } : record];
  }

  // .yml / .yaml (and any unknown text we still try to read as flat YAML docs).
  return splitYamlDocs(text).map((doc) => parseFlatYaml(doc));
}
