//! Spec 070. Request-scoped preferences. Permissions remain a host decision.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseScope {
    pub application: String,
    pub tenant: String,
    pub environment: String,
    pub targeting_key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Value {
    Boolean(bool),
    Integer(i64),
    Variant(String),
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Domain {
    Boolean,
    Variant { variants: Vec<String> },
    Integer { min: i64, max: i64 },
}

#[derive(Debug, Deserialize)]
pub struct Setting {
    pub key: String,
    pub source: String,
    pub fallback: Value,
    #[serde(flatten)]
    pub domain: Domain,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    Resolved,
    Missing,
    Invalid,
    Unavailable,
    Cancelled,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Decision {
    pub value: Value,
    pub reason: Reason,
}
pub type Snapshot = BTreeMap<String, Decision>;

#[derive(Debug, Clone, Copy)]
pub enum ReadError {
    Invalid,
    Unavailable,
}

pub trait ReleaseSource {
    /// The caller checks cancellation between reads. Enforce I/O timeouts in the client.
    fn read(&self, setting: &Setting, scope: &ReleaseScope) -> Result<Option<Value>, ReadError>;
}

impl ReleaseSource for BTreeMap<String, Value> {
    fn read(&self, setting: &Setting, _: &ReleaseScope) -> Result<Option<Value>, ReadError> {
        Ok(self.get(&setting.key).cloned())
    }
}

fn name(s: &str) -> bool {
    s.len() <= 63
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-'))
}

fn token(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

impl Domain {
    fn accepts(&self, value: &Value) -> bool {
        const MAX: i64 = 9_007_199_254_740_991;
        match (self, value) {
            (Self::Boolean, Value::Boolean(_)) => true,
            (Self::Integer { min, max }, Value::Integer(n)) => {
                *min >= -MAX && *max <= MAX && min <= n && n <= max
            }
            (Self::Variant { variants }, Value::Variant(v)) => {
                variants.len() <= 32
                    && variants.iter().all(|s| name(s))
                    && variants.iter().collect::<HashSet<_>>().len() == variants.len()
                    && variants.contains(v)
            }
            _ => false,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidRelease;

pub fn evaluate_release(
    table: &[Setting],
    scope: &ReleaseScope,
    sources: &BTreeMap<&str, &dyn ReleaseSource>,
    cancelled: impl Fn() -> bool,
) -> Result<Snapshot, InvalidRelease> {
    let mut keys = HashSet::new();
    if table.len() > 64
        || !token(&scope.application)
        || !token(&scope.environment)
        || !token(&scope.tenant)
        || scope.targeting_key.as_deref().is_some_and(|s| !token(s))
        || table.iter().any(|d| {
            !name(&d.key)
                || !name(&d.source)
                || !keys.insert(&d.key)
                || !d.domain.accepts(&d.fallback)
        })
    {
        return Err(InvalidRelease);
    }

    let mut snapshot = Snapshot::new();
    let mut stopped = false;
    for setting in table {
        let fallback = |reason| Decision {
            value: setting.fallback.clone(),
            reason,
        };
        stopped |= cancelled();
        let decision = if stopped {
            fallback(Reason::Cancelled)
        } else if let Some(source) = sources.get(setting.source.as_str()) {
            let read = source.read(setting, scope);
            stopped = cancelled();
            match read {
                _ if stopped => fallback(Reason::Cancelled),
                Ok(Some(value)) if setting.domain.accepts(&value) => Decision {
                    value,
                    reason: Reason::Resolved,
                },
                Ok(None) => fallback(Reason::Missing),
                Ok(Some(_)) | Err(ReadError::Invalid) => fallback(Reason::Invalid),
                Err(ReadError::Unavailable) => fallback(Reason::Unavailable),
            }
        } else {
            fallback(Reason::Unavailable)
        };
        snapshot.insert(setting.key.clone(), decision);
    }
    Ok(snapshot)
}
