//! 066 FR-009–012. Authorized follow-ups from trusted application workers.
use sha2::{Digest, Sha256};
use std::fmt::Write;

#[derive(Clone, Copy, Debug)]
pub struct Subject<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    pub principal: &'a str,
    pub occurrence: &'a str,
    pub subscription: &'a str,
}

/// Construct only from current, explicit permission to notify.
#[derive(Clone, Debug)]
pub struct NoticeGrant {
    pub binding: String,
    pub channel: String,
    pub audience: String,
    pub room: String,
    pub thread: String,
    /// UTC epoch milliseconds, exclusive.
    pub expires_at: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Effect {
    Posted,
    Denied,
    Indeterminate,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Posted,
    Denied,
    Indeterminate,
    Invalid,
    Conflict,
    Pending,
}

impl From<Effect> for Status {
    fn from(value: Effect) -> Self {
        match value {
            Effect::Posted => Self::Posted,
            Effect::Denied => Self::Denied,
            Effect::Indeterminate => Self::Indeterminate,
        }
    }
}

pub struct Receipt {
    pub scope: String,
    pub fingerprint: String,
    pub operation: String,
}

fn hash(values: &[&str]) -> String {
    let encoded = serde_json::to_vec(values).expect("string array");
    let mut hex = String::with_capacity(64);
    for b in Sha256::digest(encoded) {
        write!(hex, "{b:02x}").expect("write to string");
    }
    hex
}

impl Receipt {
    /// Derive an operator lookup key from a verified request and original grant.
    pub fn new(subject: Subject<'_>, text: &str, grant: &NoticeGrant) -> Self {
        let scope = hash(&[
            "notice-v1",
            subject.application,
            subject.tenant,
            subject.principal,
            subject.occurrence,
        ]);
        let fingerprint = hash(&[
            subject.subscription,
            &grant.binding,
            &grant.channel,
            &grant.audience,
            &grant.room,
            &grant.thread,
            text,
        ]);
        let operation = hash(&[&scope, &fingerprint]);
        Self {
            scope,
            fingerprint,
            operation,
        }
    }

    #[cfg(feature = "sqlite")]
    pub fn action_key(&self) -> crate::ledger::ActionKey {
        crate::ledger::ActionKey::from_receipt(&self.scope, &self.fingerprint)
    }
}

/// Reserve before invoking the effect. Never repeat an unconfirmed send.
pub trait NoticeLedger {
    fn record(&mut self, receipt: &Receipt, send: impl FnOnce() -> Effect) -> Status;
}

#[cfg(feature = "sqlite")]
impl NoticeLedger for crate::ledger::SqliteActionLedger {
    fn record(&mut self, receipt: &Receipt, send: impl FnOnce() -> Effect) -> Status {
        use crate::ledger::{ActionResponse, Mutation};
        let Ok(reply) = self.run(
            &receipt.action_key(),
            || {
                let body = match send() {
                    Effect::Posted => "posted",
                    Effect::Denied => "denied",
                    Effect::Indeterminate => "indeterminate",
                };
                Some(Mutation {
                    response: ActionResponse {
                        status: 200,
                        body: body.into(),
                    },
                    invalidate: false,
                })
            },
            || true,
        ) else {
            return Status::Indeterminate;
        };
        match (reply.status, reply.body.as_str()) {
            (200, "posted") => Status::Posted,
            (200, "denied") => Status::Denied,
            (409, _) => Status::Conflict,
            (503, _) => Status::Pending,
            _ => Status::Indeterminate,
        }
    }
}

fn valid(value: &str, text: bool) -> bool {
    value.len() <= if text { 4096 } else { 512 }
        && value.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
        && !value
            .bytes()
            .any(|b| b.is_ascii_control() && !(text && matches!(b, b'\n' | b'\t')))
}

pub struct Installation<'a> {
    pub channel: &'a str,
    pub audience: &'a str,
}

/// Keep authentication, membership checks and transport credentials in the host.
pub trait NoticeHost {
    fn now(&self) -> u64;
    fn authorize(&mut self, subject: Subject<'_>) -> Option<NoticeGrant>;
    fn active(&mut self) -> bool;
    fn post(&mut self, grant: &NoticeGrant, text: &str, operation: &str) -> Effect;
}

pub fn deliver(
    installation: Installation<'_>,
    ledger: &mut impl NoticeLedger,
    host: &mut impl NoticeHost,
    subject: Subject<'_>,
    text: &str,
) -> Status {
    if ![
        subject.application,
        subject.tenant,
        subject.principal,
        subject.occurrence,
        subject.subscription,
    ]
    .into_iter()
    .all(|field| valid(field, false))
        || !valid(text, true)
    {
        return Status::Invalid;
    }
    let approved = |grant: &NoticeGrant, now: u64| {
        grant.channel == installation.channel
            && grant.audience == installation.audience
            && [
                &grant.binding,
                &grant.channel,
                &grant.audience,
                &grant.room,
                &grant.thread,
            ]
            .into_iter()
            .all(|field| valid(field, false))
            && grant.expires_at <= 9_007_199_254_740_991
            && now < grant.expires_at
    };
    let Some(first) = host.authorize(subject).filter(|g| approved(g, host.now())) else {
        return Status::Denied;
    };
    let receipt = Receipt::new(subject, text, &first);
    ledger.record(&receipt, || {
        let Some(grant) = host.authorize(subject).filter(|g| approved(g, host.now())) else {
            return Effect::Denied;
        };
        if Receipt::new(subject, text, &grant).fingerprint != receipt.fingerprint
            || !host.active()
            || host.now() >= grant.expires_at
        {
            return Effect::Denied;
        }
        host.post(&grant, text, &receipt.operation)
    })
}
