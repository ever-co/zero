//! 074. A correction belongs to an exact private turn. Only its original worker generates.
use super::{
    Error, GenerationFailed, MESSAGE_BYTES, REPLY_BYTES, Reply, Runtime, Scope, State, StoredTurn,
    checked,
};
use crate::{
    AgentProvider, SessionStore, Turn,
    store::{Draft, Edit},
};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub struct SteeringContext<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub turn_id: &'a str,
    /// The entire proposed user message including earlier corrections.
    pub message: &'a str,
}

pub(super) struct Policy {
    pub id: String,
    allow: Box<dyn Fn(&SteeringContext<'_>) -> bool + Send + Sync>,
}

impl Policy {
    pub(super) fn available(&self, turn: &StoredTurn) -> bool {
        matches!(turn.state, State::Running)
            && turn.message.len() + 2 <= MESSAGE_BYTES
            && turn
                .steering
                .as_ref()
                .is_some_and(|draft| draft.policy == self.id && draft.edits.len() < 4)
    }

    pub(super) fn draft(&self, message: &str) -> Draft {
        Draft {
            policy: self.id.clone(),
            opening_hash: Sha256::digest(message).into(),
            edits: vec![],
        }
    }
}

impl StoredTurn {
    pub(super) fn receipts(&self) -> Vec<String> {
        let mut receipts = vec![self.receipt.clone()];
        if let Some(draft) = &self.steering {
            receipts.extend(draft.edits.iter().map(|edit| edit.receipt.clone()));
        }
        receipts
    }

