use super::*;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use uuid::Uuid;

pub struct SqliteRecords {
    db: Connection,
    scope: String,
}

fn opaque(_: rusqlite::Error) -> RecordError {
    RecordError::Unavailable
}

fn check(s: &str, limit: usize, allow_empty: bool) -> Result<(), RecordError> {
    if (!allow_empty && s.is_empty()) || s.contains('\0') {
        return Err(RecordError::Invalid);
    }
    if s.len() > limit {
        return Err(RecordError::Limit);
    }
    Ok(())
}

fn upper(prefix: &str, allow_empty: bool) -> Result<Vec<u8>, RecordError> {
    check(prefix, 2048, allow_empty)?;
    let mut end = prefix.as_bytes().to_vec();
    // Valid UTF-8 cannot end with 0xff.
    if let Some(byte) = end.last_mut() {
        *byte += 1;
    } else {
        end.push(255);
    }
    Ok(end)
}

impl SqliteRecords {
    pub fn new(db: Connection, scope: &str) -> Result<Self, RecordError> {
        if scope.is_empty()
            || scope.len() > 128
            || !scope
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
        {
            return Err(RecordError::Invalid);
        }
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS zero_record_v1 (
            scope TEXT NOT NULL, key BLOB NOT NULL, value TEXT NOT NULL, version TEXT NOT NULL,
            PRIMARY KEY(scope,key)) STRICT, WITHOUT ROWID",
        )
        .map_err(opaque)?;
        Ok(Self {
            db,
            scope: scope.to_owned(),
        })
    }
}

impl Records for SqliteRecords {
    fn get(&self, key: &str) -> Result<Option<Entry>, RecordError> {
        check(key, 2048, false)?;
        self.db
            .query_row(
                "SELECT value,version FROM zero_record_v1 WHERE scope=? AND key=?",
                params![self.scope, key.as_bytes()],
                |row| {
                    Ok(Entry {
                        value: row.get(0)?,
                        version: row.get(1)?,
                    })
                },
            )
            .optional()
            .map_err(opaque)
    }

    fn batch(&mut self, writes: &[Write<'_>]) -> Result<Vec<Written>, RecordError> {
        if writes.len() > 1024 {
            return Err(RecordError::Limit);
        }
        if writes.is_empty() {
            return Ok(Vec::new());
        }
        let mut bytes = 0;
        for w in writes {
            check(w.key, 2048, false)?;
            if let Some(v) = w.expected {
                check(v, 512, true)?;
            }
            check(w.value, 8388608, true)?;
            bytes += w.value.len();
            if bytes > 16777216 {
                return Err(RecordError::Limit);
            }
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(opaque)?;
        let mut results = Vec::with_capacity(writes.len());
        {
            let mut insert = tx
                .prepare(
                    "INSERT INTO zero_record_v1(scope,key,value,version) VALUES(?,?,?,?)
                ON CONFLICT(scope,key) DO NOTHING",
                )
                .map_err(opaque)?;
            let mut update=tx.prepare("UPDATE zero_record_v1 SET value=?,version=? WHERE scope=? AND key=? AND version=?")
                .map_err(opaque)?;
            for w in writes {
                let key = w.key.as_bytes();
                let version = Uuid::new_v4().to_string();
                let n = match w.expected {
                    Some(v) => update.execute(params![w.value, version, self.scope, key, v]),
                    None => insert.execute(params![self.scope, key, w.value, version]),
                }
                .map_err(opaque)?;
                results.push(if n == 1 {
                    Written::Updated(version)
                } else {
                    Written::Conflict
                });
            }
        }
        tx.commit().map_err(opaque)?;
        Ok(results)
    }

    fn list(&self, prefix: &str) -> Result<Vec<String>, RecordError> {
        let end = upper(prefix, true)?;
        let mut stmt = self
            .db
            .prepare(
                "SELECT key FROM zero_record_v1
            WHERE scope=? AND key>=? AND key<? ORDER BY key LIMIT 10001",
            )
            .map_err(opaque)?;
        let mut rows = stmt
            .query(params![self.scope, prefix.as_bytes(), end])
            .map_err(opaque)?;
        let mut keys = Vec::new();
        while let Some(row) = rows.next().map_err(opaque)? {
            if keys.len() == 10000 {
                return Err(RecordError::Limit);
            }
            let key = String::from_utf8(row.get(0).map_err(opaque)?)
                .map_err(|_| RecordError::Unavailable)?;
            check(&key, 2048, false)?;
            keys.push(key);
        }
        Ok(keys)
    }

    fn remove(&mut self, key: &str) -> Result<(), RecordError> {
        check(key, 2048, false)?;
        self.db
            .execute(
                "DELETE FROM zero_record_v1 WHERE scope=? AND key=?",
                params![self.scope, key.as_bytes()],
            )
            .map_err(opaque)?;
        Ok(())
    }

    fn remove_prefix(&mut self, prefix: &str) -> Result<(), RecordError> {
        let end = upper(prefix, false)?;
        self.db
            .execute(
                "DELETE FROM zero_record_v1 WHERE scope=? AND key>=? AND key<?",
                params![self.scope, prefix.as_bytes(), end],
            )
            .map_err(opaque)?;
        Ok(())
    }
}
