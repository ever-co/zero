//! 067 FR-006. Private JSON controls for a native conversation.
//! The application supplies the authenticated actor, fixed binding and verified CSRF result.
//! Browser controls name an original operation. Only the server can select its turn.
use crate::actions::{ActionAuthorization, authorize_action};
use ever_zero_agent::{
    AgentProvider, Answer, Error, InputKind, Interaction, ProgressStatus, Runtime, Scope,
    SessionStore, Status,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ConversationAction {
    Send,
    View,
    Respond,
    Steer,
    Cancel,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Message {
    message: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lookup {
    operation: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Correction {
    operation: String,
    message: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Decision {
    operation: String,
    interaction_id: String,
    option_id: Option<String>,
    text: Option<String>,
}

fn error(e: Error) -> u16 {
    match e {
        Error::Invalid => 422,
        Error::Conflict | Error::Stale | Error::Concurrent => 409,
        Error::Rejected => 403,
        Error::Limit => 429,
        _ => 503,
    }
}

fn describe(interaction: Interaction) -> Value {
    let request = interaction.request;
    let mut prompt = request.prompt;
    let mut free = false;
    let choices =
        |id: &str, label: &str| json!([{"id":id,"label":label},{"id":"deny","label":"Deny"}]);
    let (kind, options) = match request.kind {
        InputKind::Approval => ("approval", choices("approve", "Approve")),
        InputKind::Question { choices } => {
            free = choices.is_empty();
            ("question", json!(choices))
        }
        InputKind::SignIn { .. } => {
            prompt = "Sign in through the application to continue.".to_owned();
            ("sign-in", choices("continue", "Continue"))
        }
        InputKind::Budget { .. } => ("budget", choices("continue", "Continue")),
    };
    json!({"id":interaction.id,"kind":kind,"prompt":prompt,"allowFreeform":free,"options":options})
}

fn view<P: AgentProvider, S: SessionStore>(
    runtime: &Runtime<P, S>,
    scope: &Scope,
    session: &str,
    id: &str,
) -> Result<Value, Error> {
    let Some(progress) = runtime.progress(scope, session, id, None)? else {
        return Err(Error::Unavailable);
    };
    Ok(match progress.status {
        ProgressStatus::Running => {
            let mut value = json!({"status":"running","canCancel":true});
            if runtime.can_steer(scope, session, id)? {
                value["canSteer"] = Value::Bool(true);
            }
            if let Some(preview) = progress.preview {
                value["preview"] = Value::String(preview);
            }
            value
        }
        ProgressStatus::AwaitingInput => {
            let prompts: Vec<_> = runtime
                .pending(scope, session)?
                .filter(|p| p.receipt == id)
                .map(describe)
                .into_iter()
                .collect();
            json!({"status":"awaiting-input","prompts":prompts})
        }
        ProgressStatus::Missing => json!({"status":"missing"}),
        ProgressStatus::Cancelled => json!({"status":"cancelled"}),
        ProgressStatus::Failed => json!({"status":"failed"}),
        ProgressStatus::Completed => {
            match runtime.recover(scope, session, id)?.and_then(|r| r.text) {
                Some(text) => json!({"status":"completed","text":text}),
                None => json!({"status":"missing"}),
            }
        }
    })
}

impl ConversationAction {
    pub fn grant(self) -> &'static str {
        match self {
            Self::Send => "ask",
            Self::View => "ask.view",
            Self::Respond => "ask.respond",
            Self::Cancel => "ask.cancel",
            Self::Steer => "ask.steer",
        }
    }

    fn authorize(self, auth: &ActionAuthorization<'_>, scope: &Scope) -> Result<(), u16> {
        let status = authorize_action(auth);
        if status != 200 {
            return Err(status);
        }
        if auth.action != self.grant()
            || !auth.identity.as_ref().is_some_and(|actor| {
                actor.principal_id == scope.principal() && actor.tenant_id == scope.tenant()
            })
        {
            return Err(403);
        }
        Ok(())
    }

    /// The host verifies a CSRF and retry key from exactly one source and checks the content
    /// before delivery. The optional file grant never replaces the ordinary send grant.
    pub fn submit_form<P: AgentProvider, S: SessionStore>(
        auth: &ActionAuthorization<'_>,
        runtime: &Runtime<P, S>,
        scope: &Scope,
        session: &str,
        form: &crate::uploads::ConversationForm<'_>,
        verify: impl FnOnce(&[ever_zero_agent::FileInput<'_>]) -> bool,
    ) -> Result<Value, u16> {
        Self::Send.authorize(auth, scope)?;
        let key = auth.idempotency_key.ok_or(400u16)?;
        if form.proof.as_ref().is_some_and(|p| p.key != key) {
            return Err(400);
        }
        let reply = if form.files.is_empty() {
            runtime.send(scope, session, form.message, key)
        } else {
            if !auth
                .identity
                .as_ref()
                .is_some_and(|actor| actor.grants.contains(&"ask.upload"))
                || !verify(&form.files)
            {
                return Err(403);
            }
            runtime.send_files(scope, session, form.message, key, &form.files, |_| true)
        }
        .map_err(error)?;
        match reply.status {
            Status::Failed => Err(502),
            _ => view(runtime, scope, session, &reply.receipt).map_err(error),
        }
    }

    /// The caller checks the exact URL and request media type. Deliver the result as
    /// private, no-store JSON. Retry observations by the original operation key.
    pub fn execute<P: AgentProvider, S: SessionStore>(
        self,
        auth: &ActionAuthorization<'_>,
        runtime: &Runtime<P, S>,
        scope: &Scope,
        session: &str,
        body: &[u8],
    ) -> Result<Value, u16> {
        self.authorize(auth, scope)?;
        if body.len() > 65_536 {
            return Err(413);
        }
        if body.trim_ascii_start().first() != Some(&b'{') {
            return Err(422);
        }
        if self == Self::Send {
            let input: Message = serde_json::from_slice(body).map_err(|_| 422u16)?;
            let reply = runtime
                .send(
                    scope,
                    session,
                    &input.message,
                    auth.idempotency_key.ok_or(400u16)?,
                )
                .map_err(error)?;
            return match reply.status {
                Status::Failed => Err(502),
                _ => view(runtime, scope, session, &reply.receipt).map_err(error),
            };
        }
        let decision = if self == Self::Respond {
            Some(serde_json::from_slice::<Decision>(body).map_err(|_| 422u16)?)
        } else {
            None
        };
        let correction = if self == Self::Steer {
            let input = serde_json::from_slice::<Correction>(body).map_err(|_| 422u16)?;
            if input.message.contains('\0') {
                return Err(422);
            }
            Some(input)
        } else {
            None
        };
        let key = if let Some(d) = &decision {
            d.operation.clone()
        } else if let Some(c) = &correction {
            c.operation.clone()
        } else {
            serde_json::from_slice::<Lookup>(body)
                .map_err(|_| 422u16)?
                .operation
        };
        if !(1..=128).contains(&key.len())
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        {
            return Err(422);
        }
        let Some(id) = runtime
            .opening_receipt_for(scope, session, &key)
            .map_err(error)?
        else {
            return if self == Self::View {
                Ok(json!({"status":"missing"}))
            } else {
                Err(409)
            };
        };
        if let Some(input) = correction {
            runtime
                .steer(
                    scope,
                    session,
                    &id,
                    &input.message,
                    auth.idempotency_key.ok_or(400u16)?,
                )
                .map_err(error)?;
        }
        if self == Self::Cancel {
            match runtime
                .progress(scope, session, &id, None)
                .map_err(error)?
                .map(|p| p.status)
            {
                Some(ProgressStatus::Running) => {
                    runtime.cancel(scope, session, &id).map_err(error)?
                }
                Some(ProgressStatus::Cancelled) => (),
                _ => return Err(409),
            }
        }
        if let Some(d) = decision {
            let prompt = runtime
                .pending(scope, session)
                .map_err(error)?
                .ok_or(409u16)?;
            if prompt.receipt != id || prompt.id != d.interaction_id {
                return Err(409);
            }
            let answer = match (d.option_id.as_deref(), d.text.as_deref()) {
                (Some(option), None) => Answer::Option(option),
                (None, Some(text)) => Answer::Text(text),
                _ => return Err(422),
            };
            runtime
                .respond(scope, session, &prompt.id, answer)
                .map_err(error)?;
        }
        view(runtime, scope, session, &id).map_err(error)
    }
}
