use crate::store::{State, StoredTurn};
use crate::{AgentProvider, GenerationFailed, SessionRecord, SessionStore, Turn};
use sha2::{Digest, Sha256};
use std::fmt;
use uuid::Uuid;

const MAX_TURNS: usize = 100;
const CONTEXT_TURNS: usize = 8;
const MESSAGE_BYTES: usize = 8192;
const REPLY_BYTES: usize = 16384;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    Invalid,
    Exists,
    Unavailable,
    Conflict,
    Busy,
    Limit,
    Concurrent,
    Storage,
    Journal,
    Cursor,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Invalid => "invalid or oversized input",
            Self::Exists => "session already exists",
            Self::Unavailable => "session unavailable",
            Self::Conflict => "idempotency conflict",
            Self::Busy => "session has an unfinished turn",
            Self::Limit => "session turn limit reached",
            Self::Concurrent => "concurrent session update",
            Self::Storage => "session storage unavailable",
            Self::Cursor => "invalid progress cursor",
            Self::Journal => "receipt journal failed after admission",
        })
    }
}
impl std::error::Error for Error {}

fn checked(value: &str, max_bytes: usize) -> Result<(), Error> {
    if value.len() > max_bytes || value.trim().is_empty() {
        return Err(Error::Invalid);
    }
    Ok(())
}

/// Supply authenticated identity on every operation. Never read this from a model.
#[derive(Clone)]
pub struct Scope {
    application: String,
    tenant: String,
    principal: String,
}

impl Scope {
    pub fn new(application: &str, tenant: &str, principal: &str) -> Result<Self, Error> {
        for field in [application, tenant, principal] {
            checked(field, 512)?;
        }
        Ok(Self {
            application: application.to_owned(),
            tenant: tenant.to_owned(),
            principal: principal.to_owned(),
        })
    }

