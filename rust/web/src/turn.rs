//! One application-level stream receipt for one authenticated tenant/session/turn/delivery.
//! See spec 059 FR-001 and FR-002. The host still validates the completed output.
use std::fmt;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnReceipt {
    pub version: u8,
    pub tenant_id: String,
    pub session_id: String,
    pub turn_id: String,
    pub delivery_id: String,
}

fn identifier(value: &str) -> bool {
    !value.is_empty() && !value.bytes().any(|b| b <= b' ' || b == 127)
}

impl TurnReceipt {
    fn valid(&self) -> bool {
        self.version == 1
            && identifier(&self.tenant_id)
            && identifier(&self.session_id)
            && identifier(&self.turn_id)
            && identifier(&self.delivery_id)
    }
}

pub enum TurnEvent<T> {
    Text(String),
    Tool(String),
    Result(T),
    Completed,
    Paused(String),
    Failed,
    Cancelled,
}

pub struct TurnFrame<'a, T> {
    pub receipt: &'a TurnReceipt,
    pub sequence: u64,
    pub event: TurnEvent<T>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum TurnProgress {
    Text(String),
    Tool(String),
}

#[derive(Debug, PartialEq, Eq)]
pub enum TurnSettlement<T> {
    Completed(T),
    Paused(String),
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnProtocolError {
    InvalidReceipt,
    WrongScope,
    StaleFrame,
    InvalidFrame,
    DuplicateResult,
    MissingResult,
    AfterSettlement,
    Incomplete,
    Closed,
}

impl fmt::Display for TurnProtocolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidReceipt => "invalid-receipt",
            Self::WrongScope => "wrong-scope",
            Self::StaleFrame => "stale-frame",
            Self::InvalidFrame => "invalid-frame",
            Self::DuplicateResult => "duplicate-result",
            Self::MissingResult => "missing-result",
            Self::AfterSettlement => "after-settlement",
            Self::Incomplete => "incomplete",
            Self::Closed => "closed",
        })
    }
}

impl std::error::Error for TurnProtocolError {}

enum State<T> {
    Open,
    Candidate(T),
    Settled(TurnSettlement<T>),
    Closed,
}

const MAX_SEQUENCE: u64 = (1 << 53) - 1;

/// Keep one candidate until an explicit completion and a clean transport end.
pub struct TurnConsumer<T> {
    receipt: TurnReceipt,
    previous: Option<u64>,
    state: State<T>,
}

impl<T> TurnConsumer<T> {
    /// Resume after committed progress only. A candidate must be replayed with its completion.
    pub fn new(
        receipt: TurnReceipt,
        after_sequence: Option<u64>,
    ) -> Result<Self, TurnProtocolError> {
        if !receipt.valid() {
            return Err(TurnProtocolError::InvalidReceipt);
        }
        if after_sequence.is_some_and(|seq| seq > MAX_SEQUENCE) {
            return Err(TurnProtocolError::StaleFrame);
        }
        Ok(Self {
            receipt,
            previous: after_sequence,
            state: State::Open,
        })
    }

    /// Any protocol error poisons the consumer, so a caller cannot recover a rejected result.
    pub fn push(
        &mut self,
        frame: TurnFrame<'_, T>,
    ) -> Result<Option<TurnProgress>, TurnProtocolError> {
        use TurnProtocolError as Error;
        let old = std::mem::replace(&mut self.state, State::Closed);
        if matches!(old, State::Closed) {
            return Err(Error::Closed);
        }
        if matches!(old, State::Settled(_)) {
            return Err(Error::AfterSettlement);
        }
        if !frame.receipt.valid() {
            return Err(Error::InvalidReceipt);
        }
        if *frame.receipt != self.receipt {
            return Err(Error::WrongScope);
        }
        if frame.sequence > MAX_SEQUENCE || self.previous.is_some_and(|prev| frame.sequence <= prev)
        {
            return Err(Error::StaleFrame);
        }
        self.previous = Some(frame.sequence);
        let mut progress = None;
        self.state = match (old, frame.event) {
            (State::Open, TurnEvent::Text(text)) => {
                progress = Some(TurnProgress::Text(text));
                State::Open
            }
            (State::Open, TurnEvent::Tool(name)) if identifier(&name) => {
                progress = Some(TurnProgress::Tool(name));
                State::Open
            }
            (State::Open, TurnEvent::Result(value)) => State::Candidate(value),
            (State::Candidate(_), TurnEvent::Result(_)) => return Err(Error::DuplicateResult),
            (State::Candidate(value), TurnEvent::Completed) => {
                State::Settled(TurnSettlement::Completed(value))
            }
            (State::Open, TurnEvent::Completed) => return Err(Error::MissingResult),
            (_, TurnEvent::Paused(id)) if identifier(&id) => {
                State::Settled(TurnSettlement::Paused(id))
            }
            (_, TurnEvent::Failed) => State::Settled(TurnSettlement::Failed),
            (_, TurnEvent::Cancelled) => State::Settled(TurnSettlement::Cancelled),
            _ => return Err(Error::InvalidFrame),
        };
        Ok(progress)
    }

    /// Consume the handle exactly once after a successful transport read.
    pub fn finish(self) -> Result<TurnSettlement<T>, TurnProtocolError> {
        match self.state {
            State::Settled(value) => Ok(value),
            State::Closed => Err(TurnProtocolError::Closed),
            _ => Err(TurnProtocolError::Incomplete),
        }
    }
}
