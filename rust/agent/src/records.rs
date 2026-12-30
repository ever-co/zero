//! Spec 073. Private, versioned UTF-8 session records.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RecordError {
    Invalid,
    Limit,
    Unavailable,
}
pub struct Entry {
    pub value: String,
    pub version: String,
}

#[derive(Clone, Copy)]
pub struct Write<'a> {
    pub key: &'a str,
    pub expected: Option<&'a str>,
    pub value: &'a str,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Written {
    Updated(String),
    Conflict,
}

/// Bind a store to a private host namespace. A conflict is local to one operation.
/// The caller can safely retry if storage fails before a transaction commits.
pub trait Records {
    fn get(&self, key: &str) -> Result<Option<Entry>, RecordError>;
    fn batch(&mut self, writes: &[Write<'_>]) -> Result<Vec<Written>, RecordError>;
    fn put(&mut self, write: Write<'_>) -> Result<Written, RecordError> {
        self.batch(&[write])?.pop().ok_or(RecordError::Unavailable)
    }
    fn list(&self, prefix: &str) -> Result<Vec<String>, RecordError>;
    fn remove(&mut self, key: &str) -> Result<(), RecordError>;
    fn remove_prefix(&mut self, prefix: &str) -> Result<(), RecordError>;
}

#[cfg(feature = "sqlite")]
mod sqlite;
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteRecords;
