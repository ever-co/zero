//! 069 FR-001–004. A host-owned, private collection with staged text changes.
//! The caller authenticates the scope and checks current grants on every call.
mod read;
mod snapshot;
pub use read::read_workspace_files;
#[cfg(feature = "sqlite")]
mod sqlite;
use serde::{Deserialize, Serialize};
use snapshot::{Files, matches, path, revision, snapshot, text, version};
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteWorkspace;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Error {
    Invalid,
    Limit,
    Conflict,
    Denied,
    Closed,
    Storage,
    Indeterminate,
}

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub path: String,
    pub text: String,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "name",
    content = "input",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Request {
    ReadFile {
        path: String,
    },
    WriteFile {
        path: String,
        text: String,
    },
    EditFile {
        path: String,
        version: String,
        find: String,
        replace: String,
    },
    Glob {
        pattern: String,
    },
    Grep {
        query: String,
    },
}

impl Request {
    pub fn operation(&self) -> &'static str {
        match self {
            Self::ReadFile { .. } => "read_file",
            Self::WriteFile { .. } => "write_file",
            Self::EditFile { .. } => "edit_file",
            Self::Glob { .. } => "glob",
            Self::Grep { .. } => "grep",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Line {
    pub path: String,
    pub line: usize,
    pub text: String,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Output {
    File { text: String, version: String },
    Saved { version: String },
    Paths { paths: Vec<String> },
    Lines { lines: Vec<Line> },
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub path: String,
    pub before: Option<String>,
    pub after: String,
}

#[derive(Debug, Serialize)]
pub struct Review {
    pub base: String,
    pub proposal: String,
    pub changes: Vec<Change>,
}

type Authorize<'a> = dyn Fn(&str, &str) -> bool + Send + Sync + 'a;

pub struct Workspace<'a> {
    scope: String,
    original: Files,
    current: Files,
    calls: u8,
    closed: bool,
    authorize: Box<Authorize<'a>>,
}

impl<'a> Workspace<'a> {
    pub fn new(
        scope: &str,
        files: &[Entry],
        calls: u8,
        authorize: impl Fn(&str, &str) -> bool + Send + Sync + 'a,
    ) -> Result<Self, Error> {
        if scope.is_empty()
            || scope.len() > 512
            || scope.contains('\0')
            || !(1..=64).contains(&calls)
        {
            return Err(Error::Invalid);
        }
        let original = snapshot(files)?;
        Ok(Self {
            scope: scope.to_owned(),
            current: original.clone(),
            original,
            calls,
            closed: false,
            authorize: Box::new(authorize),
        })
    }

    fn check(&self, operation: &str) -> Result<(), Error> {
        if self.closed {
            return Err(Error::Closed);
        }
        if !(self.authorize)(&self.scope, operation) {
            return Err(Error::Denied);
        }
        Ok(())
    }

    pub fn call(&mut self, input: Request) -> Result<Output, Error> {
        if self.closed {
            return Err(Error::Closed);
        }
        self.calls = self.calls.checked_sub(1).ok_or(Error::Limit)?;
        self.check(input.operation())?;
        match input {
            Request::ReadFile { path: name } => {
                let body = self.current.get(&name).ok_or(Error::Invalid)?;
                Ok(Output::File {
                    text: body.clone(),
                    version: version(body),
                })
            }
            Request::WriteFile {
                path: name,
                text: body,
            } => {
                if !path(&name, false) || !text(&body) {
                    return Err(Error::Invalid);
                }
                if self.current.contains_key(&name) {
                    return Err(Error::Conflict);
                }
                self.put(name, body)
            }
            Request::EditFile {
                path: name,
                version: expected,
                find,
                replace,
            } => {
                if expected.len() != 64
                    || !expected
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
                    || find.is_empty()
                    || !text(&find)
                    || !text(&replace)
                {
                    return Err(Error::Invalid);
                }
                let previous = self.current.get(&name).ok_or(Error::Invalid)?;
                let start = previous.find(&find).ok_or(Error::Conflict)?;
                if version(previous) != expected || previous.rfind(&find) != Some(start) {
                    return Err(Error::Conflict);
                }
                self.put(name, previous.replacen(&find, &replace, 1))
            }
            Request::Glob { pattern } => {
                if !path(&pattern, true) {
                    return Err(Error::Invalid);
                }
                let paths: Vec<_> = self
                    .current
                    .keys()
                    .filter(|name| matches(&pattern, name))
                    .cloned()
                    .collect();
                if paths.len() > 64 {
                    return Err(Error::Limit);
                }
                Ok(Output::Paths { paths })
            }
            Request::Grep { query } => {
                if query.is_empty() || query.len() > 256 || query.contains(['\n', '\r', '\0']) {
                    return Err(Error::Invalid);
                }
                let mut lines = Vec::new();
                let mut bytes = 0;
                for (path, body) in &self.current {
                    for (i, raw) in body.split('\n').enumerate() {
                        if !raw.contains(&query) {
                            continue;
                        }
                        let line = raw.strip_suffix('\r').unwrap_or(raw);
                        bytes += path.len() + line.len();
                        if lines.len() == 64 || bytes > 16_384 {
                            return Err(Error::Limit);
                        }
                        lines.push(Line {
                            path: path.clone(),
                            line: i + 1,
                            text: line.into(),
                        });
                    }
                }
                Ok(Output::Lines { lines })
            }
        }
    }

    fn put(&mut self, path: String, text: String) -> Result<Output, Error> {
        let mut next = self.current.clone();
        let version = version(&text);
        next.insert(path, text);
        self.current = snapshot(&entries(next))?;
        Ok(Output::Saved { version })
    }

    pub fn review(&self) -> Result<Review, Error> {
        self.check("review")?;
        let changes = self
            .current
            .iter()
            .filter(|(path, text)| self.original.get(*path) != Some(*text))
            .map(|(path, text)| Change {
                path: path.clone(),
                before: self.original.get(path).cloned(),
                after: text.clone(),
            })
            .collect();
        Ok(Review {
            base: revision(&self.scope, &self.original),
            proposal: revision(&self.scope, &self.current),
            changes,
        })
    }

    /// The caller performs a conditional write against the approved base after this check.
    pub fn release(
        &mut self,
        live: &[Entry],
        base: &str,
        proposal: &str,
    ) -> Result<Vec<Entry>, Error> {
        self.check("release")?;
        if base != revision(&self.scope, &self.original)
            || base != revision(&self.scope, &snapshot(live)?)
            || proposal != revision(&self.scope, &self.current)
        {
            return Err(Error::Conflict);
        }
        let files = std::mem::take(&mut self.current);
        self.close();
        Ok(entries(files))
    }

    pub fn close(&mut self) {
        self.closed = true;
        self.current.clear();
        self.original.clear();
    }
}

fn entries(files: Files) -> Vec<Entry> {
    files
        .into_iter()
        .map(|(path, text)| Entry { path, text })
        .collect()
}

/// The host binds a single store to the reader. Compare the entire original snapshot
/// atomically and return false on a stale base. Report ambiguous outcomes as errors.
pub trait Storage {
    type Failure;
    fn load(&self, scope: &str) -> Result<Vec<Entry>, Self::Failure>;
    fn compare_exchange(
        &self,
        scope: &str,
        expected: &[Entry],
        files: &[Entry],
    ) -> Result<bool, Self::Failure>;
}

impl Workspace<'_> {
    pub fn publish(
        &mut self,
        storage: &impl Storage,
        base: &str,
        proposal: &str,
    ) -> Result<(), Error> {
        self.check("release")?;
        let live = storage.load(&self.scope).map_err(|_| Error::Storage)?;
        let approved = self.release(&live, base, proposal)?;
        match storage.compare_exchange(&self.scope, &live, &approved) {
            Ok(true) => Ok(()),
            Ok(false) => Err(Error::Conflict),
            Err(_) => Err(Error::Indeterminate),
        }
    }
}