    fn key(&self, session: &str) -> Result<[u8; 32], Error> {
        checked(session, 256)?;
        let mut hash = Sha256::new();
        for field in [
            self.application.as_str(),
            &self.tenant,
            &self.principal,
            session,
        ] {
            hash.update((field.len() as u64).to_be_bytes());
            hash.update(field.as_bytes());
        }
        Ok(hash.finalize().into())
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Completed,
    Failed,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ProgressStatus {
    Running,
    Completed,
    Failed,
    Missing,
}

/// A replacement view, never a committed reply. Keep the cursor private.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Progress {
    pub cursor: String,
    pub status: ProgressStatus,
    pub preview: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reply {
    pub receipt: String,
    pub status: Status,
    pub text: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TranscriptTurn {
    pub message: String,
    pub reply: Reply,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Inspection {
    /// Counts settled deliveries, including turns whose content was cleared.
    pub cursor: usize,
    pub turns: Vec<TranscriptTurn>,
    pub active_receipt: Option<String>,
}

impl StoredTurn {
    fn reply(&self) -> Option<Reply> {
        let (status, text) = match &self.state {
            State::Running | State::Forgotten => return None,
            State::Completed(text) => (Status::Completed, Some(text.clone())),
            State::Failed => (Status::Failed, None),
        };
        Some(Reply {
            receipt: self.receipt.clone(),
            status,
            text,
        })
    }

    fn visible(&self) -> Option<TranscriptTurn> {
        self.reply().map(|reply| TranscriptTurn {
            message: self.message.clone(),
            reply,
        })
    }
}

impl SessionRecord {
    fn active(&self) -> Option<&StoredTurn> {
        self.turns
            .last()
            .filter(|turn| matches!(turn.state, State::Running))
    }
}

/// A synchronous session host. The caller owns authorization, deadlines and admission quotas.
pub struct Runtime<P, S> {
    provider: P,
    store: S,
}

impl<P: AgentProvider, S: SessionStore> Runtime<P, S> {
    pub fn new(provider: P, store: S) -> Self {
        Self { provider, store }
    }

    fn current(&self, key: &[u8; 32]) -> Result<SessionRecord, Error> {
        self.store
            .load(key)?
            .filter(|row| !row.ended)
            .ok_or(Error::Unavailable)
    }

    fn save(&self, key: &[u8; 32], row: &mut SessionRecord) -> Result<(), Error> {
        let expected = row.revision;
        row.revision = expected.checked_add(1).ok_or(Error::Storage)?;
        if self.store.compare_and_set(key, expected, row)? {
            Ok(())
        } else if expected == 0 {
            Err(Error::Exists)
        } else {
            Err(Error::Concurrent)
        }
    }

    pub fn open(&self, scope: &Scope, session: &str) -> Result<(), Error> {
        self.save(&scope.key(session)?, &mut SessionRecord::default())
    }

    pub fn send(
        &self,
        scope: &Scope,
        session: &str,
        message: &str,
        key: &str,
    ) -> Result<Reply, Error> {
        self.send_recorded(scope, session, message, key, |_| true)
    }

    /// The observer receives the reserved receipt on admission and replay. A false
    /// return signals journal failure. Admission still stands and the same key
    /// can recover settlement without a second provider call.
    pub fn send_recorded(
        &self,
        scope: &Scope,
        session: &str,
        message: &str,
        key: &str,
        accepted: impl FnOnce(&str) -> bool,
    ) -> Result<Reply, Error> {
        checked(message, MESSAGE_BYTES)?;
        checked(key, 256)?;
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        let key: [u8; 32] = Sha256::digest(key.as_bytes()).into();
        if let Some(prior) = row.turns.iter().find(|t| t.key == key) {
            if prior.message != message || matches!(prior.state, State::Forgotten) {
                return Err(Error::Conflict);
            }
            if !accepted(&prior.receipt) {
                return Err(Error::Journal);
            }
            return prior.reply().ok_or(Error::Busy);
        }
        if row.active().is_some() {
            return Err(Error::Busy);
        }
        if row.turns.len() >= MAX_TURNS {
            return Err(Error::Limit);
        }

        let mut history: Vec<_> = row
            .turns
            .iter()
            .rev()
            .filter(|t| matches!(t.state, State::Completed(_)))
            .filter_map(StoredTurn::visible)
            .take(CONTEXT_TURNS)
            .collect();
        history.reverse();

        let receipt = Uuid::new_v4().to_string();
        row.turns.push(StoredTurn {
            key,
            receipt: receipt.clone(),
            message: message.to_owned(),
            state: State::Running,
            preview: None,
        });
        self.save(&address, &mut row)?;
        let recorded = accepted(&receipt);
        // No database lock spans the call. A second worker sees the reservation.
        let mut writes = 0;
        let mut lost = None;
        let result = self.provider.generate_with_progress(
            Turn {
                message,
                receipt: &receipt,
                history: &history,
            },
            &mut |text| {
                if lost.is_some() {
                    return Err(GenerationFailed);
                }
                if writes >= 256 || checked(text, REPLY_BYTES).is_err() {
                    return Ok(());
                }
                let active = row.turns.last_mut().ok_or(GenerationFailed)?;
                if active.preview.as_deref() == Some(text) {
                    return Ok(());
                }
                active.preview = Some(text.to_owned());
                self.save(&address, &mut row).map_err(|error| {
                    lost = Some(error);
                    GenerationFailed
                })?;
                writes += 1;
                Ok(())
            },
        );
        // A failed CAS must fence all later writes, even if the provider ignored it.
        if let Some(error) = lost {
            return Err(error);
        }
        let turn = row.turns.last_mut().ok_or(Error::Storage)?;
        turn.preview = None;
        turn.state = match result {
            Ok(text) if checked(&text, REPLY_BYTES).is_ok() => State::Completed(text),
            _ => State::Failed,
        };
        let reply = turn.reply().ok_or(Error::Storage)?;
        self.save(&address, &mut row)?;
        if !recorded {
            return Err(Error::Journal);
        }
        Ok(reply)
    }

    pub fn inspect(&self, scope: &Scope, session: &str) -> Result<Inspection, Error> {
        let row = self.current(&scope.key(session)?)?;
        let active_receipt = row.active().map(|turn| turn.receipt.clone());
        Ok(Inspection {
            cursor: row.turns.len() - usize::from(active_receipt.is_some()),
            turns: row.turns.iter().filter_map(StoredTurn::visible).collect(),
            active_receipt,
        })
    }

    /// Reauthorize before comparing the caller's last view. Never invoke a provider.
    pub fn progress(
        &self,
        scope: &Scope,
        session: &str,
        receipt: &str,
        after: Option<&str>,
    ) -> Result<Option<Progress>, Error> {
        checked(receipt, 512)?;
        let address = scope.key(session)?;
        let row = self.current(&address)?;
        let binding = Sha256::new()
            .chain_update(address)
            .chain_update(receipt)
            .finalize();
        use std::fmt::Write;
        let mut prefix = String::from("p1.");
        for byte in binding {
            write!(prefix, "{byte:02x}").map_err(|_| Error::Storage)?;
        }
        prefix.push('.');
        if let Some(after) = after {
            let previous = after
                .strip_prefix(&prefix)
                .and_then(|n| n.parse::<u64>().ok())
                .ok_or(Error::Cursor)?;
            if previous > row.revision || after != format!("{prefix}{previous}") {
                return Err(Error::Cursor);
            }
            if previous == row.revision {
                return Ok(None);
            }
        }
        let turn = row.turns.iter().find(|t| t.receipt == receipt);
        let (status, preview) = match turn.map(|t| &t.state) {
            Some(State::Running) => (
                ProgressStatus::Running,
                turn.and_then(|t| t.preview.clone()),
            ),
            Some(State::Completed(_)) => (ProgressStatus::Completed, None),
            Some(State::Failed) => (ProgressStatus::Failed, None),
            Some(State::Forgotten) | None => (ProgressStatus::Missing, None),
        };
        Ok(Some(Progress {
            cursor: format!("{prefix}{}", row.revision),
            status,
            preview,
        }))
    }

    /// Read only a retained, completed reply from this exact session.
    pub fn recover(
        &self,
        scope: &Scope,
        session: &str,
        receipt: &str,
    ) -> Result<Option<Reply>, Error> {
        let row = self.current(&scope.key(session)?)?;
        Ok(row
            .turns
            .iter()
            .find(|turn| turn.receipt == receipt && matches!(turn.state, State::Completed(_)))
            .and_then(StoredTurn::reply))
    }

    pub fn clear(&self, scope: &Scope, session: &str) -> Result<(), Error> {
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        if row.active().is_some() {
            return Err(Error::Busy);
        }
        for turn in &mut row.turns {
            turn.message = String::new();
            turn.preview = None;
            turn.state = State::Forgotten;
        }
        self.save(&address, &mut row)
    }

    /// Close invalidates the session even during generation. A late reply cannot
    /// replace its tombstone. Hosts must separately reconcile external effects.
    pub fn close(&self, scope: &Scope, session: &str) -> Result<(), Error> {
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        row.turns.clear();
        row.ended = true;
        self.save(&address, &mut row)
    }
}
