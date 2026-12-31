//! 059 FR-019–021. Per-kind private data independent of conversation text and lifecycle hooks.
use crate::{
    Error, Scope,
    records::{Records, Write, Written},
    runtime::checked,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fmt::Write as _;

const CAPACITY: usize = 128;

/// A host can provide its own authenticated session lookup.
pub trait DataSource {
    fn available(&self, scope: &Scope, session: &str, turn: Option<&str>) -> Result<bool, Error>;
}

#[derive(Clone, Copy)]
pub struct Target<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub kind: &'a str,
    /// Optional opening receipt of a retained turn.
    pub turn: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Read,
    Write,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Receipt {
    pub sequence: usize,
    pub replayed: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Item {
    pub sequence: usize,
    pub id: Option<String>,
    pub value: Value,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Page {
    pub events: Vec<Item>,
    pub cursor: usize,
    pub tail: usize,
}

#[derive(Serialize, Deserialize, PartialEq)]
struct Row(String, Option<String>, Option<usize>, Value);

impl Row {
    fn item(self, index: usize) -> Item {
        Item {
            sequence: index + 1,
            id: self.1,
            value: self.3,
        }
    }
}

fn position(rows: &[Row], id: &str) -> usize {
    rows.iter()
        .rposition(|r| r.1.as_deref() == Some(id))
        .map_or(0, |i| i + 1)
}

fn token(s: &str) -> bool {
    s.len() <= 64
        && s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.-".contains(&b))
}

fn hex(bytes: &[u8]) -> String {
    let mut result = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        write!(result, "{b:02x}").expect("write to string");
    }
    result
}

fn charge(left: &mut usize, n: usize) -> Result<(), Error> {
    *left = left.checked_sub(n).ok_or(Error::Limit)?;
    Ok(())
}

fn inspect(value: &mut Value, depth: usize, left: &mut usize) -> Result<(), Error> {
    if depth > 12 {
        return Err(Error::Limit);
    }
    match value {
        Value::Null => charge(left, 4),
        Value::Bool(_) => charge(left, 5),
        Value::String(s) => charge(left, s.len() + 2),
        Value::Number(number) => {
            let n = number
                .as_f64()
                .filter(|n| n.abs() <= 9_007_199_254_740_991.0)
                .ok_or(Error::Invalid)?;
            // Normalize integral floats, including negative zero, before comparing a replay.
            if n.fract() == 0.0 {
                *number = (n as i64).into();
            }
            charge(left, 24)
        }
        Value::Array(values) => {
            charge(left, 2 + values.len())?;
            for v in values {
                inspect(v, depth + 1, left)?;
            }
            Ok(())
        }
        Value::Object(fields) => {
            charge(left, 2)?;
            for (key, v) in fields {
                charge(left, key.len() + 4)?;
                inspect(v, depth + 1, left)?;
            }
            Ok(())
        }
    }
}

/// A binding never lends an application callback a database transaction.
pub struct SessionData<'a> {
    source: &'a dyn DataSource,
    target: Target<'a>,
    records: &'a mut dyn Records,
    authorize: &'a dyn Fn(Target<'_>, Access) -> bool,
    validate: &'a dyn Fn(&Value) -> bool,
    digest: [u8; 32],
    key: String,
}

