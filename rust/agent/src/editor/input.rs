//! 068 FR-007. Prompt-local, one-time editor input.
use super::{Access, Editor, Job, checked_send, valid};
use crate::{AgentProvider, Answer, InputKind, Interaction, Reply, SessionStore};
use serde_json::{Value, json};
use std::io::Write;
use std::sync::{Mutex, atomic::Ordering, mpsc};
use std::time::Duration;
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Display,
    Submit,
}

/// Allow only a recognized, nonsensitive prompt. Runtime validation is independent.
pub type InputGate<'a> = dyn Fn(&str, Phase, &Interaction) -> bool + Sync + 'a;

pub(super) struct Prompt<'a> {
    pub request: Value,
    pub id: String,
    pub name: String,
    pub text: String,
    pub policy: Option<&'a InputGate<'a>>,
    pub forms: bool,
}

pub(super) struct Waiting {
    id: String,
    result: mpsc::Sender<Value>,
}

impl Job {
    pub(super) fn receive(&self, message: &Value) -> bool {
        let Ok(mut pending) = self.input.lock() else {
            return false;
        };
        if pending.as_ref().is_some_and(|p| message["id"] == p.id)
            && let Some(p) = pending.take()
        {
            if message.get("error").is_none() {
                let _ = p.result.send(message["result"].clone());
            }
            return true;
        }
        false
    }

    pub(super) fn release_input(&self) {
        if let Ok(mut pending) = self.input.lock() {
            pending.take();
        }
    }
}

fn display_text(s: &str, limit: usize) -> bool {
    let lower = s.to_ascii_lowercase();
    valid(s, limit)
        && !lower.contains("https://")
        && !lower.contains("http://")
        && !s
            .chars()
            .any(|c| c.is_ascii_control() && !matches!(c, '\n' | '\r' | '\t'))
}

fn request(prompt: &Prompt<'_>, item: &Interaction, request_id: &str) -> Option<Value> {
    let title = &item.request.prompt;
    if !display_text(title, 4096) {
        return None;
    }
    match &item.request.kind {
        InputKind::Approval => Some(json!({
            "jsonrpc":"2.0","id":request_id,"method":"session/request_permission","params":{
                "sessionId":prompt.id,
                "toolCall":{"toolCallId":Uuid::new_v4().to_string(),"title":title,"kind":"other","status":"pending"},
                "options":[{"optionId":"once","kind":"allow_once","name":"Allow once"},
                           {"optionId":"stop","kind":"reject_once","name":"Deny"}]
            }
        })),
        InputKind::Question { choices } if prompt.forms => {
            let field = if choices.is_empty() {
                json!({"type":"string","minLength":1,"maxLength":4096})
            } else {
                let mut labels = std::collections::BTreeSet::new();
                let mut options = Vec::new();
                for (n, choice) in choices.iter().enumerate() {
                    if !display_text(&choice.label, 512) || !labels.insert(&choice.label) {
                        return None;
                    }
                    options.push(json!({"const":n.to_string(),"title":choice.label}));
                }
                json!({"type":"string","oneOf":options})
            };
            Some(json!({
                "jsonrpc":"2.0","id":request_id,"method":"elicitation/create","params":{
                    "sessionId":prompt.id,"mode":"form","message":title,
                    "requestedSchema":{"type":"object","properties":{"answer":field},"required":["answer"]}
                }
            }))
        }
        _ => None,
    }
}

fn answer<'a>(item: &'a Interaction, result: &'a Value) -> Option<Answer<'a>> {
    match &item.request.kind {
        InputKind::Approval
            if result["outcome"]["outcome"] == "selected"
                && result["outcome"]["optionId"] == "once" =>
        {
            Some(Answer::Option("approve"))
        }
        InputKind::Question { choices } if result["action"] == "accept" => {
            let content = result["content"].as_object()?;
            if content.len() != 1 {
                return None;
            }
            let value = content.get("answer")?.as_str().filter(|s| valid(s, 4096))?;
            if choices.is_empty() {
                return Some(Answer::Text(value));
            }
            let (_, choice) = choices
                .iter()
                .enumerate()
                .find(|(i, _)| i.to_string() == value)?;
            Some(Answer::Option(&choice.id))
        }
        _ => None,
    }
}

impl<P: AgentProvider, S: SessionStore> Editor<'_, P, S> {
    pub(super) fn resolve_input(
        &self,
        out: &Mutex<impl Write>,
        job: &Job,
        prompt: &Prompt<'_>,
        receipt: &str,
    ) -> Option<Reply> {
        let gate = prompt.policy?;
        let item = self.runtime.pending(self.scope, &prompt.name).ok()??;
        if item.receipt != receipt {
            return None;
        }
        let allowed = |phase| {
            gate(&prompt.id, phase, &item)
                && (self.authorize)(&prompt.id, Access::Prompt)
                && !job.stopped.load(Ordering::Acquire)
                && self
                    .runtime
                    .pending(self.scope, &prompt.name)
                    .ok()
                    .flatten()
                    .as_ref()
                    == Some(&item)
        };
        let id = Uuid::new_v4().to_string();
        let body = request(prompt, &item, &id)?;
        let (result, rx) = mpsc::channel();
        *job.input.lock().ok()? = Some(Waiting { id, result });
        let result = if checked_send(out, body, || allowed(Phase::Display)).unwrap_or(false) {
            rx.recv_timeout(Duration::from_secs(60)).ok()
        } else {
            None
        };
        job.release_input();
        let result = result?;
        let input = answer(&item, &result)?;
        if !allowed(Phase::Submit) {
            return None;
        }
        self.runtime
            .respond(self.scope, &prompt.name, &item.id, input)
            .ok()
    }
}
