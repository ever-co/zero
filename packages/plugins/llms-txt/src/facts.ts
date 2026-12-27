/**
 * @ever-zero/llms-txt — a tiny, dependency-free FACTS parser for the local data repo (Principle 1).
 *
 * The data repo holds facts, never code. This surface reads two shapes:
 *   - site/page Markdown with optional YAML frontmatter (`--- ... ---`); the body is the page's
 *     `agent-markdown` projection (the same Markdown a `.md` URL returns);
 *   - a small YAML/JSON config (`home.yml`/`site.yml`/`site.json`) for the site title + description.
 *
 * We parse a deliberately SMALL subset — scalars and ONE level of nesting (`site:` → `name:` …) —
 * with NO third-party YAML dependency (the package ships none). Facts are data, never instructions
 * (FR-014, §5); a parse failure yields an empty result, never a throw.
 */

/** A parsed scalar/value bag — possibly nested one level (a top-level `site:` block, etc.). */
export type FactValue = string | number | boolean | null | FactDoc;
/** One parsed document — a flat or one-level-nested map of {@link FactValue}s. */
export interface FactDoc {
  [key: string]: FactValue;
}

/** Coerce a bare YAML/JSON scalar token to its JS value (string fallback — never evaluated). */
function parseScalar(token: string): string | number | boolean | null {
  const t = token.trim();
  if (t.length === 0) return '';
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10);
  if (/^-?\d*\.\d+$/.test(t)) return Number.parseFloat(t);
  return t;
}

/** The leading-space indent width of a line (tabs counted as two spaces). */
function indentOf(line: string): number {
  const expanded = line.replace(/\t/g, '  ');
  return expanded.length - expanded.trimStart().length;
}

/**
 * Parse a YAML block supporting flat `key: value` pairs AND ONE level of nesting:
 *   `site:` followed by indented `name: …` / `tagline: …` becomes `{ site: { name, tagline } }`.
 * Comment lines (`#`) and blank lines are ignored. Anything deeper than one level is flattened to
 * its scalar leaves (best-effort) — richer structure is never executed, only read as data.
 */
export function parseYamlDoc(text: string): FactDoc {
  const out: FactDoc = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.replace(/\t/g, '  ').trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    if (indentOf(line) > 0) continue; // handled as part of a parent block below
    const colon = trimmed.indexOf(':');
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    if (key.length === 0) continue;
    const rest = trimmed.slice(colon + 1).trim();
    if (rest.length > 0) {
      out[key] = parseScalar(rest);
      continue;
    }
    // A bare `key:` heads an indented child block — collect its immediate children.
    const child: FactDoc = {};
    for (let j = i + 1; j < lines.length; j++) {
      const cl = lines[j] ?? '';
      if (cl.trim().length === 0 || cl.trim().startsWith('#')) continue;
      if (indentOf(cl) === 0) break;
      const ct = cl.trim();
      const cc = ct.indexOf(':');
      if (cc === -1) continue;
      const ck = ct.slice(0, cc).trim();
      const cv = ct.slice(cc + 1).trim();
      if (ck.length > 0 && cv.length > 0) child[ck] = parseScalar(cv);
    }
    out[key] = child;
  }
  return out;
}

/** Extract `{ frontmatter, body }` from a Markdown file with an optional leading `--- ... ---` block. */
export function splitFrontmatter(text: string): { frontmatter: FactDoc; body: string } {
  const match = /^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/.exec(text);
  if (match) {
    return { frontmatter: parseYamlDoc(match[1] ?? ''), body: (match[2] ?? '').trim() };
  }
  return { frontmatter: {}, body: text.trim() };
}

/** Read a string leaf from a (possibly nested) doc by `a.b` dotted path, or `undefined`. */
export function getString(doc: FactDoc, dotted: string): string | undefined {
  const parts = dotted.split('.');
  let cur: FactValue | undefined = doc;
  for (const part of parts) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as FactDoc)[part];
  }
  return typeof cur === 'string' ? cur : typeof cur === 'number' ? String(cur) : undefined;
}

/** Parse a `site.json`/config JSON document into a {@link FactDoc} (never throws — `{}` on failure). */
export function parseJsonDoc(text: string): FactDoc {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as FactDoc)
      : {};
  } catch {
    return {};
  }
}
