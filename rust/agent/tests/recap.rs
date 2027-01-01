//! 063 FR-011–013. Inspect real generation arguments in the default and routed paths.
use ever_zero_agent::{
    AgentProvider, Error, GenerationFailed, HistoryRecap, MemoryStore, RoutedAgent, Runtime, Scope,
    Turn,
};
use serde::Deserialize;
use std::sync::{Arc, Mutex};

#[derive(Deserialize)]
struct Case {
    pairs: Vec<(String, String)>,
    recent: usize,
    bytes: usize,
    max: usize,
    summary: Option<String>,
    keep: usize,
}

#[derive(Default)]
struct Capture {
    summary: Option<String>,
    history: Vec<(String, String)>,
    calls: usize,
}

struct Reader {
    log: Arc<Mutex<Capture>>,
    replies: Vec<String>,
}

impl AgentProvider for Reader {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        Err(GenerationFailed)
    }
    fn accepts_recap(&self) -> bool {
        true
    }
    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        _preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let mut state = self.log.lock().unwrap();
        state.summary = recap.map(str::to_owned);
        state.history = turn
            .history
            .iter()
            .map(|t| (t.message.clone(), t.reply.text.clone().unwrap()))
            .collect();
        let reply = self
            .replies
            .get(state.calls)
            .cloned()
            .unwrap_or_else(|| "done".into());
        state.calls += 1;
        Ok(reply)
    }
}

fn actor() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}

#[test]
fn shared_context_cases_and_replayed_receipts() {
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../docs/specs/063-turn-composition/recap-v1.json"
    ))
    .unwrap();
    for example in cases {
        let log = Arc::new(Mutex::new(Capture::default()));
        let provider: Box<dyn AgentProvider> = Box::new(Reader {
            log: log.clone(),
            replies: example.pairs.iter().map(|(_, text)| text.clone()).collect(),
        });
        let router =
            RoutedAgent::new([("a".to_owned(), provider)], |_| Ok("a".to_owned())).unwrap();
        let mut runtime = Runtime::new(router, MemoryStore::default())
            .with_history_bytes(example.bytes)
            .unwrap();
        if example.recent != 0 {
            runtime = runtime
                .with_history_recap(HistoryRecap::new(example.recent, example.max).unwrap())
                .unwrap();
        }
        let owner = actor();
        runtime.open(&owner, "session").unwrap();
        for (i, (user, _)) in example.pairs.iter().enumerate() {
            runtime
                .send(&owner, "session", user, &i.to_string())
                .unwrap();
        }
        let reply = runtime.send(&owner, "session", "current", "same").unwrap();
        assert_eq!(
            runtime.send(&owner, "session", "current", "same").unwrap(),
            reply
        );
        {
            let state = log.lock().unwrap();
            assert_eq!(state.summary, example.summary);
            assert_eq!(
                state.history,
                example.pairs[example.pairs.len() - example.keep..]
            );
            assert_eq!(state.calls, example.pairs.len() + 1);
            assert_eq!(
                runtime.inspect(&owner, "session").unwrap().turns.len(),
                state.calls
            );
        }
        runtime.clear(&owner, "session").unwrap();
        runtime.send(&owner, "session", "new", "another").unwrap();
        let state = log.lock().unwrap();
        assert!(state.summary.is_none() && state.history.is_empty());
    }
}

#[test]
fn host_policy_is_optional_and_applies_to_every_route() {
    assert!(matches!(HistoryRecap::new(0, 200), Err(Error::Invalid)));
    assert!(matches!(HistoryRecap::new(1, 8193), Err(Error::Invalid)));
    let plain: Box<dyn AgentProvider> = Box::new(|_: Turn<'_>| Ok("ok".into()));
    let rich: Box<dyn AgentProvider> = Box::new(Reader {
        log: Default::default(),
        replies: vec![],
    });
    let router = RoutedAgent::new([("a".to_owned(), rich), ("b".to_owned(), plain)], |_| {
        Ok("a".to_owned())
    })
    .unwrap();
    let result = Runtime::new(router, MemoryStore::default())
        .with_history_recap(HistoryRecap::new(1, 500).unwrap());
    assert!(matches!(result, Err(Error::Rejected)));
}

#[test]
fn invalid_or_missing_summaries_keep_the_original_view() {
    for output in [
        None,
        Some("".into()),
        Some("a\0".into()),
        Some("x".repeat(90)),
        Some("🌿".repeat(40)),
    ] {
        let log = Arc::new(Mutex::new(Capture::default()));
        let policy = HistoryRecap::new(1, 100)
            .unwrap()
            .with_summarizer(move |data, bytes| {
                assert_eq!(bytes, 100);
                assert_eq!(data.len(), 1);
                assert_eq!(data[0].user, "first");
                assert_eq!(data[0].assistant, "done");
                output.clone()
            });
        let runtime = Runtime::new(
            Reader {
                log: log.clone(),
                replies: vec![],
            },
            MemoryStore::default(),
        )
        .with_history_recap(policy)
        .unwrap();
        let owner = actor();
        runtime.open(&owner, "s").unwrap();
        for user in ["first", "second", "current"] {
            runtime.send(&owner, "s", user, user).unwrap();
        }
        let state = log.lock().unwrap();
        assert_eq!(state.history.len(), 2);
        assert!(state.summary.is_none());
    }
}

#[test]
fn bound_exact_history_and_exclude_compacted_text_from_recaps() {
    let log = Arc::new(Mutex::new(Capture::default()));
    let new_host = || {
        Runtime::new(
            Reader {
                log: log.clone(),
                replies: vec!["early.".into(), "safe.".into(), "later.".into()],
            },
            MemoryStore::default(),
        )
    };
    let recap = || HistoryRecap::new(2, 128).unwrap();
    for count in [0, 65, usize::MAX] {
        assert!(matches!(
            new_host().with_context_turns(count),
            Err(Error::Invalid)
        ));
    }
    assert!(matches!(
        new_host()
            .with_context_turns(1)
            .unwrap()
            .with_history_recap(recap()),
        Err(Error::Invalid)
    ));
    assert!(matches!(
        new_host()
            .with_history_recap(recap())
            .unwrap()
            .with_context_turns(1),
        Err(Error::Invalid)
    ));

    let host = new_host()
        .with_context_turns(2)
        .unwrap()
        .with_history_recap(HistoryRecap::new(1, 128).unwrap())
        .unwrap();
    let owner = actor();
    host.open(&owner, "s").unwrap();
    for message in ["private", "second", "third"] {
        host.send(&owner, "s", message, message).unwrap();
    }
    assert_eq!(log.lock().unwrap().summary.as_deref(), Some("early."));
    assert_eq!(host.inspect(&owner, "s").unwrap().turns.len(), 3);
    host.compact(&owner, "s").unwrap();
    host.send(&owner, "s", "after", "next").unwrap();
    let state = log.lock().unwrap();
    assert_eq!(state.summary.as_deref(), Some("safe."));
    assert_eq!(state.history, vec![("third".into(), "later.".into())]);
    assert_eq!(state.calls, 4);
}
