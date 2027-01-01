//! 059 FR-004. Scoped, leased work shared with the native TypeScript scheduler.
mod calendar;
pub use calendar::Cadence;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Invalid,
    Conflict,
    Unavailable,
}
pub type Result<T> = std::result::Result<T, Error>;

use calendar::instant;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
#[derive(Clone, Copy)]
pub struct Options {
    pub lease_ms: u64,
    pub retry_ms: u64,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            lease_ms: 60_000,
            retry_ms: 30_000,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Schedule {
    pub id: String,
    /// Untrusted text. Resolve the intended action and permissions in the host.
    pub message: String,
    pub when: Cadence,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Source {
    Static,
    Dynamic,
}
impl Source {
    fn name(self) -> &'static str {
        match self {
            Self::Static => "static",
            Self::Dynamic => "dynamic",
        }
    }
}
#[derive(Debug, Eq, PartialEq)]
pub enum Status {
    Active,
    Paused,
    Cancelled,
    Completed,
}

pub struct Entry {
    pub schedule: Schedule,
    pub source: Source,
    pub status: Status,
    pub due_at: Option<u64>,
}

#[derive(Clone, Copy)]
pub struct Owner<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    pub principal: &'a str,
}

pub struct Delivery {
    pub application: String,
    pub tenant: String,
    pub principal: String,
    pub schedule: Schedule,
    pub source: Source,
    pub occurrence_id: String,
    pub due_at: u64,
    pub attempt: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Dispatch {
    Delivered,
    Denied,
    Retry,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Delivered,
    Denied,
    Retry,
    LeaseLost,
}
pub struct TickResult {
    pub occurrence_id: String,
    pub status: Outcome,
}

fn nonblank(text: &str) -> bool {
    text.chars()
        .any(|c| (!c.is_whitespace() || c == '\u{85}') && c != '\u{feff}')
}

fn identifier(value: &str) -> bool {
    value.len() <= 256 && nonblank(value) && !value.bytes().any(|c| c < 32)
}

fn digest(parts: impl Serialize) -> Result<String> {
    let json = serde_json::to_vec(&parts).map_err(|_| Error::Invalid)?;
    let mut hex = String::with_capacity(64);
    for b in Sha256::digest(json) {
        write!(hex, "{b:02x}").expect("write to string");
    }
    Ok(hex)
}

impl Owner<'_> {
    /// Stable identity independent of the worker and storage provider.
    pub fn schedule_key(self, source: Source, id: &str) -> Result<String> {
        if ![self.application, self.tenant, self.principal, id]
            .into_iter()
            .all(identifier)
        {
            return Err(Error::Invalid);
        }
        digest([
            self.application,
            self.tenant,
            self.principal,
            source.name(),
            id,
        ])
    }

    pub fn occurrence_id(self, source: Source, id: &str, due_at: u64) -> Result<String> {
        digest((self.schedule_key(source, id)?, instant(due_at)?))
    }
}

/// Caller-visible operations. Resolve a fresh owner for each request.
pub trait ScheduleControl {
    fn create(&self, schedule: &Schedule) -> Result<bool>;
    fn cancel(&self, id: &str) -> Result<bool>;
    fn pause(&self, id: &str) -> Result<bool>;
    fn resume(&self, id: &str) -> Result<bool>;
    fn entries(&self) -> Result<Vec<Entry>>;
}

/// No transaction should span the dispatch callback. A stale claim cannot settle.
pub trait ScheduleLease {
    fn delivery(&self) -> &Delivery;
    fn renew(&self, now: u64) -> Result<bool>;
    fn settle(self, now: u64, decision: Dispatch) -> Result<TickResult>;
}

/// A host may supply another store or a durable queue with the same claim semantics.
pub trait ScheduleProvider {
    type Control<'a>: ScheduleControl
    where
        Self: 'a;
    type Lease<'a>: ScheduleLease
    where
        Self: 'a;
    fn for_caller<'a>(&'a self, owner: Owner<'a>) -> Result<Self::Control<'a>>;
    fn declare(&self, owner: Owner<'_>, schedule: &Schedule) -> Result<bool>;
    fn retire(&self, owner: Owner<'_>, id: &str) -> Result<bool>;
    fn claim_until(&self, now: u64, cutoff: u64) -> Result<Option<Self::Lease<'_>>>;

    fn claim(&self, now: u64) -> Result<Option<Self::Lease<'_>>> {
        self.claim_until(now, now)
    }

    /// Resolve current access for each attempt. A negative decision consumes this
    /// occurrence. An unavailable directory keeps it eligible for another attempt.
    fn tick_authorized(
        &self,
        limit: usize,
        now: impl Fn() -> u64,
        mut authorize: impl FnMut(&Delivery) -> Result<bool>,
        mut dispatch: impl FnMut(&Delivery, &dyn Fn() -> bool) -> Dispatch,
    ) -> Result<Vec<TickResult>> {
        self.tick(limit, now, |job, renew| match authorize(job) {
            Ok(false) => Dispatch::Denied,
            Ok(true) if renew() => dispatch(job, renew),
            _ => Dispatch::Retry,
        })
    }

    /// Drive a bounded batch. Use claim directly when work continues outside this call.
    fn tick(
        &self,
        limit: usize,
        now: impl Fn() -> u64,
        mut dispatch: impl FnMut(&Delivery, &dyn Fn() -> bool) -> Dispatch,
    ) -> Result<Vec<TickResult>> {
        if !(1..=100).contains(&limit) {
            return Err(Error::Invalid);
        }
        let cutoff = instant(now())?;
        let mut results = Vec::new();
        while results.len() < limit {
            let Some(lease) = self.claim_until(now(), cutoff)? else {
                break;
            };
            let decision = dispatch(lease.delivery(), &|| lease.renew(now()).unwrap_or(false));
            results.push(lease.settle(now(), decision)?);
        }
        Ok(results)
    }
}

#[cfg(feature = "sqlite")]
mod sqlite;
#[cfg(feature = "sqlite")]
pub use sqlite::{Caller, Lease, SqliteScheduler};