impl<'a> SessionData<'a> {
    pub fn bind(
        source: &'a dyn DataSource,
        target: Target<'a>,
        records: &'a mut dyn Records,
        authorize: &'a dyn Fn(Target<'_>, Access) -> bool,
        validate: &'a dyn Fn(&Value) -> bool,
    ) -> Result<Self, Error> {
        if !token(target.kind) {
            return Err(Error::Invalid);
        }
        if let Some(turn) = target.turn {
            checked(turn, 512)?;
        }
        let digest: [u8; 32] = Sha256::new()
            .chain_update(b"session-data-v1\0")
            .chain_update(target.scope.key(target.session)?)
            .chain_update(target.kind.as_bytes())
            .chain_update([0])
            .chain_update(target.turn.unwrap_or_default().as_bytes())
            .finalize()
            .into();
        let key = format!("session-data:v1:{}", hex(&digest));
        Ok(Self {
            source,
            target,
            records,
            authorize,
            validate,
            digest,
            key,
        })
    }

    fn check(&self, access: Access) -> Result<(), Error> {
        if !(self.authorize)(self.target, access) {
            return Err(Error::Rejected);
        }
        if !self
            .source
            .available(self.target.scope, self.target.session, self.target.turn)?
        {
            return Err(Error::Unavailable);
        }
        Ok(())
    }

    fn value(&self, value: &mut Value) -> Result<(), Error> {
        inspect(value, 0, &mut 8192)?;
        if !(self.validate)(value) {
            return Err(Error::Invalid);
        }
        Ok(())
    }

    fn load(&self, access: Access) -> Result<(Vec<Row>, Option<String>), Error> {
        self.check(access)?;
        let result = self.records.get(&self.key).map_err(|_| Error::Storage)?;
        self.check(access)?;
        let Some(entry) = result else {
            return Ok((vec![], None));
        };
        if entry.value.len() > 8 * 1024 * 1024 {
            return Err(Error::Storage);
        }
        let (digest, mut rows): (String, Vec<Row>) =
            serde_json::from_str(&entry.value).map_err(|_| Error::Storage)?;
        if digest != hex(&self.digest) || rows.is_empty() || rows.len() > CAPACITY {
            return Err(Error::Storage);
        }
        let mut operations = HashSet::new();
        for index in 0..rows.len() {
            let Row(op, id, expected, _) = &rows[index];
            if op.len() != 64
                || !op
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                || !operations.insert(op.clone())
                || id.as_deref().is_some_and(|s| !token(s))
                || expected.is_some_and(|n| {
                    id.as_deref()
                        .is_none_or(|s| position(&rows[..index], s) != n)
                })
            {
                return Err(Error::Storage);
            }
            self.value(&mut rows[index].3).map_err(|_| Error::Storage)?;
        }
        self.check(access)?;
        Ok((rows, Some(entry.version)))
    }

    /// Use a fresh key for a new update. Reuse it for retries, including uncertain writes.
    pub fn emit(
        &mut self,
        operation: &str,
        id: Option<&str>,
        expected: Option<usize>,
        mut value: Value,
    ) -> Result<Receipt, Error> {
        self.check(Access::Write)?;
        checked(operation, 256)?;
        if id.is_some_and(|s| !token(s)) || expected.is_some_and(|n| id.is_none() || n > CAPACITY) {
            return Err(Error::Invalid);
        }
        let op = hex(&Sha256::new()
            .chain_update(b"session-data-op-v1\0")
            .chain_update(self.digest)
            .chain_update(operation.as_bytes())
            .finalize());
        self.value(&mut value)?;
        let mut next = Row(op, id.map(str::to_owned), expected, value);
        for _ in 0..8 {
            let (mut rows, version) = self.load(Access::Write)?;
            if let Some(i) = rows.iter().position(|row| row.0 == next.0) {
                if rows[i] != next {
                    return Err(Error::Conflict);
                }
                return Ok(Receipt {
                    sequence: i + 1,
                    replayed: true,
                });
            }
            if let (Some(name), Some(n)) = (id, expected)
                && position(&rows, name) != n
            {
                return Err(Error::Conflict);
            }
            if rows.len() >= CAPACITY {
                return Err(Error::Limit);
            }
            rows.push(next);
            let value =
                serde_json::to_string(&(hex(&self.digest), &rows)).map_err(|_| Error::Storage)?;
            let result = self
                .records
                .put(Write {
                    key: &self.key,
                    expected: version.as_deref(),
                    value: &value,
                })
                .map_err(|_| Error::Storage)?;
            self.check(Access::Write)?;
            if matches!(result, Written::Updated(_)) {
                return Ok(Receipt {
                    sequence: rows.len(),
                    replayed: false,
                });
            }
            next = rows.pop().ok_or(Error::Storage)?;
        }
        Err(Error::Conflict)
    }

    pub fn read(&self, after: usize, limit: usize) -> Result<Page, Error> {
        if !(1..=100).contains(&limit) || after > CAPACITY {
            return Err(Error::Cursor);
        }
        let (rows, _) = self.load(Access::Read)?;
        let tail = rows.len();
        if after > tail {
            return Err(Error::Cursor);
        }
        let events: Vec<_> = rows
            .into_iter()
            .enumerate()
            .skip(after)
            .take(limit)
            .map(|(i, row)| row.item(i))
            .collect();
        Ok(Page {
            cursor: after + events.len(),
            events,
            tail,
        })
    }

    pub fn items(&self) -> Result<Vec<Item>, Error> {
        let (rows, _) = self.load(Access::Read)?;
        let mut seen = HashSet::new();
        let mut items: Vec<_> = rows
            .into_iter()
            .enumerate()
            .rev()
            .filter(|(_, row)| row.1.as_ref().is_none_or(|id| seen.insert(id.clone())))
            .map(|(i, row)| row.item(i))
            .collect();
        items.reverse();
        Ok(items)
    }

    pub fn latest(&self, id: Option<&str>) -> Result<Option<Item>, Error> {
        if id.is_some_and(|s| !token(s)) {
            return Err(Error::Invalid);
        }
        let (rows, _) = self.load(Access::Read)?;
        Ok(rows
            .into_iter()
            .enumerate()
            .rev()
            .find(|(_, row)| id.is_none() || row.1.as_deref() == id)
            .map(|(i, row)| row.item(i)))
    }
}
