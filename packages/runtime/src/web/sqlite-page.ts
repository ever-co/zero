/** Shared public page store for local workers (§10, spec 058 FR-015). */
import { assertPageRecord, type PageStore } from "./page.js";

const schema = `CREATE TABLE IF NOT EXISTS ever_pages_v1 (
  tag TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
  html TEXT, json TEXT, markdown TEXT,
  CHECK ((html IS NULL AND json IS NULL AND markdown IS NULL)
    OR (html IS NOT NULL AND json IS NOT NULL AND markdown IS NOT NULL AND
        length(CAST(html AS BLOB)) + length(CAST(json AS BLOB)) +
        length(CAST(markdown AS BLOB)) <= 4194304))
) STRICT`;

export async function createSqlitePageStore(filename: string): Promise<PageStore & { close(): void }> {
  if (!filename || filename === ":memory:" || filename.includes("\0")) {
    throw new TypeError("Expected a SQLite file path");
  }
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout=5000");
    db.exec(schema);
    const lookup = db.prepare("SELECT revision, html, json, markdown FROM ever_pages_v1 WHERE tag=?");
    const insert = db.prepare(`INSERT INTO ever_pages_v1 (tag, revision, html, json, markdown)
      VALUES (?, 1, ?, ?, ?) ON CONFLICT(tag) DO NOTHING`);
    const update = db.prepare(`UPDATE ever_pages_v1 SET revision=revision+1, html=?, json=?, markdown=?
      WHERE tag=? AND revision=?`);
    return {
      async read(tag) {
        const row = lookup.get(tag);
        if (!row) return { revision: 0, content: null };
        const { revision, html, json, markdown } = row;
        if (typeof revision !== "number") throw new Error("Invalid page revision");
        if (html === null && json === null && markdown === null) return { revision, content: null };
        if (typeof html !== "string" || typeof json !== "string" || typeof markdown !== "string") {
          throw new Error("Incomplete page");
        }
        return { revision, content: { html, json, markdown } };
      },
      async commit(tag, expected, content) {
        assertPageRecord({ revision: expected + 1, content });
        const values = [content?.html ?? null, content?.json ?? null, content?.markdown ?? null];
        const result = expected === 0 ? insert.run(tag, ...values) : update.run(...values, tag, expected);
        return result.changes === 1;
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
