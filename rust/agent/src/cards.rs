//! 066 FR-006. Private controls for the host's currently open interaction.
use crate::{Answer, InputKind, Interaction};
use serde::Serialize;
use sha2::{Digest, Sha256};

pub struct CardContext<'a> {
    /// Set only after verifying the installation, audience, session and sender.
    pub private: bool,
    /// Host-issued opaque binding. Never use a caller-provided route.
    pub route: &'a str,
    pub now_ms: u64,
}

#[derive(Serialize)]
pub struct CardControl<'a> {
    pub mode: &'static str,
    pub label: &'a str,
    pub action: String,
}

#[derive(Serialize)]
pub struct PrivateCard<'a> {
    pub prompt: &'a str,
    pub controls: Vec<CardControl<'a>>,
}

fn bounded(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.bytes().any(|b| b.is_ascii_control())
}

pub fn private_card<'a>(
    context: &CardContext<'_>,
    current: &'a Interaction,
) -> Option<PrivateCard<'a>> {
    let prompt = current.request.prompt.as_str();
    if !context.private
        || context.now_ms >= current.expires_at_ms
        || !bounded(context.route, 256)
        || !bounded(&current.id, 256)
        || !bounded(prompt, 4096)
    {
        return None;
    }
    let (kind, options): (_, Vec<(&str, &str)>) = match &current.request.kind {
        InputKind::Approval => ("approval", vec![("approve", "Approve"), ("deny", "Deny")]),
        InputKind::Question { choices } if choices.len() <= 16 => {
            let mut ids = std::collections::BTreeSet::new();
            if choices
                .iter()
                .any(|c| !bounded(&c.id, 128) || !bounded(&c.label, 512) || !ids.insert(&c.id))
            {
                return None;
            }
            (
                "question",
                choices
                    .iter()
                    .map(|c| (c.id.as_str(), c.label.as_str()))
                    .collect(),
            )
        }
        _ => return None,
    };
    let mut digest = Sha256::new();
    let mut add = |value: &str| {
        digest.update((value.len() as u32).to_be_bytes());
        digest.update(value.as_bytes());
    };
    for s in ["card-v1", context.route, &current.id, kind, prompt] {
        add(s);
    }
    for (id, label) in &options {
        add(id);
        add(label);
    }
    use std::fmt::Write;
    let mut prefix = String::with_capacity(64);
    for b in digest.finalize() {
        write!(prefix, "{b:02x}").expect("write to string");
    }
    let controls = if options.is_empty() {
        vec![CardControl {
            mode: "text",
            label: "Answer",
            action: format!("{prefix}.text"),
        }]
    } else {
        options
            .into_iter()
            .enumerate()
            .map(|(i, (_, label))| CardControl {
                mode: "option",
                label,
                action: format!("{prefix}.{i}"),
            })
            .collect()
    };
    Some(PrivateCard { prompt, controls })
}

/// Submit through the authenticated runtime, which owns replay protection and expiry.
pub fn private_answer<'a>(
    context: &CardContext<'_>,
    current: &'a Interaction,
    action: &str,
    text: Option<&'a str>,
) -> Option<Answer<'a>> {
    let card = private_card(context, current)?;
    let index = card.controls.iter().position(|c| c.action == action)?;
    match (&current.request.kind, text) {
        (InputKind::Approval, None) => Some(Answer::Option(["approve", "deny"][index])),
        (InputKind::Question { choices }, None) => Some(Answer::Option(&choices.get(index)?.id)),
        (InputKind::Question { choices }, Some(value))
            if choices.is_empty() && bounded(value, 4096) =>
        {
            Some(Answer::Text(value))
        }
        _ => None,
    }
}
