//! 059 FR-014–016. Private committed transitions for authenticated host consumers.
use crate::{Error, Scope};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EventKind {
    SessionOpened,
    TurnAccepted,
    InputRequested,
    InputClosed,
    TurnSteered,
    TurnCompleted,
    TurnCancelled,
    TurnFailed,
    HistoryPruned,
    SessionClosed,
}

impl EventKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SessionOpened => "session.opened",
            Self::TurnAccepted => "turn.accepted",
            Self::InputRequested => "input.requested",
            Self::InputClosed => "input.closed",
            Self::TurnSteered => "turn.steered",
            Self::TurnCompleted => "turn.completed",
            Self::TurnCancelled => "turn.cancelled",
            Self::TurnFailed => "turn.failed",
            Self::HistoryPruned => "history.pruned",
            Self::SessionClosed => "session.closed",
        }
    }

    pub fn parse(name: &str) -> Result<Self, Error> {
        [
            Self::SessionOpened,
            Self::TurnAccepted,
            Self::InputRequested,
            Self::InputClosed,
            Self::TurnSteered,
            Self::TurnCompleted,
            Self::TurnCancelled,
            Self::TurnFailed,
            Self::HistoryPruned,
            Self::SessionClosed,
        ]
        .into_iter()
        .find(|kind| kind.as_str() == name)
        .ok_or(Error::Storage)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SessionEvent {
    pub sequence: u64,
    pub revision: u64,
    pub kind: EventKind,
    /// One-based position in the session, never a delivery credential.
    pub turn: Option<u32>,
}

#[derive(Debug, Eq, PartialEq)]
pub struct EventPage {
    pub events: Vec<SessionEvent>,
    pub cursor: u64,
    pub tail: u64,
}

/// Call only with verified identity and a current grant to inspect private metadata.
pub trait SessionEventSource {
    fn read_events(
        &self,
        scope: &Scope,
        session: &str,
        after: u64,
        limit: u32,
    ) -> Result<EventPage, Error>;
}

use crate::{
    interaction::now_ms,
    records::{Records, Write, Written},
};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use uuid::Uuid;

const MAX_SAFE: u64 = 9_007_199_254_740_991;
const LEASE_MS: u64 = 30_000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HookDecision {
    Ack,
    Retry,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HookResult {
    Idle,
    Busy,
    Ack,
    Retry,
}

/// A subscriber must be granted access independently of the session sender.
pub struct SessionHook<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub name: &'a str,
}

fn checkpoint(value: &str) -> Result<(u64, u64), Error> {
    let parse = |s: &str| {
        let n: u64 = s.parse().map_err(|_| Error::Storage)?;
        if n > MAX_SAFE || n.to_string() != s {
            return Err(Error::Storage);
        }
        Ok(n)
    };
    let (cursor, rest) = value.split_once(':').ok_or(Error::Storage)?;
    let (until, token) = rest.split_once(':').ok_or(Error::Storage)?;
    if token.len() != 32
        || !token
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err(Error::Storage);
    }
    Ok((parse(cursor)?, parse(until)?))
}

fn hex(bytes: &[u8]) -> String {
    let mut result = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        write!(result, "{b:02x}").expect("write to string");
    }
    result
}

/// Host-supplied proposal for a named, authenticated completion handler.
#[derive(Clone, Copy)]
pub struct FollowUp<'a> {
    pub event: SessionEvent,
    pub delivery_key: &'a str,
    pub message: &'a str,
    /// Last permitted turn position, including human turns and compacted history.
    pub through_turn: u32,
}

fn delivery(digest: [u8; 32], sequence: u64) -> String {
    hex(&Sha256::new()
        .chain_update(digest)
        .chain_update(sequence.to_be_bytes())
        .finalize())
}

