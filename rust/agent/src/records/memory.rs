//! 073 FR-007. Each store owns one isolated namespace until dropped.
use super::*;
use std::collections::BTreeMap;
use uuid::Uuid;

pub struct MemoryRecords {
    rows: BTreeMap<String, Entry>,
    size: usize,
    max_bytes: usize,
    max_records: usize,
}

impl Default for MemoryRecords {
    fn default() -> Self {
        Self::new(64 * 1024 * 1024, 10_000).expect("valid memory record limits")
    }
}

impl MemoryRecords {
    pub fn new(max_bytes: usize, max_records: usize) -> Result<Self, RecordError> {
        if !(1..=0x7fff_ffff).contains(&max_bytes) || !(1..=10_000).contains(&max_records) {
            return Err(RecordError::Invalid);
        }
        Ok(Self {
            rows: BTreeMap::new(),
            size: 0,
            max_bytes,
            max_records,
        })
    }
}

impl Records for MemoryRecords {
    fn get(&self, key: &str) -> Result<Option<Entry>, RecordError> {
        check(key, 2048, false)?;
        Ok(self.rows.get(key).map(|row| Entry {
            value: row.value.clone(),
            version: row.version.clone(),
        }))
    }

    fn batch(&mut self, writes: &[Write<'_>]) -> Result<Vec<Written>, RecordError> {
        validate_batch(writes)?;
        let mut size = self.size;
        let mut count = self.rows.len();
        let mut pending = BTreeMap::<String, Entry>::new();
        let mut results = Vec::with_capacity(writes.len());
        for write in writes {
            let previous = pending.get(write.key).or_else(|| self.rows.get(write.key));
            if previous.map(|row| row.version.as_str()) != write.expected {
                results.push(Written::Conflict);
                continue;
            }
            if let Some(row) = previous {
                size -= row.value.len();
            } else {
                size += write.key.len();
                count += 1;
            }
            size += write.value.len();
            if size > self.max_bytes || count > self.max_records {
                return Err(RecordError::Limit);
            }
            let version = Uuid::new_v4().to_string();
            pending.insert(
                write.key.into(),
                Entry {
                    value: write.value.into(),
                    version: version.clone(),
                },
            );
            results.push(Written::Updated(version));
        }
        self.rows.extend(pending);
        self.size = size;
        Ok(results)
    }

    fn list(&self, prefix: &str) -> Result<Vec<String>, RecordError> {
        check(prefix, 2048, true)?;
        Ok(self
            .rows
            .range(prefix.to_owned()..)
            .take_while(|(k, _)| k.starts_with(prefix))
            .map(|(key, _)| key.clone())
            .collect())
    }

    fn remove(&mut self, key: &str) -> Result<(), RecordError> {
        check(key, 2048, false)?;
        if let Some(row) = self.rows.remove(key) {
            self.size -= key.len() + row.value.len();
        }
        Ok(())
    }

    fn remove_prefix(&mut self, prefix: &str) -> Result<(), RecordError> {
        check(prefix, 2048, false)?;
        for key in self.list(prefix)? {
            self.remove(&key)?;
        }
        Ok(())
    }
}
