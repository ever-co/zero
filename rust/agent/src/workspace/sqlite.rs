//! 069 FR-005. SQLite adapter for a single authorized workspace.
use super::{Entry, Error, Storage, revision, snapshot};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

pub struct SqliteWorkspace {
    scope: String,
    key: String,
    db: Mutex<Connection>,
}

impl SqliteWorkspace {
    pub fn open(path: impl AsRef<Path>, scope: &str) -> Result<Self, Error> {
        if !path.as_ref().is_absolute()
            || scope.is_empty()
            || scope.len() > 512
            || scope.contains('\0')
        {
            return Err(Error::Invalid);
        }
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )
        .map_err(|_| Error::Storage)?;
        db.busy_timeout(Duration::from_secs(5))
            .map_err(|_| Error::Storage)?;
        db.execute_batch(
            "PRAGMA trusted_schema = OFF;
          CREATE TABLE IF NOT EXISTS ever_zero_workspace_v1(
            id TEXT PRIMARY KEY NOT NULL, revision TEXT NOT NULL, files TEXT NOT NULL
          ) STRICT",
        )
        .map_err(|_| Error::Storage)?;
        Ok(Self {
            scope: scope.into(),
            key: revision(scope, &Default::default()),
            db: Mutex::new(db),
        })
    }

    fn read(&self, db: &Connection) -> Result<(Vec<Entry>, String), Error> {
        let row: Option<(String, String)> = db
            .query_row(
                "SELECT revision, CASE WHEN length(CAST(files AS BLOB)) <= 2000000 THEN files END
            FROM ever_zero_workspace_v1 WHERE id = ?1",
                [&self.key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|_| Error::Storage)?;
        let Some((stored, json)) = row else {
            return Ok((vec![], self.key.clone()));
        };
        let files: Vec<Entry> = serde_json::from_str(&json).map_err(|_| Error::Storage)?;
        let verified = snapshot(&files).map_err(|_| Error::Storage)?;
        if revision(&self.scope, &verified) != stored {
            return Err(Error::Storage);
        }
        Ok((super::entries(verified), stored))
    }
}

impl Storage for SqliteWorkspace {
    type Failure = Error;

    fn load(&self, scope: &str) -> Result<Vec<Entry>, Error> {
        if scope != self.scope {
            return Err(Error::Denied);
        }
        let db = self.db.lock().map_err(|_| Error::Storage)?;
        self.read(&db).map(|(files, _)| files)
    }

    fn compare_exchange(
        &self,
        scope: &str,
        expected: &[Entry],
        files: &[Entry],
    ) -> Result<bool, Error> {
        if scope != self.scope {
            return Err(Error::Denied);
        }
        let before = revision(scope, &snapshot(expected)?);
        let next = snapshot(files)?;
        let after = revision(scope, &next);
        let data = serde_json::to_string(&super::entries(next)).map_err(|_| Error::Storage)?;
        let mut db = self.db.lock().map_err(|_| Error::Storage)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| Error::Storage)?;
        if self.read(&tx)?.1 != before {
            return Ok(false);
        }
        let count = tx
            .execute(
                "INSERT INTO ever_zero_workspace_v1(id,revision,files) VALUES (?1,?2,?3)
            ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, files=excluded.files",
                params![self.key, after, data],
            )
            .map_err(|_| Error::Storage)?;
        if count != 1 {
            return Err(Error::Storage);
        }
        tx.commit().map_err(|_| Error::Indeterminate)?;
        Ok(true)
    }
}