    pub(super) fn edit(&self, key: &[u8; 32]) -> Option<&Edit> {
        self.steering.as_ref()?.edits.iter().find(|e| &e.key == key)
    }
    pub(super) fn matches_receipt(&self, receipt: &str) -> bool {
        self.receipt == receipt
            || self
                .steering
                .as_ref()
                .is_some_and(|s| s.edits.iter().any(|e| e.receipt == receipt))
    }
    pub(super) fn matches_opening(&self, message: &str) -> bool {
        match &self.steering {
            None => self.message == message,
            Some(draft) => draft.opening_hash == <[u8; 32]>::from(Sha256::digest(message)),
        }
    }
}

impl<P: AgentProvider, S: SessionStore> Runtime<P, S> {
    /// Enable only on a repeatable, side-effect-free text generator. Each accepted
    /// correction can cause another billed inference. No preview is published.
    pub fn with_steering(
        mut self,
        version: &str,
        allow: impl Fn(&SteeringContext<'_>) -> bool + Send + Sync + 'static,
    ) -> Result<Self, Error> {
        checked(version, 256)?;
        #[cfg(feature = "catalog")]
        if self.catalog.is_some() {
            return Err(Error::Rejected);
        }
        if self.policy.is_some() {
            return Err(Error::Rejected);
        }
        self.steering = Some(Policy {
            id: version.to_owned(),
            allow: Box::new(allow),
        });
        Ok(self)
    }

    /// Return the admitted receipt. Read progress or recover later without sending again.
    pub fn steer(
        &self,
        scope: &Scope,
        session: &str,
        turn_id: &str,
        message: &str,
        key: &str,
    ) -> Result<String, Error> {
        checked(turn_id, 512)?;
        checked(message, MESSAGE_BYTES)?;
        if message
            .chars()
            .all(|c| c.is_whitespace() || c == '\u{feff}')
        {
            return Err(Error::Invalid);
        }
        checked(key, 256)?;
        let policy = self.steering.as_ref().ok_or(Error::Rejected)?;
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        let key: [u8; 32] = Sha256::digest(key).into();
        let message_hash: [u8; 32] = Sha256::digest(message).into();
        let allowed = |text: &str| {
            (policy.allow)(&SteeringContext {
                scope,
                session,
                turn_id,
                message: text,
            })
        };
        for turn in &row.turns {
            if turn.key == key {
                return Err(Error::Conflict);
            }
            if let Some(edit) = turn.edit(&key) {
                if turn.receipt != turn_id
                    || edit.message_hash != message_hash
                    || matches!(turn.state, State::Forgotten)
                {
                    return Err(Error::Conflict);
                }
                if turn.steering.as_ref().is_none_or(|s| s.policy != policy.id)
                    || !allowed(&turn.message)
                {
                    return Err(Error::Rejected);
                }
                return Ok(edit.receipt.clone());
            }
        }
        let turn = row
            .turns
            .last_mut()
            .filter(|t| t.receipt == turn_id && matches!(t.state, State::Running))
            .ok_or(Error::Stale)?;
        let draft = turn
            .steering
            .as_mut()
            .filter(|s| s.policy == policy.id)
            .ok_or(Error::Rejected)?;
        if draft.edits.len() >= 4 || turn.message.len() + 1 + message.len() > MESSAGE_BYTES {
            return Err(Error::Limit);
        }
        turn.message.push('\n');
        turn.message.push_str(message);
        if !allowed(&turn.message) {
            return Err(Error::Rejected);
        }
        let receipt = Uuid::new_v4().to_string();
        draft.edits.push(Edit {
            receipt: receipt.clone(),
            key,
            message_hash,
        });
        self.save(&address, &mut row)?;
        Ok(receipt)
    }

    /// A readiness hint. The grant for the proposed combined text is checked by steer.
    pub fn can_steer(&self, scope: &Scope, session: &str, turn_id: &str) -> Result<bool, Error> {
        let Some(policy) = &self.steering else {
            return Ok(false);
        };
        let row = self.current(&scope.key(session)?)?;
        Ok(row
            .active()
            .is_some_and(|turn| turn.receipt == turn_id && policy.available(turn)))
    }

    pub fn delivery_receipts(
        &self,
        scope: &Scope,
        session: &str,
        turn_id: &str,
    ) -> Result<Vec<String>, Error> {
        let row = self.current(&scope.key(session)?)?;
        let turn = row
            .turns
            .iter()
            .find(|t| t.receipt == turn_id && !matches!(t.state, State::Forgotten))
            .ok_or(Error::Unavailable)?;
        Ok(turn.receipts())
    }

    pub(super) fn generate_draft(
        &self,
        scope: &Scope,
        session: &str,
        address: [u8; 32],
        receipt: &str,
        recorded: bool,
    ) -> Result<Reply, Error> {
        let policy = self.steering.as_ref().ok_or(Error::Rejected)?;
        let mut previous_edits = None;
        loop {
            let mut row = self.current(&address)?;
            let turn = row
                .active()
                .filter(|t| {
                    t.receipt == receipt
                        && matches!(t.state, State::Running)
                        && t.steering.as_ref().is_some_and(|s| s.policy == policy.id)
                })
                .ok_or(Error::Stale)?;
            let count = turn.steering.as_ref().ok_or(Error::Storage)?.edits.len();
            if previous_edits.is_some_and(|n| n >= count) || count > 4 {
                return Err(Error::Concurrent);
            }
            previous_edits = Some(count);
            let allowed = || {
                (policy.allow)(&SteeringContext {
                    scope,
                    session,
                    turn_id: receipt,
                    message: &turn.message,
                })
            };
            let revision = row.revision;
            let changed = || {
                !self
                    .current(&address)
                    .is_ok_and(|now| now.revision == revision)
            };
            let result = if allowed() {
                let (history, recap) = self.history(&row);
                if self.current(&address)?.revision != revision {
                    continue;
                }
                self.provider.generate_revisable(
                    Turn {
                        message: &turn.message,
                        continuation: None,
                        receipt,
                        files: &[],
                        history: &history,
                    },
                    recap.as_deref(),
                    &changed,
                )
            } else {
                Err(GenerationFailed)
            };
            let state = match result {
                Ok(text) if checked(&text, REPLY_BYTES).is_ok() && allowed() => {
                    State::Completed(text)
                }
                _ => State::Failed,
            };
            let turn = row.turns.last_mut().ok_or(Error::Storage)?;
            turn.state = state;
            let reply = turn.reply().ok_or(Error::Storage)?;
            match self.save(&address, &mut row) {
                Err(Error::Concurrent) if self.current(&address)?.revision != revision => continue,
                Err(error) => return Err(error),
                Ok(()) if !recorded => return Err(Error::Journal),
                Ok(()) => return Ok(reply),
            }
        }
    }
}
