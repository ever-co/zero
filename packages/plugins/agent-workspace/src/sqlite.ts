/** 069 FR-005. Opt-in SQLite storage for one private, host-bound collection. */
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { WorkspaceStorage } from "./index.js";
import { entries, revision, snapshot, validText, WorkspaceError } from "./snapshot.js";

export function sqliteWorkspace(filename: string, scope: string): WorkspaceStorage & { close(): void } {
  if (!isAbsolute(filename) || filename.includes("\0") || !validText(scope) || !scope.length || Buffer.byteLength(scope) > 512) {
    throw new WorkspaceError("invalid");
  }
  const key = revision(scope, new Map());
  const db = new DatabaseSync(filename, { timeout: 5000 });
  try {
    db.exec(`PRAGMA trusted_schema = OFF;
      CREATE TABLE IF NOT EXISTS ever_zero_workspace_v1(
        id TEXT PRIMARY KEY NOT NULL, revision TEXT NOT NULL, files TEXT NOT NULL
      ) STRICT`);
    const get = db.prepare(`SELECT revision,
      CASE WHEN length(CAST(files AS BLOB)) <= 2000000 THEN files END AS files
      FROM ever_zero_workspace_v1 WHERE id = ?`);
    const set = db.prepare(`INSERT INTO ever_zero_workspace_v1(id, revision, files) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, files=excluded.files`);
    function read() {
      const row = get.get(key);
      if (!row) return { files: [], version: key };
      if (typeof row.files !== "string") throw new WorkspaceError("storage");
      const parsed = JSON.parse(row.files);
      const files = snapshot(parsed);
      if (parsed.some((file: object) => Object.keys(file).length !== 2) ||
          revision(scope, files) !== row.revision) throw new WorkspaceError("storage");
      return { files: entries(files), version: row.revision };
    }
    return {
      async load(actor) {
        if (actor !== scope) throw new WorkspaceError("denied");
        try { return read().files; } catch { throw new WorkspaceError("storage"); }
      },
      async compareExchange(actor, expected, files) {
        if (actor !== scope) throw new WorkspaceError("denied");
        const before = revision(scope, snapshot(expected));
        const next = snapshot(files);
        const after = revision(scope, next);
        const payload = JSON.stringify(entries(next));
        try {
          db.exec("BEGIN IMMEDIATE");
          const same = read().version === before;
          if (same && set.run(key, after, payload).changes !== 1) throw new WorkspaceError("storage");
          db.exec("COMMIT");
          return same;
        } catch {
          try { if (db.isTransaction) db.exec("ROLLBACK"); } catch { /* discard the connection */ }
          throw new WorkspaceError("indeterminate");
        }
      },
      close: () => db.close(),
    };
  } catch {
    db.close();
    throw new WorkspaceError("storage");
  }
}
