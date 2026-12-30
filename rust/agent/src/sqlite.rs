//! Optional SQLite session adapter. No transaction spans a model callback.
use crate::{Error, SessionRecord, SessionStore};
mod shared;
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

pub struct SqliteStore {
    db: Mutex<Connection>,
    shared: bool,
}

impl SqliteStore {
    /// Create a verified snapshot in a private host-owned directory. A failed
    /// copy must be quarantined and cannot be promoted as a valid backup.
    pub fn snapshot(&mut self, destination: impl AsRef<Path>) -> Result<(), Error> {
        let path = destination.as_ref();
        if !path.is_absolute() {
            return Err(Error::Invalid);
        }
        let target = path.to_str().ok_or(Error::Invalid)?;
        let db = self.db.get_mut().map_err(|_| Error::Storage)?;
        let mut options = std::fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        drop(options.open(path).map_err(|_| Error::Storage)?);
        db.execute("VACUUM INTO ?1", [target])
            .map_err(|_| Error::Storage)?;
        let copy = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| Error::Storage)?;
        let health: String = copy
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(|_| Error::Storage)?;
        if health != "ok" {
            return Err(Error::Storage);
        }
        copy.prepare("SELECT revision,record FROM ever_zero_agent_sessions_v1")
            .map_err(|_| Error::Storage)?;
        Ok(())
    }

    /// Open the v1 journal for both native hosts. Validate its portable encoding
    /// on every load and before any write. Never select a different table on failure.
    pub fn open_shared(path: impl AsRef<Path>) -> Result<Self, Error> {
        if !path.as_ref().is_absolute() {
            return Err(Error::Invalid);
        }
        let mut store = Self::open(path)?;
        store.shared = true;
        Ok(store)
    }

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
        Ok(Self {
            db: Mutex::new(db),
            shared: false,
        })
    }
}

impl SessionStore for SqliteStore {
    fn load(&self, key: &[u8; 32]) -> Result<Option<SessionRecord>, Error> {
        let db = self.db.lock().map_err(|_| Error::Storage)?;
        let result = db
            .query_row(
                "SELECT revision, record FROM ever_zero_agent_sessions_v1 WHERE key = ?1",
                [key.as_slice()],
                |row| {
                    let bytes = row
                        .get_ref(1)?
                        .as_blob()
                        .map_err(|_| rusqlite::Error::InvalidQuery)?;
                    if self.shared && bytes.len() > shared::MAX_BYTES {
                        return Err(rusqlite::Error::InvalidQuery);
                    }
                    Ok((row.get::<_, i64>(0)?, bytes.to_vec()))
                },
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
        if self.shared {
            shared::validate(&row).map_err(|_| Error::Storage)?;
            if serde_json::to_vec(&row).map_err(|_| Error::Storage)? != bytes {
                return Err(Error::Storage);
            }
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
        if self.shared {
            shared::validate(next).map_err(|_| Error::Storage)?;
        }
        let bytes = serde_json::to_vec(next).map_err(|_| Error::Storage)?;
        if self.shared && bytes.len() > shared::MAX_BYTES {
            return Err(Error::Storage);
        }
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
