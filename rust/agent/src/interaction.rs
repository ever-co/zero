//! 062 FR-009. Issuance and validation belong to the authenticated host.
use crate::runtime::checked;
use crate::{Error, Scope};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub struct InteractionContext<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub receipt: &'a str,
    pub message: &'a str,
    pub files: &'a [crate::FileInfo],
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum InputKind {
    Approval,
    /// An empty list accepts text. Otherwise only a listed ID is valid.
    Question {
        choices: Vec<Choice>,
    },
    SignIn {
        connection: String,
    },
    Budget {
        max_tokens: u32,
    },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct InputRequest {
    pub prompt: String,
    pub kind: InputKind,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Interaction {
    pub id: String,
    pub receipt: String,
    pub request: InputRequest,
    pub expires_at_ms: u64,
}

pub enum Answer<'a> {
    Option(&'a str),
    Text(&'a str),
}

/// No credentials or host approval records travel to the generation provider.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Continuation {
    pub question: Option<String>,
    pub answer: Option<String>,
    pub max_tokens: Option<u32>,
}

/// Checks must be read-only. Multiple workers can verify the same input.
pub trait InteractionPolicy: Send + Sync {
    fn request(&self, context: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error>;
    fn validate(
        &self,
        context: &InteractionContext<'_>,
        prompt: &Interaction,
        answer: &Answer<'_>,
    ) -> bool;
    /// Verify the actual account grant or allowance independently of the button.
    fn verify_prerequisite(
        &self,
        _context: &InteractionContext<'_>,
        _prompt: &Interaction,
    ) -> bool {
        false
    }
}

pub(crate) struct Policy {
    pub version: String,
    pub ttl_ms: u64,
    pub checks: Box<dyn InteractionPolicy>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Pending {
    pub version: String,
    pub interaction: Interaction,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<crate::Attachment>,
}

pub(crate) fn now_ms() -> Result<u64, Error> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Unavailable)?
        .as_millis()
        .try_into()
        .map_err(|_| Error::Unavailable)
}

impl InputRequest {
    pub(crate) fn validate(&self) -> Result<(), Error> {
        checked(&self.prompt, 8192)?;
        match &self.kind {
            InputKind::SignIn { connection } => {
                checked(connection, 128)?;
                if !connection.as_bytes()[0].is_ascii_alphabetic()
                    || !connection
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
                {
                    return Err(Error::Invalid);
                }
            }
            InputKind::Budget { max_tokens }
                if *max_tokens == 0 || *max_tokens > i32::MAX as u32 =>
            {
                return Err(Error::Invalid);
            }
            InputKind::Question { choices } => {
                if choices.len() > 16 {
                    return Err(Error::Invalid);
                }
                let mut seen = std::collections::BTreeSet::new();
                for item in choices {
                    checked(&item.id, 128)?;
                    checked(&item.label, 512)?;
                    if !seen.insert(&item.id) {
                        return Err(Error::Invalid);
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }
}

impl Policy {
    pub fn issue(&self, ctx: &InteractionContext<'_>) -> Result<Option<Box<Pending>>, Error> {
        let Some(request) = self.checks.request(ctx)? else {
            return Ok(None);
        };
        request.validate()?;
        let expires_at_ms = now_ms()?.checked_add(self.ttl_ms).ok_or(Error::Invalid)?;
        Ok(Some(Box::new(Pending {
            version: self.version.clone(),
            files: Vec::new(),
            interaction: Interaction {
                id: Uuid::new_v4().to_string(),
                receipt: ctx.receipt.to_owned(),
                request,
                expires_at_ms,
            },
        })))
    }
}

impl Answer<'_> {
    pub(crate) fn fingerprint(&self, id: &str) -> Result<[u8; 32], Error> {
        checked(id, 256)?;
        let (tag, value) = match self {
            Self::Text(text) => {
                checked(text, 8192)?;
                (0u8, *text)
            }
            Self::Option(option) => {
                checked(option, 128)?;
                (1, *option)
            }
        };
        Ok(Sha256::new()
            .chain_update((id.len() as u64).to_be_bytes())
            .chain_update(id)
            .chain_update([tag])
            .chain_update(value)
            .finalize()
            .into())
    }

    /// None declines this exact turn. No arbitrary option can grant consent.
    pub(crate) fn resolve(&self, input: &InputRequest) -> Result<Option<Continuation>, Error> {
        let mut next = Continuation::default();
        match (&input.kind, self) {
            (InputKind::Question { choices }, Self::Text(text)) if choices.is_empty() => {
                next.question = Some(input.prompt.clone());
                next.answer = Some((*text).to_owned());
            }
            (InputKind::Question { choices }, Self::Option(id)) => {
                let choice = choices.iter().find(|c| c.id == *id).ok_or(Error::Invalid)?;
                next.question = Some(input.prompt.clone());
                next.answer = Some(choice.label.clone());
            }
            (InputKind::Approval, Self::Option("approve"))
            | (InputKind::SignIn { .. }, Self::Option("continue")) => {}
            (InputKind::Budget { max_tokens }, Self::Option("continue")) => {
                next.max_tokens = Some(*max_tokens)
            }
            (_, Self::Option("deny")) => return Ok(None),
            _ => return Err(Error::Invalid),
        }
        Ok(Some(next))
    }
}