impl SessionHook<'_> {
    fn digest(&self) -> Result<[u8; 32], Error> {
        if self.name.len() > 64
            || !self
                .name
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_lowercase)
            || !self
                .name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.-".contains(&b))
        {
            return Err(Error::Invalid);
        }
        let digest = Sha256::new()
            .chain_update(b"session-hook-v1\0")
            .chain_update(self.scope.key(self.session)?)
            .chain_update(self.name.as_bytes())
            .finalize();
        Ok(digest.into())
    }

    pub(crate) fn prepare(&self, follow: FollowUp<'_>) -> Result<(u32, String, [u8; 32]), Error> {
        let event = follow.event;
        let turn = event.turn.ok_or(Error::Invalid)?;
        if event.kind != EventKind::TurnCompleted
            || !(1..=MAX_SAFE).contains(&event.sequence)
            || !(1..=MAX_SAFE).contains(&event.revision)
            || !(1..=100).contains(&turn)
            || !(1..=100).contains(&follow.through_turn)
            || delivery(self.digest()?, event.sequence) != follow.delivery_key
        {
            return Err(Error::Invalid);
        }
        let message = format!(
            "[Automated follow-up from {}. No person sent this message.]\n{}",
            self.name, follow.message
        );
        // Keep the reservation outside the space of user-supplied UTF-8 message keys.
        let key = Sha256::new()
            .chain_update(b"\xfffollow-up-v1:")
            .chain_update(follow.delivery_key.as_bytes())
            .finalize();
        Ok((turn, message, key.into()))
    }

    fn next(
        &self,
        source: &dyn SessionEventSource,
        cursor: u64,
    ) -> Result<Option<SessionEvent>, Error> {
        let page = source.read_events(self.scope, self.session, cursor, 1)?;
        if !(cursor..=MAX_SAFE).contains(&page.tail)
            || page.events.len() != usize::from(page.tail > cursor)
            || page.cursor != cursor + page.events.len() as u64
        {
            return Err(Error::Storage);
        }
        let Some(event) = page.events.first() else {
            return Ok(None);
        };
        let scoped = !matches!(
            event.kind,
            EventKind::SessionOpened | EventKind::SessionClosed | EventKind::HistoryPruned
        );
        if event.sequence != cursor + 1
            || !(1..=MAX_SAFE).contains(&event.revision)
            || event.turn.is_some() != scoped
            || event.turn.is_some_and(|n| !(1..=100).contains(&n))
        {
            return Err(Error::Storage);
        }
        Ok(Some(*event))
    }

    /// The handler should deduplicate effects using its second argument and return Retry on failure.
    pub fn poll(
        &self,
        source: &dyn SessionEventSource,
        records: &mut dyn Records,
        authorize: impl Fn(&Self) -> bool,
        handle: impl FnOnce(SessionEvent, &str) -> HookDecision,
    ) -> Result<HookResult, Error> {
        let check = || {
            if authorize(self) {
                Ok(())
            } else {
                Err(Error::Rejected)
            }
        };
        let digest = self.digest()?;
        let key = format!("session-hook:v1:{}", hex(&digest));
        check()?;
        let prior = records.get(&key).map_err(|_| Error::Storage)?;
        check()?;
        let (cursor, until) = match &prior {
            Some(entry) => checkpoint(&entry.value)?,
            None => (0, 0),
        };
        if until > now_ms()? {
            return Ok(HookResult::Busy);
        }
        let next = self.next(source, cursor)?;
        check()?;
        let Some(event) = next else {
            return Ok(HookResult::Idle);
        };
        let deadline = now_ms()? + LEASE_MS;
        let token = Uuid::new_v4().simple();
        let claim = records
            .put(Write {
                key: &key,
                expected: prior.as_ref().map(|r| r.version.as_str()),
                value: &format!("{cursor}:{deadline}:{token}"),
            })
            .map_err(|_| Error::Storage)?;
        let Written::Updated(version) = claim else {
            check()?;
            return Ok(HookResult::Busy);
        };
        let current = || {
            check()?;
            if self.next(source, cursor)? != Some(event) {
                return Err(Error::Storage);
            }
            check()?;
            if now_ms()? >= deadline {
                return Err(Error::Stale);
            }
            Ok(())
        };
        let operation = delivery(digest, event.sequence);
        current()?;
        let (next, outcome) = match handle(event, &operation) {
            HookDecision::Ack => (event.sequence, HookResult::Ack),
            HookDecision::Retry => (cursor, HookResult::Retry),
        };
        current()?;
        match records
            .put(Write {
                key: &key,
                expected: Some(&version),
                value: &format!("{next}:0:{token}"),
            })
            .map_err(|_| Error::Storage)?
        {
            Written::Updated(_) => Ok(outcome),
            Written::Conflict => Err(Error::Stale),
        }
    }
}
