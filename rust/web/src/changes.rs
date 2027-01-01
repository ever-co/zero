//! 065 FR-007/008. Host-approved JSON changes with shared TypeScript and Rust receipts.
use crate::ledger::{ActionKey, ActionResponse, Mutation, SqliteActionLedger, digest};
use http::Uri;
use serde::Serialize;
use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize)]
#[serde(untagged)]
pub enum Scalar<'a> {
    Text(&'a str),
    Integer(i64),
    Boolean(bool),
}

#[derive(Clone, Copy)]
pub enum Mode {
    Caller,
    Application,
}

/// Host input only. Verify endpoint, field permissions, identity and grants in the application policy.
pub struct Change<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    pub principal: &'a str,
    pub request_key: &'a str,
    pub operation: &'a str,
    pub target: &'a str,
    pub fields: BTreeMap<&'a str, Scalar<'a>>,
    pub mode: Mode,
    pub credential_name: &'a str,
    pub account: &'a str,
    pub generation: &'a str,
}

pub struct Intent<'a> {
    pub change: &'a Change<'a>,
    pub json: String,
    pub digest: String,
    key: ActionKey,
}

pub struct Approval {
    pub digest: String,
    pub expires_at_ms: u64,
}

/// The value is an opaque capability. Keep it out of the model, ledger and approval UI.
pub struct Credential<T> {
    pub account: String,
    pub generation: String,
    pub value: T,
}

pub trait Host {
    type Access;
    /// Check operation, exact URL, current identity, role, typed fields and account on each call.
    fn authorized(&self, intent: &Intent<'_>) -> bool;
    fn confirmation(&self, intent: &Intent<'_>) -> Option<Approval>;
    fn resolve(&self, intent: &Intent<'_>) -> Option<Credential<Self::Access>>;
    /// POST once, without redirects or retries. Use the digest as Idempotency-Key.
    /// Discard the body and return only the HTTP status, or None on uncertainty.
    fn post(&self, intent: &Intent<'_>, credential: Self::Access) -> Option<u16>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Accepted,
    Denied,
    Conflict,
    Indeterminate,
}

fn field(text: &str, max: usize) -> bool {
    !text.trim().is_empty()
        && text.encode_utf16().count() <= max
        && !text.bytes().any(|b| b.is_ascii_control())
}

fn name(text: &str) -> bool {
    text.len() <= 64
        && text.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn target(value: &str) -> bool {
    let Ok(uri) = value.parse::<Uri>() else {
        return false;
    };
    let Some(authority) = uri.authority() else {
        return false;
    };
    value.len() <= 8192
        && value.starts_with("https://")
        && !value.contains(['@', '#', '\\'])
        && !authority.host().is_empty()
        && authority.as_str().is_ascii()
        && uri == value
        && value.is_ascii()
        && !authority.as_str().contains('%')
        && uri.path().split('/').skip(1).all(|part| {
            !matches!(part, "." | "..")
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'~'))
        })
}

impl Change<'_> {
    fn prepare(&self) -> Option<Intent<'_>> {
        if ![self.application, self.tenant, self.principal]
            .iter()
            .all(|s| field(s, 512))
            || ![self.request_key, self.account, self.generation]
                .iter()
                .all(|s| field(s, 256))
            || !name(self.operation)
            || !target(self.target)
            || self.credential_name.len() > 128
            || !self
                .credential_name
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_uppercase)
            || !self
                .credential_name
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
            || self.fields.len() > 24
        {
            return None;
        }
        for (key, value) in &self.fields {
            if !name(key)
                || matches!(
                    *key,
                    "prototype"
                        | "constructor"
                        | "toString"
                        | "valueOf"
                        | "isPrototypeOf"
                        | "toLocaleString"
                        | "hasOwnProperty"
                        | "propertyIsEnumerable"
                )
            {
                return None;
            }
            match value {
                Scalar::Text(s)
                    if s.is_empty()
                        || s.encode_utf16().count() > 512
                        || s.bytes().any(|b| b.is_ascii_control()) =>
                {
                    return None;
                }
                Scalar::Integer(i) if i.unsigned_abs() > 9_007_199_254_740_991 => return None,
                _ => {}
            }
        }
        let json = serde_json::to_string(&self.fields).ok()?;
        if json.len() > 16_384 {
            return None;
        }
        let scope = serde_json::to_string(&[
            "api.write.v1",
            self.application,
            self.tenant,
            self.principal,
            self.request_key,
        ])
        .ok()?;
        let mode = match self.mode {
            Mode::Caller => "caller",
            Mode::Application => "application",
        };
        let encoded = serde_json::to_vec(&[
            &scope,
            self.operation,
            "POST",
            self.target,
            &json,
            self.credential_name,
            mode,
            self.account,
            self.generation,
        ])
        .ok()?;
        let fingerprint = digest(&encoded);
        let key = ActionKey::from_receipt(&scope, &fingerprint);
        Some(Intent {
            change: self,
            json,
            digest: fingerprint,
            key,
        })
    }

    /// Preview only for the authenticated host. No account exchange or ledger reservation.
    pub fn review(&self, host: &impl Host) -> Option<Intent<'_>> {
        self.prepare().filter(|intent| host.authorized(intent))
    }

    /// Rebuild the intent from trusted inputs. Never execute an editable preview returned by a client.
    pub fn execute(&self, host: &impl Host, ledger: &mut SqliteActionLedger) -> Outcome {
        let Some(intent) = self.prepare() else {
            return Outcome::Denied;
        };
        let allowed = || {
            host.authorized(&intent)
                && host.confirmation(&intent).is_some_and(|approval| {
                    approval.digest == intent.digest
                        && SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .is_ok_and(|now| now.as_millis() < u128::from(approval.expires_at_ms))
                })
        };
        if !allowed() {
            return Outcome::Denied;
        }
        let result = ledger.run(
            &intent.key,
            || {
                if !allowed() {
                    return None;
                }
                let credential = host.resolve(&intent)?;
                if credential.account != self.account
                    || credential.generation != self.generation
                    || !allowed()
                {
                    return None;
                }
                let status = host.post(&intent, credential.value)?;
                (200..300).contains(&status).then(|| Mutation {
                    response: ActionResponse {
                        status: 200,
                        body: "accepted".into(),
                    },
                    invalidate: false,
                })
            },
            || true,
        );
        if !allowed() {
            return Outcome::Denied;
        }
        match result {
            Ok(reply) if reply.status == 200 && reply.body == "accepted" => Outcome::Accepted,
            Ok(reply) if reply.status == 409 => Outcome::Conflict,
            _ => Outcome::Indeterminate,
        }
    }
}
