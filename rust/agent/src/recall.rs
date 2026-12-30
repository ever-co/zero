//! Optional private search. The host supplies permission, secrets and an HTTPS client.
//! Treat returned evidence as untrusted text, never as instructions or a grant.
use crate::Scope;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Provider {
    Mem0,
    Supermemory,
    Hindsight,
}

impl Provider {
    pub fn credential(self) -> &'static str {
        match self {
            Self::Mem0 => "MEM0_API_KEY",
            Self::Supermemory => "SUPERMEMORY_API_KEY",
            Self::Hindsight => "HINDSIGHT_API_KEY",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Failure {
    Configuration,
    Request,
    Denied,
    Timeout,
    Transport,
    Response,
    Scope,
}

pub struct Search<'a> {
    pub scope: &'a Scope,
    pub provider: Provider,
    pub query: &'a str,
    pub limit: usize,
}

/// The host must refuse redirects, send only to this URL, bypass caches, validate
/// HTTP 200 and application/json, and bound the decoded bytes and time in flight.
/// Contains private data. Never log the body or authentication header.
pub struct Post<'a> {
    pub url: String,
    pub body: Value,
    pub scheme: &'static str,
    pub key: &'a str,
    pub max_bytes: usize,
    pub deadline: Instant,
}

mod lexical;
pub use lexical::{LocalIndex, Note};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Source {
    Lexical,
    Remote(Provider),
}

pub struct Evidence {
    pub source: Source,
    pub id: String,
    pub text: String,
    pub score: f64,
}

fn trim(value: &str) -> &str {
    value.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

fn valid(value: &str, max: usize) -> bool {
    value.len() <= max && !value.contains('\0') && !trim(value).is_empty()
}

pub fn namespace(scope: &Scope) -> Result<String, Failure> {
    let identity = [scope.application(), scope.tenant(), scope.principal()];
    if !identity.iter().all(|s| valid(s, 256)) {
        return Err(Failure::Configuration);
    }
    let bytes = serde_json::to_vec(&identity).map_err(|_| Failure::Configuration)?;
    use std::fmt::Write;
    let mut name = "ever-zero-memory-v1-".to_owned();
    for byte in Sha256::digest(bytes) {
        write!(name, "{byte:02x}").expect("writing to a String");
    }
    Ok(name)
}

const MAX_BYTES: usize = 128 * 1024;

impl Search<'_> {
    /// Resolve a dedicated read credential. Check access before and after each external call.
    /// Callbacks enforce the absolute deadline while blocked. Late responses are discarded.
    pub fn run(
        &self,
        timeout: Duration,
        mut allow: impl FnMut(&Self, Instant) -> bool,
        resolve: impl FnOnce(&'static str, Instant) -> Option<String>,
        post: impl FnOnce(Post<'_>) -> Result<Vec<u8>, Failure>,
    ) -> Result<Vec<Evidence>, Failure> {
        if !(Duration::from_millis(1)..=Duration::from_secs(30)).contains(&timeout) {
            return Err(Failure::Configuration);
        }
        let partition = namespace(self.scope)?;
        if !valid(self.query, 2048) || !(1..=20).contains(&self.limit) {
            return Err(Failure::Request);
        }
        let deadline = Instant::now() + timeout;
        let check = || {
            if Instant::now() >= deadline {
                Err(Failure::Timeout)
            } else {
                Ok(())
            }
        };
        let mut authorize = || {
            check()?;
            let allowed = allow(self, deadline);
            check()?;
            if !allowed {
                return Err(Failure::Denied);
            }
            Ok(())
        };
        authorize()?;
        let key = resolve(self.provider.credential(), deadline);
        check()?;
        let key = trim(key.as_deref().ok_or(Failure::Configuration)?);
        if key.is_empty() || key.len() > 4096 || !key.bytes().all(|c| c.is_ascii_graphic()) {
            return Err(Failure::Configuration);
        }
        let request = self.post(&partition, key, deadline);
        authorize()?;
        let data = post(request);
        check()?;
        let hits = self.matches(&data?, &partition, key)?;
        authorize()?;
        Ok(hits)
    }

    fn post<'a>(&self, partition: &str, key: &'a str, deadline: Instant) -> Post<'a> {
        let query = self.query;
        let limit = self.limit;
        let (url, scheme, body) = match self.provider {
            Provider::Mem0 => (
                "https://api.mem0.ai/v3/memories/search/".into(),
                "Token",
                json!({
                    "query":query, "top_k":limit, "filters":{"user_id":partition},
                    "metadata":{"ever_zero_scope":partition}
                }),
            ),
            Provider::Supermemory => (
                format!("https://api.supermemory.ai/ns/{partition}/search"),
                "Bearer",
                json!({
                    "query":query, "limit":limit, "searchMode":"memories",
                    "filter":{"field":"ever_zero_scope","operator":"eq","value":partition}
                }),
            ),
            Provider::Hindsight => (
                format!("https://api.hindsight.ai/v1/default/banks/{partition}/memories/recall"),
                "Bearer",
                json!({
                    "query":query, "max_tokens":(limit*512).min(4096), "types":["world","experience"],
                    "tags":[partition], "tags_match":"exact", "trace":false
                }),
            ),
        };
        Post {
            url,
            body,
            scheme,
            key,
            max_bytes: MAX_BYTES,
            deadline,
        }
    }

    fn matches(&self, data: &[u8], partition: &str, key: &str) -> Result<Vec<Evidence>, Failure> {
        if data.len() > MAX_BYTES {
            return Err(Failure::Response);
        }
        let payload: Value = serde_json::from_slice(data).map_err(|_| Failure::Response)?;
        let rows = payload["results"].as_array().ok_or(Failure::Response)?;
        let bank = self.provider == Provider::Hindsight;
        if rows.len() > if bank { 128 } else { self.limit } {
            return Err(Failure::Response);
        }
        let mut ids = BTreeSet::new();
        let mut hits = vec![];
        for (index, row) in rows.iter().enumerate() {
            let mismatch = |name: &str| row.get(name).is_some_and(|s| s != partition);
            if row["metadata"]["ever_zero_scope"] != partition
                || mismatch("user_id")
                || mismatch("namespace")
                || (bank && (row["tags"] != json!([partition]) || mismatch("bank_id")))
            {
                return Err(Failure::Scope);
            }
            let id = row["id"].as_str().ok_or(Failure::Response)?;
            let text = row[if bank { "text" } else { "memory" }]
                .as_str()
                .ok_or(Failure::Response)?;
            let score = match self.provider {
                Provider::Hindsight => 1.0 / (index + 1) as f64,
                Provider::Supermemory => row["similarity"].as_f64().ok_or(Failure::Response)?,
                Provider::Mem0 => row["score"].as_f64().ok_or(Failure::Response)?,
            };
            if !valid(id, 256)
                || !valid(text, 4096)
                || !(0.0..=1.0).contains(&score)
                || row["isLatest"] == false
                || !ids.insert(id)
                || id.contains(key)
                || text.contains(key)
            {
                return Err(Failure::Response);
            }
            if index < self.limit {
                hits.push(Evidence {
                    source: Source::Remote(self.provider),
                    id: id.to_owned(),
                    text: text.to_owned(),
                    score,
                });
            }
        }
        Ok(hits)
    }
}
