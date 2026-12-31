//! 067 FR-008. Select a single card on a browser operation's retained turn.
use super::{Lookup, error, require_grant, valid_key};
use crate::actions::ActionAuthorization;
use ever_zero_agent::{
    AgentProvider, Runtime, Scope, SessionStore,
    data::{Access, SessionData, Target},
    records::Records,
};
use serde_json::{Value, json};

/// One server-chosen projection. The browser never supplies a session, kind or ID.
pub struct ProgressCard<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub kind: &'a str,
    pub id: &'a str,
    pub records: &'a mut dyn Records,
    pub authorize: &'a dyn Fn(Target<'_>, Access) -> bool,
    pub validate: &'a dyn Fn(&Value) -> bool,
}

impl ProgressCard<'_> {
    /// Mount as a private, no-store JSON action on the exact /ask/card URL.
    pub fn read<P: AgentProvider, S: SessionStore>(
        &mut self,
        auth: &ActionAuthorization<'_>,
        runtime: &Runtime<P, S>,
        body: &[u8],
    ) -> Result<Value, u16> {
        require_grant(auth, self.scope, "ask.card")?;
        if body.len() > 65_536 {
            return Err(413);
        }
        if body.trim_ascii_start().first() != Some(&b'{') {
            return Err(422);
        }
        let Lookup { operation } = serde_json::from_slice(body).map_err(|_| 422u16)?;
        if !valid_key(&operation) {
            return Err(422);
        }
        let missing = json!({"status":"missing"});
        let Some(receipt) = runtime
            .opening_receipt_for(self.scope, self.session, &operation)
            .map_err(error)?
        else {
            return Ok(missing);
        };
        let target = Target {
            scope: self.scope,
            session: self.session,
            kind: self.kind,
            turn: Some(&receipt),
        };
        let feed = SessionData::bind(runtime, target, self.records, self.authorize, self.validate)
            .map_err(error)?;
        match feed.latest(Some(self.id)).map_err(error)? {
            Some(item) => project(&item.value).ok_or(403),
            None => Ok(missing),
        }
    }
}

fn project(value: &Value) -> Option<Value> {
    let label = value.get("label")?.as_str()?;
    if label.len() > 256
        || label.chars().all(|c| c.is_whitespace() || c == '\u{feff}')
        || label
            .chars()
            .any(|c| c.is_ascii_control() || matches!(c, '\u{85}' | '\u{2028}' | '\u{2029}'))
    {
        return None;
    }
    let count = |key| {
        let n = value.get(key)?.as_f64()?;
        ((0.0..=1_000_000_000.0).contains(&n) && n.fract() == 0.0).then_some(n as u32)
    };
    let completed = count("completed")?;
    let total = count("total")?;
    (total > 0 && completed <= total)
        .then(|| json!({"status":"available", "label":label, "completed":completed, "total":total}))
}

#[cfg(test)]
#[test]
fn shared_projections_strip_every_extra_field() {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../docs/specs/067-conversation-clients/progress-cards-v1.json"
    ))
    .unwrap();
    assert_eq!(cases.len(), 23);
    for case in cases {
        assert_eq!(project(&case["input"]).as_ref(), case.get("output"));
    }
}
