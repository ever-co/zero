//! Private views of a single storage revision. No live credentials, attachment
//! bytes or host challenges are retained by a selector.
use super::{Error, ProgressStatus, Runtime, Scope, State, StoredTurn, checked};
use crate::{AgentProvider, Choice, FileInfo, InputKind, Interaction, SessionStore};
use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayPrompt {
    pub id: String,
    pub kind: &'static str,
    pub prompt: String,
    pub options: Vec<Choice>,
    pub allow_freeform: bool,
}

impl From<&Interaction> for DisplayPrompt {
    fn from(item: &Interaction) -> Self {
        let options = |id: &str, label: &str| {
            vec![
                Choice {
                    id: id.into(),
                    label: label.into(),
                },
                Choice {
                    id: "deny".into(),
                    label: "Deny".into(),
                },
            ]
        };
        let mut prompt = item.request.prompt.clone();
        let (kind, options) = match &item.request.kind {
            InputKind::Approval => ("approval", options("approve", "Approve")),
            InputKind::Question { choices } => ("question", choices.clone()),
            InputKind::SignIn { .. } => {
                prompt = "Sign in through the application to continue.".into();
                ("sign-in", options("continue", "Continue"))
            }
            InputKind::Budget { .. } => ("budget", options("continue", "Continue")),
        };
        Self {
            id: item.id.clone(),
            kind,
            prompt,
            allow_freeform: options.is_empty(),
            options,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ConversationPhase {
    Idle,
    Running,
    AwaitingInput,
}

pub struct TurnView {
    pub turn_id: String,
    pub receipts: Vec<String>,
    pub status: ProgressStatus,
    pub message: String,
    pub files: Vec<FileInfo>,
    pub text: Option<String>,
    pub preview: Option<String>,
    /// Visible calls if the generating worker reports them.
    pub tool_calls: Option<u32>,
    pub prompt: Option<DisplayPrompt>,
    pub can_steer: bool,
}

pub struct ConversationView {
    turns: Vec<TurnView>,
}

impl ConversationView {
    pub fn turns(&self) -> &[TurnView] {
        &self.turns
    }

    pub fn phase(&self) -> ConversationPhase {
        match self.turns.last().map(|t| &t.status) {
            Some(ProgressStatus::Running) => ConversationPhase::Running,
            Some(ProgressStatus::AwaitingInput) => ConversationPhase::AwaitingInput,
            _ => ConversationPhase::Idle,
        }
    }

    pub fn latest_answer(&self) -> Option<&TurnView> {
        self.turns.iter().rev().find(|t| t.text.is_some())
    }

    pub fn failures(&self) -> impl Iterator<Item = &TurnView> {
        self.turns
            .iter()
            .filter(|t| t.status == ProgressStatus::Failed)
    }

    pub fn next_prompt(&self) -> Option<&DisplayPrompt> {
        self.turns.iter().find_map(|t| t.prompt.as_ref())
    }

    pub fn by_receipt(&self, receipt: &str) -> Option<&TurnView> {
        let mut found = self
            .turns
            .iter()
            .filter(|t| t.receipts.iter().any(|id| id == receipt));
        let turn = found.next()?;
        if found.next().is_some() {
            return None;
        }
        Some(turn)
    }
}

impl<P: AgentProvider, S: SessionStore> Runtime<P, S> {
    fn visible_turn(&self, turn: &StoredTurn) -> Option<TurnView> {
        let mut text = None;
        let mut preview = None;
        let mut prompt = None;
        let status = match &turn.state {
            State::Running => {
                preview = turn.preview.clone();
                ProgressStatus::Running
            }
            State::Waiting(p) => {
                if self
                    .policy
                    .as_ref()
                    .is_some_and(|policy| policy.version == p.version)
                {
                    prompt = Some(DisplayPrompt::from(&p.interaction));
                }
                ProgressStatus::AwaitingInput
            }
            State::Completed(answer) => {
                text = Some(answer.clone());
                ProgressStatus::Completed
            }
            State::Failed => ProgressStatus::Failed,
            State::Cancelled => ProgressStatus::Cancelled,
            State::Forgotten => return None,
        };
        Some(TurnView {
            turn_id: turn.receipt.clone(),
            receipts: turn.receipts(),
            message: turn.message.clone(),
            files: turn.files.clone(),
            tool_calls: turn.tool_calls,
            can_steer: self.steering.as_ref().is_some_and(|p| p.available(turn)),
            status,
            text,
            preview,
            prompt,
        })
    }

    /// Take a private snapshot. All subsequent selectors read only this revision.
    pub fn view(&self, scope: &Scope, session: &str) -> Result<ConversationView, Error> {
        let row = self.current(&scope.key(session)?)?;
        Ok(ConversationView {
            turns: row
                .turns
                .iter()
                .filter_map(|turn| self.visible_turn(turn))
                .collect(),
        })
    }

    /// Resolve only the original admission key, never a later correction.
    pub fn operation_view(
        &self,
        scope: &Scope,
        session: &str,
        key: &str,
    ) -> Result<Option<TurnView>, Error> {
        checked(key, 256)?;
        let key: [u8; 32] = Sha256::digest(key.as_bytes()).into();
        let row = self.current(&scope.key(session)?)?;
        let mut found = row.turns.iter().filter(|t| t.key == key);
        let turn = found.next().and_then(|t| self.visible_turn(t));
        if found.next().is_some() {
            return Err(Error::Conflict);
        }
        Ok(turn)
    }
}
