//! 059 FR-008. Handoff between two host-selected native runtimes.
//! Credentials, tool grants and interaction state stay in their original session.
use crate::ledger::{ActionKey, ActionResponse, Mutation, SqliteActionLedger, digest};
use ever_zero_agent::{AgentProvider, Error, FileInput, Runtime, Scope, SessionStore, Status};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    New,
    Existing,
}

/// The bindings name sessions in the selected runtimes. Reserve a fresh ID for a new thread.
#[derive(Clone, Copy)]
pub struct Transfer<'a> {
    pub actor: &'a Scope,
    pub idempotency_key: &'a str,
    pub source: &'a str,
    pub destination: &'a str,
    pub mode: Mode,
    pub receipt: &'a str,
    pub question: &'a str,
    pub excerpt: &'a str,
}

pub trait TransferPolicy {
    fn authorize_source(&self, request: &Transfer<'_>) -> bool;
    fn authorize_destination(&self, request: &Transfer<'_>) -> bool;
    /// Check consent for the exact text, purpose and receiving audience.
    fn review(&self, request: &Transfer<'_>) -> bool;
    /// Journal privately before generation starts.
    fn accepted(&self, request: &Transfer<'_>, receipt: &str) -> bool;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Completed,
    Pending,
    Denied,
    Invalid,
    Unsupported,
    Conflict,
    Indeterminate,
}

fn valid(value: &str, max: usize, identifier: bool) -> bool {
    let whitespace = |c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    value.len() <= max
        && !value.trim_matches(whitespace).is_empty()
        && !value.contains('\0')
        && (!identifier || !value.bytes().any(|b| b.is_ascii_control()))
}

impl Transfer<'_> {
    fn valid(&self) -> bool {
        [
            self.actor.application(),
            self.actor.tenant(),
            self.actor.principal(),
            self.receipt,
        ]
        .iter()
        .all(|s| valid(s, 512, true))
            && [self.idempotency_key, self.source, self.destination]
                .iter()
                .all(|s| valid(s, 256, true))
            && self.source != self.destination
            && valid(self.question, 8192, false)
            && valid(self.excerpt, 8192, false)
    }

    /// Keep a private copy for explicit reconciliation after an interrupted reservation.
    pub fn keys(&self) -> Option<(ActionKey, String)> {
        if !self.valid() {
            return None;
        }
        let scope = [
            "transfer:v1",
            self.actor.application(),
            self.actor.tenant(),
            self.actor.principal(),
            self.idempotency_key,
        ];
        let mode = if self.mode == Mode::New {
            "new"
        } else {
            "existing"
        };
        let body = serde_json::to_vec(&[
            self.source,
            self.destination,
            mode,
            self.receipt,
            self.question,
            self.excerpt,
        ])
        .ok()?;
        let key = ActionKey::new(scope[0], scope[1], scope[2], scope[3], scope[4], &body).ok()?;
        let encoded =
            serde_json::to_vec(&[serde_json::to_string(&scope).ok()?, digest(&body)]).ok()?;
        Some((key, digest(&encoded)))
    }

    /// The caller authenticates the principal first. A failed or interrupted delivery
    /// stays in the ledger for inspection instead of allocating a replacement session.
    pub fn run<P: AgentProvider, S: SessionStore, Q: AgentProvider, T: SessionStore>(
        &self,
        source: &Runtime<P, S>,
        destination: &Runtime<Q, T>,
        policy: &impl TransferPolicy,
        ledger: &mut SqliteActionLedger,
    ) -> Outcome {
        let Some((key, delivery)) = self.keys() else {
            return Outcome::Invalid;
        };
        let granted = || policy.authorize_source(self) && policy.authorize_destination(self);
        if !granted() {
            return Outcome::Denied;
        }
        let reply = match source.recover(self.actor, self.source, self.receipt) {
            Ok(Some(reply)) => reply,
            Ok(None) | Err(Error::Unavailable) => return Outcome::Denied,
            Err(_) => return Outcome::Indeterminate,
        };
        if reply.receipt != self.receipt
            || reply.status != Status::Completed
            || !reply.text.is_some_and(|text| text.contains(self.excerpt))
            || !policy.review(self)
            || !granted()
        {
            return Outcome::Denied;
        }
        let dispatch = || {
            if !granted() {
                return "denied";
            }
            if !destination.accepts_files() {
                return "unsupported";
            }
            if self.mode == Mode::New {
                match destination.open(self.actor, self.destination) {
                    Ok(()) => (),
                    Err(Error::Exists | Error::Concurrent) => return "denied",
                    Err(_) => return "indeterminate",
                }
            }
            let view = match destination.inspect(self.actor, self.destination) {
                Ok(view) => view,
                Err(Error::Unavailable) => return "denied",
                Err(_) => return "indeterminate",
            };
            if (self.mode == Mode::New && (view.cursor != 0 || view.active_receipt.is_some()))
                || !granted()
            {
                return "denied";
            }
            let file = FileInput {
                filename: "evidence.txt",
                media_type: "text/plain",
                data: self.excerpt.as_bytes(),
            };
            match destination.send_files(
                self.actor,
                self.destination,
                self.question,
                &delivery,
                &[file],
                |id| policy.accepted(self, id),
            ) {
                Ok(answer) if answer.status == Status::Completed => "completed",
                Ok(answer) if answer.status == Status::AwaitingInput => "pending",
                _ => "indeterminate",
            }
        };
        let record = ledger.run(
            &key,
            || {
                Some(Mutation {
                    response: ActionResponse {
                        status: 200,
                        body: dispatch().into(),
                    },
                    invalidate: false,
                })
            },
            || true,
        );
        if !granted() {
            return Outcome::Denied;
        }
        let Ok(response) = record else {
            return Outcome::Indeterminate;
        };
        match (response.status, response.body.as_str()) {
            (200, "completed") => Outcome::Completed,
            (200, "denied") => Outcome::Denied,
            (200, "unsupported") => Outcome::Unsupported,
            (409, _) => Outcome::Conflict,
            (200, "pending") | (503, _) => Outcome::Pending,
            _ => Outcome::Indeterminate,
        }
    }
}
