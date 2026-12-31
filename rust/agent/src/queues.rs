//! 061 FR-001–004, FR-010–012. Authorized job references and scheduled delivery.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

#[cfg(feature = "sqlite-queues")]
mod sqlite;
#[cfg(feature = "sqlite-queues")]
pub use sqlite::SqliteQueue;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Invalid,
    Mismatch,
    Permission,
    LeaseLost,
    Unavailable,
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Scope<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    pub principal: &'a str,
    pub queue: &'a str,
}

fn token(s: &str) -> bool {
    (1..=256).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:/-".contains(&c))
}

fn digest(parts: &[&str]) -> Result<String> {
    let json = serde_json::to_vec(parts).map_err(|_| Error::Invalid)?;
    let mut hex = String::with_capacity(64);
    for b in Sha256::digest(json) {
        write!(hex, "{b:02x}").expect("write to string");
    }
    Ok(hex)
}

impl Scope<'_> {
    fn scoped(&self, domain: &str) -> Result<String> {
        let Self {
            application,
            tenant,
            principal,
            queue,
        } = *self;
        if ![application, tenant, principal, queue]
            .into_iter()
            .all(token)
        {
            return Err(Error::Invalid);
        }
        digest(&[domain, application, tenant, principal, queue])
    }

    pub fn partition(&self) -> Result<String> {
        self.scoped("queue-v1")
    }

    pub fn namespace(&self) -> Result<String> {
        Ok(format!("zero-{}", self.scoped("scheduled-queue-v1")?))
    }

    pub fn operation(&self, job: &Job) -> Result<String> {
        if !token(&job.reference) || !token(&job.key) {
            return Err(Error::Invalid);
        }
        digest(&["operation", &self.partition()?, &job.key])
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Task,
    Rebake,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Job {
    pub kind: Kind,
    #[serde(rename = "ref")]
    pub reference: String,
    /// Reuse only for the same effect within this scope.
    pub key: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Access {
    Publish,
    Consume,
}

#[derive(Clone, Copy)]
pub struct Options {
    pub max_attempts: u32,
    pub retry_seconds: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            max_attempts: 5,
            retry_seconds: 30,
        }
    }
}

pub struct Delivery {
    /// An untrusted reference. Resolve under the current grant at the destination.
    pub job: Job,
    pub operation_id: String,
    pub attempt: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Decision {
    Ack,
    Retry,
    Reject,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Poll {
    Idle,
    Ack,
    Retry,
    Duplicate,
    Quarantined,
}

/// The provider must authorize each operation and persist the outcome before acknowledging.
pub trait JobQueue {
    fn scope(&self) -> Scope<'_>;
    fn publish(&self, job: &Job) -> Result<String>;
    fn poll(&self, handle: &mut dyn FnMut(&Delivery) -> Decision) -> Result<Poll>;
}

pub struct ScheduledRoute<'a> {
    pub scope: Scope<'a>,
    pub id: &'a str,
    pub name: &'a str,
    pub binding: &'a str,
    pub kind: Kind,
    pub reference: &'a str,
}

/// Only construct after authenticating the delivery and its destination.
pub struct VerifiedOccurrence<'a> {
    pub namespace: &'a str,
    pub id: &'a str,
    pub name: &'a str,
    pub binding: &'a str,
    pub execution: &'a str,
}

impl ScheduledRoute<'_> {
    /// Recheck the current host record and permission independently of the queue grant.
    pub fn admit(
        &self,
        event: &VerifiedOccurrence<'_>,
        queue: &dyn JobQueue,
        current: impl FnOnce(&Self) -> Result<bool>,
    ) -> Result<String> {
        let namespace = self.scope.namespace()?;
        if ![self.id, self.name, self.binding, self.reference]
            .into_iter()
            .all(token)
        {
            return Err(Error::Invalid);
        }
        if queue.scope() != self.scope
            || namespace != event.namespace
            || self.id != event.id
            || self.name != event.name
            || self.binding != event.binding
            || !token(event.execution)
        {
            return Err(Error::Mismatch);
        }
        if !current(self)? {
            return Err(Error::Permission);
        }
        queue.publish(&Job {
            kind: self.kind,
            reference: self.reference.into(),
            key: digest(&["scheduled-job-v1", &namespace, self.id, event.execution])?,
        })
    }
}
