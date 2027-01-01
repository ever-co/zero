//! 063 FR-009/010. The same UTF-8 budget with either native host.
use ever_zero_agent::{
    AgentProvider, Error, GenerationFailed, MemoryStore, RoutedAgent, Runtime, Scope, Status, Turn,
};
use serde::Deserialize;
use std::sync::{Arc, Mutex};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    messages: Vec<String>,
    max_bytes: usize,
    keep: usize,
}

#[test]
fn shared_context_boundaries_preserve_the_full_transcript() {
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../docs/specs/063-turn-composition/history-v1.json"
    ))
    .unwrap();
    assert_eq!(cases.len(), 30);
    let owner = Scope::new("desk", "org", "owner").unwrap();
    for case in cases {
        let expected = case.messages[case.messages.len() - case.keep..].to_vec();
        let host = Runtime::new(
            move |turn: Turn<'_>| {
                if turn.message == "current" {
                    assert_eq!(
                        turn.history
                            .iter()
                            .map(|t| t.message.clone())
                            .collect::<Vec<_>>(),
                        expected
                    );
                }
                Ok("done".to_string())
            },
            MemoryStore::default(),
        )
        .with_history_bytes(case.max_bytes)
        .unwrap();
        host.open(&owner, "session").unwrap();
        for (index, message) in case.messages.iter().enumerate() {
            host.send(&owner, "session", message, &format!("key-{index}"))
                .unwrap();
        }
        let reply = host.send(&owner, "session", "current", "last").unwrap();
        assert_eq!(reply.status, Status::Completed);
        assert_eq!(
            host.inspect(&owner, "session").unwrap().turns.len(),
            case.messages.len() + 1
        );
        assert_eq!(
            host.send(&owner, "session", &case.messages[0], "key-0")
                .unwrap()
                .status,
            Status::Completed
        );
    }
}

struct Rich;
impl AgentProvider for Rich {
    fn accepts_files(&self) -> bool {
        true
    }
    fn enforces_token_limit(&self) -> bool {
        true
    }
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        Ok("rich".to_string())
    }
    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        preview("preparing")?;
        self.generate(turn)
    }
}
fn rich() -> (String, Box<dyn AgentProvider>) {
    ("rich".to_string(), Box::new(Rich))
}

#[test]
fn route_once_for_each_new_generation_and_reject_unknown_selection() {
    let events = Arc::new(Mutex::new(Vec::new()));
    let log = events.clone();
    let simple = Box::new(|_: Turn<'_>| Ok("simple".into()));
    let agent = RoutedAgent::new([rich(), ("basic".to_string(), simple)], move |counts| {
        log.lock().unwrap().push(counts);
        Ok(match counts.history_turns {
            0 => "basic",
            1 => "rich",
            _ => "unknown",
        }
        .to_string())
    })
    .unwrap();
    assert!(!agent.accepts_files());
    assert!(!agent.enforces_token_limit());
    let host = Runtime::new(agent, MemoryStore::default());
    let owner = Scope::new("desk", "org", "owner").unwrap();
    host.open(&owner, "session").unwrap();
    let first = host.send(&owner, "session", "世界", "a").unwrap();
    assert_eq!(first.text.as_deref(), Some("simple"));
    assert_eq!(
        host.send(&owner, "session", "second", "b")
            .unwrap()
            .text
            .as_deref(),
        Some("rich")
    );
    assert_eq!(host.send(&owner, "session", "世界", "a").unwrap(), first);
    assert_eq!(
        host.send(&owner, "session", "third", "c").unwrap().status,
        Status::Failed
    );
    let calls = events.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert_eq!(calls[0].message_bytes, 6);
    assert_eq!(calls[1].history_turns, 1);
}

#[test]
fn conservative_capabilities_duplicates_and_invalid_limits() {
    assert!(matches!(
        RoutedAgent::new([rich(), rich()], |_| Ok("rich".into())),
        Err(Error::Invalid)
    ));
    let agent = RoutedAgent::new([rich()], |_| Ok("rich".into())).unwrap();
    assert!(agent.accepts_files());
    assert!(agent.enforces_token_limit());
    assert!(matches!(
        Runtime::new(agent, MemoryStore::default()).with_history_bytes(0),
        Err(Error::Invalid)
    ));
}
