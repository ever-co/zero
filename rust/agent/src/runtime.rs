mod steering;
mod view;
pub use steering::SteeringContext;
pub use view::{ConversationPhase, ConversationView, DisplayPrompt, TurnView};

use crate::files::Prepared;
use crate::interaction::{Policy, now_ms};
use crate::store::{State, StoredTurn};
use crate::{AgentProvider, GenerationFailed, SessionRecord, SessionStore, Turn};
use crate::{Answer, Continuation, InputKind, Interaction, InteractionContext, InteractionPolicy};
use sha2::{Digest, Sha256};
use std::fmt;
use uuid::Uuid;

const MAX_TURNS: usize = 100;
const DEFAULT_CONTEXT_TURNS: usize = 8;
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
    Stale,
    Rejected,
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
            Self::Stale => "stale interaction or turn",
            Self::Rejected => "interaction rejected by host",
            Self::Cursor => "invalid progress cursor",
            Self::Journal => "receipt journal failed after admission",
        })
    }
}
impl std::error::Error for Error {}

pub(crate) fn checked(value: &str, max_bytes: usize) -> Result<(), Error> {
    // The shared profile treats Unicode whitespace and the byte order mark
    // alike. JavaScript trim lacks U+0085, while Rust trim lacks U+FEFF.
    if value.len() > max_bytes || value.chars().all(|c| c.is_whitespace() || c == '\u{feff}') {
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

    pub fn application(&self) -> &str {
        &self.application
    }
    pub fn tenant(&self) -> &str {
        &self.tenant
    }
    pub fn principal(&self) -> &str {
        &self.principal
    }

    pub(crate) fn key(&self, session: &str) -> Result<[u8; 32], Error> {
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
    AwaitingInput,
    Cancelled,
    Completed,
    Failed,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ProgressStatus {
    Running,
    AwaitingInput,
    Cancelled,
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
            State::Waiting(_) => (Status::AwaitingInput, None),
            State::Cancelled => (Status::Cancelled, None),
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
        if matches!(self.state, State::Waiting(_)) {
            return None;
        }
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
            .filter(|turn| matches!(turn.state, State::Running | State::Waiting(_)))
    }
}

// Cost of a UTF-8 string inside the shared JSON data frame, excluding quotes.
// Count ASCII escapes explicitly so the in-memory runtime needs no JSON dependency.
pub(crate) fn escaped_bytes(value: &str) -> usize {
    value
        .bytes()
        .map(|b| match b {
            b'"' | b'\\' | b'\n' | b'\r' | b'\t' | 8 | 12 => 2,
            0..=31 | b'<' | b'>' | b'&' => 6,
            _ => 1,
        })
        .sum()
}

pub(crate) fn exchange_bytes(turn: &TranscriptTurn) -> usize {
    r#"{"user":"","assistant":""}"#.len()
        + escaped_bytes(&turn.message)
        + escaped_bytes(turn.reply.text.as_deref().unwrap_or_default())
}

struct Admission<'a> {
    row: SessionRecord,
    key: [u8; 32],
    prepared: Option<Prepared>,
    authorize: Option<&'a dyn Fn() -> bool>,
}

/// A synchronous session host. The caller owns authorization, deadlines and admission quotas.
pub struct Runtime<P, S> {
    provider: P,
    store: S,
    policy: Option<Policy>,
    steering: Option<steering::Policy>,
    lifetime_ms: Option<u64>,
    #[cfg(feature = "catalog")]
    catalog: Option<crate::catalog::Binding>,
    max_history_bytes: usize,
    context_turns: usize,
    recap: Option<crate::HistoryRecap>,
}

#[cfg(feature = "session-data")]
impl<P: AgentProvider, S: SessionStore> crate::data::DataSource for Runtime<P, S> {
    fn available(&self, scope: &Scope, session: &str, turn: Option<&str>) -> Result<bool, Error> {
        let Some(row) = self.store.load(&scope.key(session)?)? else {
            return Ok(false);
        };
        if let Some(deadline) = row.expires_at_ms
            && deadline <= now_ms()?
        {
            return Ok(false);
        }
        Ok(!row.ended
            && turn.is_none_or(|id| {
                row.turns
                    .iter()
                    .any(|t| t.receipt == id && !matches!(t.state, State::Forgotten))
            }))
    }
}

impl<P: AgentProvider, S: SessionStore> Runtime<P, S> {
    pub fn new(provider: P, store: S) -> Self {
        Self {
            provider,
            store,
            policy: None,
            steering: None,
            lifetime_ms: None,
            #[cfg(feature = "catalog")]
            catalog: None,
            max_history_bytes: i32::MAX as usize,
            context_turns: DEFAULT_CONTEXT_TURNS,
            recap: None,
        }
    }

    /// Require an explicitly catalog-aware provider and prohibit repeated effects on correction.
    #[cfg(feature = "catalog")]
    pub fn with_catalog(mut self, binding: crate::catalog::Binding) -> Result<Self, Error> {
        if self.steering.is_some() || !self.provider.accepts_catalog() {
            return Err(Error::Rejected);
        }
        self.catalog = Some(binding);
        Ok(self)
    }

    /// Limit exact history and choose how many settled turns manual compaction
    /// keeps. Changing this setting does not itself modify a stored session.
    pub fn with_context_turns(mut self, count: usize) -> Result<Self, Error> {
        if !(1..=64).contains(&count) || self.recap.as_ref().is_some_and(|p| p.recent > count) {
            return Err(Error::Invalid);
        }
        self.context_turns = count;
        Ok(self)
    }

    /// Only trim the model's view. The complete exchanges and receipts stay in storage.
    pub fn with_history_bytes(mut self, bytes: usize) -> Result<Self, Error> {
        if bytes == 0 || bytes > i32::MAX as usize {
            return Err(Error::Invalid);
        }
        self.max_history_bytes = bytes;
        Ok(self)
    }

    /// Summarize older retained exchanges on demand. No change to transcript retention.
    pub fn with_history_recap(mut self, recap: crate::HistoryRecap) -> Result<Self, Error> {
        if recap.recent > self.context_turns {
            return Err(Error::Invalid);
        }
        if !self.provider.accepts_recap() {
            return Err(Error::Rejected);
        }
        self.recap = Some(recap);
        Ok(self)
    }

    /// Set retention for newly opened sessions only. Restore uses the stored deadline.
    pub fn with_lifetime(mut self, lifetime_ms: u64) -> Result<Self, Error> {
        if lifetime_ms == 0 || lifetime_ms > i32::MAX as u64 {
            return Err(Error::Invalid);
        }
        self.lifetime_ms = Some(lifetime_ms);
        Ok(self)
    }

    /// Requires exclusive ownership. Join workers before extracting the store.
    pub fn into_store(self) -> S {
        self.store
    }

    /// Versions are host-owned. A changed policy cannot inherit an open approval.
    pub fn with_interactions(
        mut self,
        version: &str,
        ttl_ms: u64,
        checks: impl InteractionPolicy + 'static,
    ) -> Result<Self, Error> {
        checked(version, 256)?;
        if self.steering.is_some() {
            return Err(Error::Rejected);
        }
        if ttl_ms == 0 || ttl_ms > i32::MAX as u64 {
            return Err(Error::Invalid);
        }
        self.policy = Some(Policy {
            version: version.to_owned(),
            ttl_ms,
            checks: Box::new(checks),
        });
        Ok(self)
    }

    fn current(&self, key: &[u8; 32]) -> Result<SessionRecord, Error> {
        let mut row = self
            .store
            .load(key)?
            .filter(|row| !row.ended)
            .ok_or(Error::Unavailable)?;
        if let Some(deadline) = row.expires_at_ms
            && deadline <= now_ms()?
        {
            return Err(Error::Unavailable);
        }
        if let Some(turn) = row.turns.last_mut()
            && let State::Waiting(pending) = &turn.state
            && pending.interaction.expires_at_ms <= now_ms()?
        {
            turn.state = State::Cancelled;
            self.save(key, &mut row)?;
        }
        Ok(row)
    }

    fn save(&self, key: &[u8; 32], row: &mut SessionRecord) -> Result<(), Error> {
        if let Some(deadline) = row.expires_at_ms
            && deadline <= now_ms()?
        {
            return Err(Error::Unavailable);
        }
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
        let expires_at_ms = match self.lifetime_ms {
            None => None,
            Some(ttl) => Some(now_ms()?.checked_add(ttl).ok_or(Error::Invalid)?),
        };
        self.save(
            &scope.key(session)?,
            &mut SessionRecord {
                expires_at_ms,
                ..SessionRecord::default()
            },
        )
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
        self.submit(scope, session, message, key, None, accepted)
    }

    /// Only call from a trusted completion handler. Ok(None) means another change
    /// already won or the fixed turn budget was exhausted. Never resend unconditionally.
    pub fn continue_after(
        &self,
        hook: &crate::events::SessionHook<'_>,
        follow: crate::events::FollowUp<'_>,
        authorize: impl Fn() -> bool,
    ) -> Result<Option<Reply>, Error> {
        checked(follow.message, MESSAGE_BYTES)?;
        let (turn, message, key) = hook.prepare(follow)?;
        checked(&message, MESSAGE_BYTES)?;
        if !authorize() {
            return Err(Error::Rejected);
        }
        let scope = hook.scope;
        let session = hook.session;
        let row = self
            .store
            .load(&scope.key(session)?)?
            .ok_or(Error::Unavailable)?;
        if let Some(deadline) = row.expires_at_ms
            && deadline <= now_ms()?
        {
            return Err(Error::Unavailable);
        }
        if row.ended
            || row.revision != follow.event.revision
            || row.turns.len() != turn as usize
            || !matches!(
                row.turns.last().map(|t| &t.state),
                Some(State::Completed(_))
            )
            || turn >= follow.through_turn
        {
            return Ok(None);
        }
        self.deliver(
            scope,
            session,
            &message,
            Admission {
                row,
                key,
                prepared: None,
                authorize: Some(&authorize),
            },
            |_| true,
        )
        .map(Some)
    }

    /// Hosts can check support before allocating a session for a handoff.
    pub fn accepts_files(&self) -> bool {
        self.provider.accepts_files()
    }

    /// Validate every file before admission. Replaying a receipt requires the same evidence.
    pub fn send_files(
        &self,
        scope: &Scope,
        session: &str,
        message: &str,
        key: &str,
        files: &[crate::FileInput<'_>],
        accepted: impl FnOnce(&str) -> bool,
    ) -> Result<Reply, Error> {
        self.submit(
            scope,
            session,
            message,
            key,
            Some(Prepared::new(files)?),
            accepted,
        )
    }

    pub fn files(
        &self,
        scope: &Scope,
        session: &str,
        receipt: &str,
    ) -> Result<Vec<crate::FileInfo>, Error> {
        let row = self.current(&scope.key(session)?)?;
        Ok(row
            .turns
            .into_iter()
            .find(|t| t.receipt == receipt && !matches!(t.state, State::Forgotten))
            .map(|t| t.files)
            .unwrap_or_default())
    }

    fn submit(
        &self,
        scope: &Scope,
        session: &str,
        message: &str,
        key: &str,
        prepared: Option<Prepared>,
        accepted: impl FnOnce(&str) -> bool,
    ) -> Result<Reply, Error> {
        checked(message, MESSAGE_BYTES)?;
        checked(key, 256)?;
        let row = self.current(&scope.key(session)?)?;
        let key = Sha256::digest(key.as_bytes()).into();
        self.deliver(
            scope,
            session,
            message,
            Admission {
                row,
                key,
                prepared,
                authorize: None,
            },
            accepted,
        )
    }

    fn deliver(
        &self,
        scope: &Scope,
        session: &str,
        message: &str,
        admission: Admission<'_>,
        accepted: impl FnOnce(&str) -> bool,
    ) -> Result<Reply, Error> {
        let Admission {
            mut row,
            key,
            prepared,
            authorize,
        } = admission;
        let address = scope.key(session)?;
        let file_hash = prepared.as_ref().map(|p| p.digest);
        let mut files = prepared.map(|p| p.files).unwrap_or_default();
        let info: Vec<_> = files.iter().map(|f| f.info.clone()).collect();
        if row.turns.iter().any(|t| t.edit(&key).is_some()) {
            return Err(Error::Conflict);
        }
        if let Some(prior) = row.turns.iter().find(|t| t.key == key) {
            if !prior.matches_opening(message)
                || prior.file_hash != file_hash
                || matches!(prior.state, State::Forgotten)
            {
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

        if !files.is_empty() && !self.provider.accepts_files() {
            return Err(Error::Rejected);
        }
        let receipt = Uuid::new_v4().to_string();
        let mut state = State::Running;
        if let Some(policy) = &self.policy
            && let Some(mut pending) = policy.issue(&InteractionContext {
                scope,
                session,
                receipt: &receipt,
                files: &info,
                message,
            })?
        {
            if matches!(pending.interaction.request.kind, InputKind::Budget { .. })
                && !self.provider.enforces_token_limit()
            {
                return Err(Error::Rejected);
            }
            if let Some(deadline) = row.expires_at_ms {
                pending.interaction.expires_at_ms = pending.interaction.expires_at_ms.min(deadline);
            }
            pending.files = std::mem::take(&mut files);
            state = State::Waiting(pending);
        }
        let draft = self
            .steering
            .as_ref()
            .filter(|_| info.is_empty())
            .map(|policy| policy.draft(message));
        let revisable = draft.is_some();
        row.turns.push(StoredTurn {
            steering: draft,
            key,
            receipt: receipt.clone(),
            message: message.to_owned(),
            state,
            answer: None,
            files: info,
            file_hash,
            preview: None,
            tool_calls: None,
        });
        if authorize.is_some_and(|check| !check()) {
            return Err(Error::Rejected);
        }
        self.save(&address, &mut row)?;
        let recorded = accepted(&receipt);
        if let Some(reply) = row.turns.last().and_then(StoredTurn::reply) {
            return if recorded {
                Ok(reply)
            } else {
                Err(Error::Journal)
            };
        }
        if revisable {
            return self.generate_draft(scope, session, address, &receipt, recorded);
        }
        self.generate(scope, session, row, None, recorded, &files)
    }

    /// 067 FR-006. Resolve a host operation only inside the current private binding.
    /// No message, model call or new admission is needed for recovery.
    pub fn receipt_for(
        &self,
        scope: &Scope,
        session: &str,
        key: &str,
    ) -> Result<Option<String>, Error> {
        self.lookup_receipt(scope, session, key, true)
    }

    /// Browser actions belong to the initial delivery. An edit key cannot take control.
    pub fn opening_receipt_for(
        &self,
        scope: &Scope,
        session: &str,
        key: &str,
    ) -> Result<Option<String>, Error> {
        self.lookup_receipt(scope, session, key, false)
    }

    fn lookup_receipt(
        &self,
        scope: &Scope,
        session: &str,
        key: &str,
        include_edits: bool,
    ) -> Result<Option<String>, Error> {
        checked(key, 256)?;
        let key: [u8; 32] = Sha256::digest(key.as_bytes()).into();
        let row = self.current(&scope.key(session)?)?;
        Ok(row
            .turns
            .iter()
            .filter(|t| !matches!(t.state, State::Forgotten))
            .find_map(|t| {
                if t.key == key {
                    Some(t.receipt.clone())
                } else if include_edits {
                    t.edit(&key).map(|e| e.receipt.clone())
                } else {
                    None
                }
            }))
    }

    /// The caller can inspect a prompt only under the policy that issued it.
    pub fn pending(&self, scope: &Scope, session: &str) -> Result<Option<Interaction>, Error> {
        let row = self.current(&scope.key(session)?)?;
        Ok(match row.active().map(|t| &t.state) {
            Some(State::Waiting(p))
                if self
                    .policy
                    .as_ref()
                    .is_some_and(|p2| p2.version == p.version) =>
            {
                Some(p.interaction.clone())
            }
            _ => None,
        })
    }

    pub fn withdraw(&self, scope: &Scope, session: &str, id: &str) -> Result<(), Error> {
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        let active = row.turns.last_mut().ok_or(Error::Stale)?;
        let State::Waiting(p) = &active.state else {
            return Err(Error::Stale);
        };
        if p.interaction.id != id
            || !self
                .policy
                .as_ref()
                .is_some_and(|p2| p2.version == p.version)
        {
            return Err(Error::Stale);
        }
        active.state = State::Cancelled;
        self.save(&address, &mut row)
    }

    /// Interrupt only this receipt. Reconcile any already dispatched external effects separately.
    pub fn cancel(&self, scope: &Scope, session: &str, receipt: &str) -> Result<(), Error> {
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        if row.active().is_none_or(|t| t.receipt != receipt) {
            return Err(Error::Stale);
        }
        let turn = row.turns.last_mut().ok_or(Error::Stale)?;
        turn.state = State::Cancelled;
        turn.preview = None;
        turn.tool_calls = None;
        self.save(&address, &mut row)
    }

    pub fn respond(
        &self,
        scope: &Scope,
        session: &str,
        id: &str,
        answer: Answer<'_>,
    ) -> Result<Reply, Error> {
        let fingerprint = answer.fingerprint(id)?;
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        let last = row.turns.last_mut().ok_or(Error::Stale)?;
        if last.answer == Some(fingerprint) {
            return last.reply().ok_or(Error::Busy);
        }
        let policy = self.policy.as_ref().ok_or(Error::Stale)?;
        let State::Waiting(p) = &last.state else {
            return Err(Error::Stale);
        };
        let prompt = &p.interaction;
        if prompt.id != id || p.version != policy.version || prompt.receipt != last.receipt {
            return Err(Error::Stale);
        }
        let ctx = InteractionContext {
            scope,
            session,
            receipt: &last.receipt,
            message: &last.message,
            files: &last.files,
        };
        let next = answer.resolve(&prompt.request)?;
        if next.is_some() {
            if !last.files.is_empty() && !self.provider.accepts_files() {
                return Err(Error::Rejected);
            }
            if !policy.checks.validate(&ctx, prompt, &answer) {
                return Err(Error::Rejected);
            }
            if matches!(
                prompt.request.kind,
                InputKind::SignIn { .. } | InputKind::Budget { .. }
            ) {
                if self.current(&address)?.revision != row.revision {
                    return Err(Error::Stale);
                }
                if (matches!(prompt.request.kind, InputKind::Budget { .. })
                    && !self.provider.enforces_token_limit())
                    || !policy.checks.verify_prerequisite(&ctx, prompt)
                {
                    return Err(Error::Rejected);
                }
            }
        }
        if self.current(&address)?.revision != row.revision {
            return Err(Error::Stale);
        }
        last.answer = Some(fingerprint);
        if next.is_none() {
            last.state = State::Cancelled;
            let reply = last.reply().ok_or(Error::Storage)?;
            self.save(&address, &mut row)?;
            return Ok(reply);
        }
        let files = p.files.clone();
        if files.len() != last.files.len()
            || files
                .iter()
                .zip(&last.files)
                .any(|(f, info)| &f.info != info)
        {
            return Err(Error::Storage);
        }
        last.state = State::Running;
        self.save(&address, &mut row)?;
        self.generate(scope, session, row, next, true, &files)
    }

    fn history(&self, row: &SessionRecord) -> (Vec<TranscriptTurn>, Option<String>) {
        let window = if self.recap.is_some() {
            self.context_turns + 32
        } else {
            self.context_turns
        };
        let mut history: Vec<_> = row
            .turns
            .iter()
            .rev()
            .filter(|t| matches!(t.state, State::Completed(_)))
            .filter_map(StoredTurn::visible)
            .take(window)
            .collect();
        let recap = self
            .recap
            .as_ref()
            .and_then(|policy| policy.apply(&history, self.max_history_bytes));
        let count = recap
            .as_ref()
            .map_or(self.context_turns, |(count, _)| *count);
        let mut bytes = 2;
        let keep = history
            .iter()
            .take(count)
            .take_while(|item| {
                bytes += usize::from(bytes > 2) + exchange_bytes(item);
                bytes <= self.max_history_bytes
            })
            .count();
        history.truncate(keep);
        history.reverse();
        (history, recap.map(|(_, text)| text))
    }

    fn generate(
        &self,
        scope: &Scope,
        session: &str,
        mut row: SessionRecord,
        continuation: Option<Continuation>,
        recorded: bool,
        files: &[crate::Attachment],
    ) -> Result<Reply, Error> {
        let address = scope.key(session)?;
        let turn = row.active().ok_or(Error::Stale)?;
        let receipt = turn.receipt.clone();
        let message = turn.message.clone();
        if self.current(&address)?.revision != row.revision {
            return Err(Error::Concurrent);
        }
        let (history, recap) = self.history(&row);
        if self.recap.is_some() && self.current(&address)?.revision != row.revision {
            return Err(Error::Concurrent);
        }

        // No database lock spans the call. A second worker sees the reservation.
        let mut writes = 0;
        let mut lost = None;
        let input = Turn {
            message: &message,
            continuation: continuation.as_ref(),
            files,
            receipt: &receipt,
            history: &history,
        };
        let mut preview = |text: &str| {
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
        };
        #[cfg(feature = "catalog")]
        let result = if let Some(binding) = &self.catalog {
            let active = || {
                self.current(&address).is_ok_and(|stored| {
                    stored
                        .active()
                        .is_some_and(|t| t.receipt == receipt && matches!(t.state, State::Running))
                })
            };
            let driver = crate::catalog::Driver {
                binding,
                caller: crate::catalog::Caller {
                    scope,
                    session,
                    receipt: &receipt,
                },
                active: &active,
            };
            self.provider
                .generate_with_catalog(input, recap.as_deref(), driver, &mut preview)
        } else {
            self.provider
                .generate_with_recap(input, recap.as_deref(), &mut preview)
        };
        #[cfg(not(feature = "catalog"))]
        let result = self
            .provider
            .generate_with_recap(input, recap.as_deref(), &mut preview);
        // A failed CAS must fence all later writes, even if the provider ignored it.
        if let Some(error) = lost {
            return Err(error);
        }
        let turn = row.turns.last_mut().ok_or(Error::Storage)?;
        turn.preview = None;
        turn.tool_calls = None;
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
        let turn = row.turns.iter().find(|t| t.matches_receipt(receipt));
        let (status, preview) = match turn.map(|t| &t.state) {
            Some(State::Waiting(_)) => (ProgressStatus::AwaitingInput, None),
            Some(State::Cancelled) => (ProgressStatus::Cancelled, None),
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
            .find(|turn| turn.matches_receipt(receipt) && matches!(turn.state, State::Completed(_)))
            .and_then(StoredTurn::reply)
            .map(|mut reply| {
                reply.receipt = receipt.to_owned();
                reply
            }))
    }

    /// Forget older content, retaining the newest settled turns, operation
    /// reservations and cursor. Call only when authorized to change retention.
    pub fn compact(&self, scope: &Scope, session: &str) -> Result<(), Error> {
        self.forget(scope, session, self.context_turns)
    }

    pub fn clear(&self, scope: &Scope, session: &str) -> Result<(), Error> {
        self.forget(scope, session, 0)
    }

    fn forget(&self, scope: &Scope, session: &str, keep: usize) -> Result<(), Error> {
        let address = scope.key(session)?;
        let mut row = self.current(&address)?;
        if row.active().is_some() {
            return Err(Error::Busy);
        }
        let cutoff = row.turns.len().saturating_sub(keep);
        for turn in &mut row.turns[..cutoff] {
            turn.message = String::new();
            if let Some(draft) = &mut turn.steering {
                draft.opening_hash = [0; 32];
                for edit in &mut draft.edits {
                    edit.message_hash = [0; 32];
                }
            }
            turn.preview = None;
            turn.tool_calls = None;
            turn.answer = None;
            turn.file_hash = None;
            turn.files.clear();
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
