//! Same file format and publication fence as the Node adapter, spec 058 FR-015.
use super::{PageContent, PageError, PageRecord, PageStore, validate};
use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;

pub struct SqlitePageStore(Connection);

impl SqlitePageStore {
    pub fn open(path: &Path) -> Result<Self, PageError> {
        if path.as_os_str().is_empty() || path == Path::new(":memory:") {
            return Err(PageError::Storage);
        }
        let db = Connection::open(path).map_err(|_| PageError::Storage)?;
        db.execute_batch(
            "PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS ever_pages_v1 (
  tag TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
  html TEXT, json TEXT, markdown TEXT,
  CHECK ((html IS NULL AND json IS NULL AND markdown IS NULL)
    OR (html IS NOT NULL AND json IS NOT NULL AND markdown IS NOT NULL AND
        length(CAST(html AS BLOB)) + length(CAST(json AS BLOB)) +
        length(CAST(markdown AS BLOB)) <= 4194304))
) STRICT;",
        )
        .map_err(|_| PageError::Storage)?;
        Ok(Self(db))
    }
}

impl PageStore for SqlitePageStore {
    fn read(&self, tag: &str) -> Result<PageRecord, PageError> {
        let row = self
            .0
            .query_row(
                "SELECT revision, html, json, markdown FROM ever_pages_v1 WHERE tag=?",
                [tag],
                |r| {
                    let content = match r.get::<_, Option<String>>(1)? {
                        Some(html) => Some(PageContent {
                            html,
                            json: r.get(2)?,
                            markdown: r.get(3)?,
                        }),
                        None => None,
                    };
                    Ok(PageRecord {
                        revision: r
                            .get::<_, i64>(0)?
                            .try_into()
                            .map_err(|_| rusqlite::Error::InvalidQuery)?,
                        content,
                    })
                },
            )
            .optional()
            .map_err(|_| PageError::Storage)?
            .unwrap_or_default();
        validate(row.revision, row.content.as_ref())?;
        Ok(row)
    }

    fn commit(
        &self,
        tag: &str,
        expected: u64,
        content: Option<PageContent>,
    ) -> Result<bool, PageError> {
        validate(expected.saturating_add(1), content.as_ref())?;
        let (html, json, markdown) = match content {
            Some(c) => (Some(c.html), Some(c.json), Some(c.markdown)),
            None => (None, None, None),
        };
        let changed = if expected == 0 {
            self.0.execute(
                "INSERT INTO ever_pages_v1 (tag,revision,html,json,markdown)
                VALUES (?,1,?,?,?) ON CONFLICT(tag) DO NOTHING",
                params![tag, html, json, markdown],
            )
        } else {
            self.0.execute(
                "UPDATE ever_pages_v1 SET revision=revision+1, html=?, json=?, markdown=?
                WHERE tag=? AND revision=?",
                params![html, json, markdown, tag, expected as i64],
            )
        };
        Ok(changed.map_err(|_| PageError::Storage)? == 1)
    }
}
