//! 065 FR-009. Delivery admission for a verified provider subscription.
use crate::records::{Records, Write, Written};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

/// Saved routing data. Never populate this from callback content.
pub struct Registration<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    /// None selects application mode.
    pub principal: Option<&'a str>,
    pub name: &'a str,
    pub account: &'a str,
    pub generation: &'a str,
    pub source: &'a str,
    pub subscription: &'a str,
    pub topic: &'a str,
    pub consumer: &'a str,
    pub binding: &'a str,
    pub expires_at: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action<'a> {
    /// Use only the ID from a verified active provider response.
    Activate(&'a str),
    Inspect,
    Pause,
    /// The version of the reconciled pause.
    Resume(&'a str),
    Stop,
}

#[derive(PartialEq, Eq, Debug)]
pub enum State {
    Active,
    Paused(String),
    Stopped,
    Expired,
    Absent,
    Conflict,
    Denied,
    Unavailable,
}

fn id(value: &str) -> bool {
    value.encode_utf16().count() <= 256
        && !value.bytes().any(|b| b.is_ascii_control())
        && value
            .chars()
            .any(|c| (!c.is_whitespace() || c == '\u{85}') && c != '\u{feff}')
}

fn hash(parts: &[&str]) -> String {
    let bytes = serde_json::to_vec(parts).expect("string array");
    let mut result = String::with_capacity(64);
    for b in Sha256::digest(bytes) {
        write!(result, "{b:02x}").expect("write to string");
    }
    result
}

impl Registration<'_> {
    fn valid(&self) -> bool {
        (1..=9_007_199_254_740_991).contains(&self.expires_at)
            && !self.name.is_empty()
            && self.name.len() <= 128
            && self.name.as_bytes()[0].is_ascii_uppercase()
            && self
                .name
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
            && self.principal.is_none_or(id)
            && [
                self.application,
                self.tenant,
                self.account,
                self.generation,
                self.source,
                self.subscription,
                self.topic,
                self.consumer,
                self.binding,
            ]
            .into_iter()
            .all(id)
    }

    /// Check account authority even when reading an existing decision.
    pub fn apply(
        &self,
        records: &mut impl Records,
        action: Action<'_>,
        authorize: impl FnOnce(&Self, Action<'_>) -> bool,
        now: impl FnOnce() -> u64,
    ) -> State {
        if !self.valid()
            || matches!(action, Action::Activate(id) if id != self.subscription)
            || !authorize(self, action)
        {
            return State::Denied;
        }
        let key = format!(
            "registration/{}",
            hash(&[
                "registration-v1",
                self.application,
                self.source,
                self.subscription
            ])
        );
        let mode = if self.principal.is_some() {
            "caller"
        } else {
            "application"
        };
        let prefix = hash(&[
            &key,
            self.tenant,
            self.principal.unwrap_or(""),
            mode,
            self.name,
            self.account,
            self.generation,
            self.topic,
            self.consumer,
            self.binding,
            &self.expires_at.to_string(),
        ]) + ":";
        let Ok(entry) = records.get(&key) else {
            return State::Unavailable;
        };
        let current = match &entry {
            None => State::Absent,
            Some(row) if row.version.is_empty() => return State::Conflict,
            Some(row) => match row.value.strip_prefix(&prefix) {
                Some("stopped") => return State::Stopped,
                Some("paused") => State::Paused(row.version.clone()),
                Some("active") => State::Active,
                Some(_) => return State::Unavailable,
                None => return State::Conflict,
            },
        };
        let time = now();
        if time > 9_007_199_254_740_991 {
            return State::Unavailable;
        }
        if action != Action::Stop && time >= self.expires_at {
            return State::Expired;
        }
        let next = match action {
            Action::Inspect => return current,
            Action::Activate(_) if entry.is_some() => return current,
            Action::Activate(_) => "active",
            Action::Stop => "stopped",
            Action::Pause if entry.is_none() => return State::Absent,
            Action::Pause => "paused",
            Action::Resume(token) => match current {
                State::Paused(version) if version == token => "active",
                _ => return State::Conflict,
            },
        };
        let write = Write {
            key: &key,
            expected: entry.as_ref().map(|e| e.version.as_str()),
            value: &(prefix + next),
        };
        match records.put(write) {
            Ok(Written::Updated(version)) => match next {
                "stopped" => State::Stopped,
                "paused" => State::Paused(version),
                _ => State::Active,
            },
            Ok(Written::Conflict) => State::Conflict,
            Err(_) => State::Unavailable,
        }
    }
}
