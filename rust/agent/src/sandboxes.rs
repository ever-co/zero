//! Spec 072. Host-owned sandbox placements, independent of any machine SDK.
mod driver;
pub use driver::{Driver, Session, Target, manage};
use sha2::{Digest, Sha256};
use std::fmt::Write;
use uuid::Uuid;

pub struct Owner<'a> {
    pub installation: &'a str,
    pub tenant: &'a str,
    pub principal: &'a str,
    pub session: &'a str,
}

fn field(value: &str) -> bool {
    let whitespace = |c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    !value.trim_matches(whitespace).is_empty()
        && value.len() <= 512
        && !value.bytes().any(|b| b.is_ascii_control())
}
fn provider(name: &str) -> bool {
    name.len() <= 63
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}
fn generation(id: &str) -> bool {
    Uuid::try_parse(id).is_ok_and(|value| {
        value.get_version_num() == 4
            && value.get_variant() == uuid::Variant::RFC4122
            && value.to_string() == id
    })
}

impl Owner<'_> {
    pub fn slot(&self) -> Result<String, Failure> {
        let mut digest = Sha256::new();
        for part in [
            "zero-sandbox-v1",
            self.installation,
            self.tenant,
            self.principal,
            self.session,
        ] {
            if !field(part) {
                return Err(Failure::Invalid);
            }
            digest.update((part.len() as u32).to_be_bytes());
            digest.update(part.as_bytes());
        }
        let mut out = String::with_capacity(64);
        for b in digest.finalize() {
            write!(out, "{b:02x}").expect("write to string");
        }
        Ok(out)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Failure {
    Invalid,
    Busy,
    Cancelled,
    Stale,
    Gone,
    Unavailable,
    Uncertain,
    Policy,
}

#[derive(Clone, Copy)]
pub enum Request<'a> {
    Start(Option<&'a str>),
    Resume(&'a str),
    Idle(Option<&'a str>),
    End(Option<&'a str>),
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Job {
    Create,
    Recover,
    Attach,
    Pause,
    End,
}
pub struct Claim {
    pub job: Job,
    pub slot: String,
    pub backend: String,
    pub generation: String,
    pub template: Option<String>,
    pub machine: Option<String>,
    pub claim: String,
    pub until: i64,
}
pub enum Commit<'a> {
    Ready(&'a str),
    Paused,
    Ended,
    Gone,
    Failed,
}

pub trait Journal {
    fn begin(
        &mut self,
        owner: &Owner<'_>,
        backend: &str,
        request: Request<'_>,
        lease_ms: u32,
    ) -> Result<Option<Claim>, Failure>;
    fn finish(&mut self, claim: &Claim, result: Commit<'_>) -> Result<(), Failure>;
}

impl Request<'_> {
    pub fn validate(self, backend: &str, lease_ms: u32) -> Result<(), Failure> {
        if !provider(backend) || !(1000..=120000).contains(&lease_ms) {
            return Err(Failure::Invalid);
        }
        match self {
            Self::Start(Some(template)) if !field(template) => Err(Failure::Invalid),
            Self::Resume(id) | Self::Idle(Some(id)) | Self::End(Some(id)) if !generation(id) => {
                Err(Failure::Invalid)
            }
            _ => Ok(()),
        }
    }
}

#[cfg(feature = "sqlite")]
mod sqlite;
#[cfg(feature = "sqlite")]
pub use sqlite::SqlitePlacements;
