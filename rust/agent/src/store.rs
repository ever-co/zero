//! Session persistence. A successful compare-and-set always advances one revision.
use crate::Error;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// Private data for one opaque scoped session key. Custom stores may serialize
/// the record and read its version. Its representation is internal to this crate.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct SessionRecord {
    pub(crate) revision: u64,
    pub(crate) ended: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) expires_at_ms: Option<u64>,
    pub(crate) turns: Vec<StoredTurn>,
}

impl SessionRecord {
    pub fn revision(&self) -> u64 {
        self.revision
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Draft {
    pub policy: String,
    pub opening_hash: [u8; 32],
    pub edits: Vec<Edit>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Edit {
    pub receipt: String,
    pub key: [u8; 32],
    pub message_hash: [u8; 32],
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct StoredTurn {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steering: Option<Draft>,
    pub receipt: String,
    pub key: [u8; 32],
    pub message: String,
    pub state: State,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    /// Optional count of visible tool calls during a generation on another host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<[u8; 32]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<crate::FileInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_hash: Option<[u8; 32]>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) enum State {
    Waiting(Box<crate::interaction::Pending>),
    Cancelled,
    Running,
    Completed(String),
    Failed,
    Forgotten,
}

pub trait SessionStore: Send + Sync {
    fn load(&self, key: &[u8; 32]) -> Result<Option<SessionRecord>, Error>;

    /// Atomically create an absent key at expected revision zero or replace
    /// exactly the expected revision. False means another writer won.
    fn compare_and_set(
        &self,
        key: &[u8; 32],
        expected: u64,
        next: &SessionRecord,
    ) -> Result<bool, Error>;
}

/// Clones share a process-local map, so a host may replace the provider while
/// preserving receipts for the same authorized application binding.
#[derive(Clone, Default)]
pub struct MemoryStore {
    rows: Arc<Mutex<HashMap<[u8; 32], SessionRecord>>>,
}

impl SessionStore for MemoryStore {
    fn load(&self, key: &[u8; 32]) -> Result<Option<SessionRecord>, Error> {
        Ok(self
            .rows
            .lock()
            .map_err(|_| Error::Storage)?
            .get(key)
            .cloned())
    }

    fn compare_and_set(
        &self,
        key: &[u8; 32],
        expected: u64,
        next: &SessionRecord,
    ) -> Result<bool, Error> {
        let mut rows = self.rows.lock().map_err(|_| Error::Storage)?;
        if Some(next.revision()) != expected.checked_add(1) {
            return Err(Error::Storage);
        }
        if rows.get(key).map_or(0, SessionRecord::revision) != expected {
            return Ok(false);
        }
        rows.insert(*key, next.clone());
        Ok(true)
    }
}
