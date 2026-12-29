//! Optional SQLite session adapter. No transaction spans a model callback.
use crate::{Error, SessionRecord, SessionStore};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

pub struct SqliteStore {
    db: Mutex<Connection>,
}

impl SqliteStore {
    /// Open a host-owned private file. The SQLite schema is specific to this
    /// adapter. The shared contract defines observable outcomes.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, Error> {
        let path = path.as_ref();
        if path.as_os_str().is_empty()
            || path == Path::new(":memory:")
            || path.as_os_str().as_encoded_bytes().starts_with(b"file:")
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
            "PRAGMA synchronous = FULL;
             CREATE TABLE IF NOT EXISTS ever_zero_agent_sessions_v1 (
                key BLOB PRIMARY KEY, revision INTEGER NOT NULL, record BLOB NOT NULL
             ) STRICT, WITHOUT ROWID;",
        )
        .map_err(|_| Error::Storage)?;
        Ok(Self { db: Mutex::new(db) })
    }
}

impl SessionStore for SqliteStore {
    fn load(&self, key: &[u8; 32]) -> Result<Option<SessionRecord>, Error> {
        let db = self.db.lock().map_err(|_| Error::Storage)?;
        let result = db
            .query_row(
                "SELECT revision, record FROM ever_zero_agent_sessions_v1 WHERE key = ?1",
                [key.as_slice()],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?)),
            )
            .optional()
            .map_err(|_| Error::Storage)?;
        let Some((revision, bytes)) = result else {
            return Ok(None);
        };
        let row: SessionRecord = serde_json::from_slice(&bytes).map_err(|_| Error::Storage)?;
        if u64::try_from(revision).ok() != Some(row.revision()) || revision == 0 {
            return Err(Error::Storage);
        }
        Ok(Some(row))
    }

    fn compare_and_set(
        &self,
        key: &[u8; 32],
        expected: u64,
        next: &SessionRecord,
    ) -> Result<bool, Error> {
        if Some(next.revision()) != expected.checked_add(1) {
            return Err(Error::Storage);
        }
        let revision = i64::try_from(next.revision()).map_err(|_| Error::Storage)?;
        let expected = i64::try_from(expected).map_err(|_| Error::Storage)?;
        let bytes = serde_json::to_vec(next).map_err(|_| Error::Storage)?;
        let db = self.db.lock().map_err(|_| Error::Storage)?;
        let changed = if expected == 0 {
            db.execute(
                "INSERT INTO ever_zero_agent_sessions_v1 (key, revision, record)
                 VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING",
                params![key.as_slice(), revision, bytes],
            )
        } else {
            db.execute(
                "UPDATE ever_zero_agent_sessions_v1 SET revision = ?2, record = ?3
                 WHERE key = ?1 AND revision = ?4",
                params![key.as_slice(), revision, bytes, expected],
            )
        }
        .map_err(|_| Error::Storage)?;
        Ok(changed == 1)
    }
}
