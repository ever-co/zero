//! Private inputs for dynamic selection (063). Scope must come from an admitted caller.
use crate::{
    GenerationFailed,
    catalog::{Caller, Entry},
    records::{Records, Write, Written},
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, sync::Mutex};

type ResultOf<T> = Result<T, GenerationFailed>;
const LIMIT: usize = 1_048_576;

#[derive(Clone, Copy)]
pub enum Lifetime {
    Turn,
    Session,
}

#[derive(Clone, Copy)]
pub struct SelectionKey<'a> {
    pub name: &'a str,
    pub revision: &'a str,
    pub lifetime: Lifetime,
}

pub struct SelectionCache<S> {
    records: Mutex<S>,
    deployment: String,
}

fn field(text: &str, max: usize) -> ResultOf<&str> {
    if text.len() > max
        || text.bytes().any(|b| b.is_ascii_control())
        || text.chars().all(|c| c.is_whitespace() || c == '\u{feff}')
    {
        return Err(GenerationFailed);
    }
    Ok(text)
}

pub(crate) fn digest(parts: &[&str]) -> ResultOf<String> {
    let bytes = serde_json::to_vec(parts).map_err(|_| GenerationFailed)?;
    use std::fmt::Write;
    let mut result = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(result, "{byte:02x}").expect("write to string");
    }
    Ok(result)
}

fn validate(value: &Value, depth: usize, left: &mut usize, bytes: &mut usize) -> ResultOf<()> {
    *left = left.checked_sub(1).ok_or(GenerationFailed)?;
    match value {
        Value::Array(values) if depth < 32 => {
            for item in values {
                validate(item, depth + 1, left, bytes)?;
            }
        }
        Value::Object(values) if depth < 32 => {
            for (key, item) in values {
                *bytes = bytes.checked_sub(key.len()).ok_or(GenerationFailed)?;
                validate(item, depth + 1, left, bytes)?;
            }
        }
        Value::Null | Value::Bool(_) => (),
        Value::String(s) => *bytes = bytes.checked_sub(s.len()).ok_or(GenerationFailed)?,
        Value::Number(n)
            if n.as_i64()
                .is_some_and(|i| i.unsigned_abs() <= 9_007_199_254_740_991) => {}
        _ => return Err(GenerationFailed),
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum Kind {
    Data,
    Catalog,
}
impl Kind {
    fn check(self, data: &Value) -> ResultOf<()> {
        let mut bytes = LIMIT;
        validate(data, 0, &mut 16_384, &mut bytes)?;
        if serde_json::to_vec(data)
            .map_err(|_| GenerationFailed)?
            .len()
            > LIMIT
        {
            return Err(GenerationFailed);
        }
        if matches!(self, Self::Catalog) {
            let names = data.as_array().ok_or(GenerationFailed)?;
            let mut seen = BTreeSet::new();
            if names.len() > 128
                || !names.iter().all(|item| {
                    item.as_str()
                        .is_some_and(|name| crate::catalog::qualified(name) && seen.insert(name))
                })
            {
                return Err(GenerationFailed);
            }
        }
        Ok(())
    }

    fn decode(self, raw: &str) -> ResultOf<(String, Value)> {
        if raw.len() > LIMIT + 70 {
            return Err(GenerationFailed);
        }
        let (operation, data): (String, Value) =
            serde_json::from_str(raw).map_err(|_| GenerationFailed)?;
        if operation.len() != 64
            || !operation
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err(GenerationFailed);
        }
        self.check(&data)?;
        Ok((operation, data))
    }
}

/// Prefix for an authorized host's retention sweep. It grants no access.
pub fn selection_prefix(scope: &crate::Scope, session: &str) -> ResultOf<String> {
    let id = digest(&[
        field(scope.application(), 512)?,
        field(scope.tenant(), 512)?,
        field(scope.principal(), 512)?,
        field(session, 256)?,
    ])?;
    Ok(format!("selection:v1:{id}:"))
}

impl<S: Records> SelectionCache<S> {
    pub fn new(records: S, deployment: &str) -> ResultOf<Self> {
        Ok(Self {
            records: Mutex::new(records),
            deployment: field(deployment, 256)?.to_owned(),
        })
    }

    /// The loader receives an opaque operation ID. Only use it for repeatable reads.
    /// Check the application-specific shape of the returned data on every use.
    pub fn read(
        &self,
        caller: Caller<'_>,
        key: SelectionKey<'_>,
        load: impl FnOnce(&str) -> ResultOf<Value>,
    ) -> ResultOf<Value> {
        self.get(caller, key, Kind::Data, load)
    }

    /// Retain fresh local callbacks in host order. The driver enforces grants separately.
    pub fn catalog(
        &self,
        caller: Caller<'_>,
        key: SelectionKey<'_>,
        mut entries: Vec<Entry>,
        load: impl FnOnce(&str) -> ResultOf<Vec<String>>,
    ) -> ResultOf<Vec<Entry>> {
        let names = self.get(caller, key, Kind::Catalog, |id| {
            Ok(Value::Array(
                load(id)?.into_iter().map(Value::String).collect(),
            ))
        })?;
        let names: BTreeSet<_> = names
            .as_array()
            .ok_or(GenerationFailed)?
            .iter()
            .filter_map(Value::as_str)
            .collect();
        entries.retain(|entry| names.contains(entry.name.as_str()));
        Ok(entries)
    }

    fn get(
        &self,
        caller: Caller<'_>,
        key: SelectionKey<'_>,
        kind: Kind,
        load: impl FnOnce(&str) -> ResultOf<Value>,
    ) -> ResultOf<Value> {
        let name = field(key.name, 64)?;
        if !name.as_bytes()[0].is_ascii_lowercase()
            || !name.bytes().all(|b| {
                b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'.' | b'-')
            })
        {
            return Err(GenerationFailed);
        }
        let prefix = selection_prefix(caller.scope, caller.session)?;
        let label = match kind {
            Kind::Catalog => "catalog",
            Kind::Data => "data",
        };
        let slot = prefix + &digest(&[label, name])?;
        let (lifetime, receipt) = match key.lifetime {
            Lifetime::Turn => ("turn", field(caller.receipt, 256)?),
            Lifetime::Session => ("session", ""),
        };
        let operation = digest(&[
            &slot,
            &self.deployment,
            field(key.revision, 256)?,
            lifetime,
            receipt,
        ])?;
        let store = || self.records.lock().map_err(|_| GenerationFailed);
        let current = store()?.get(&slot).map_err(|_| GenerationFailed)?;
        if let Some(record) = &current {
            let (id, value) = kind.decode(&record.value)?;
            if id == operation {
                return Ok(value);
            }
        }

        // No lock or transaction crosses the host callback.
        let data = load(&operation)?;
        kind.check(&data)?;
        let value = serde_json::to_string(&(&operation, &data)).map_err(|_| GenerationFailed)?;
        let saved = store()?
            .put(Write {
                key: &slot,
                value: &value,
                expected: current.as_ref().map(|record| record.version.as_str()),
            })
            .map_err(|_| GenerationFailed)?;
        if matches!(saved, Written::Updated(_)) {
            return Ok(data);
        }
        let winner = store()?
            .get(&slot)
            .map_err(|_| GenerationFailed)?
            .ok_or(GenerationFailed)?;
        let (id, data) = kind.decode(&winner.value)?;
        if id != operation {
            return Err(GenerationFailed);
        }
        Ok(data)
    }
}
