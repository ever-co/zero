//! 075. Fit the selected route. Inspect delivered data independently of the input counter.
use ever_zero_agent::{
    AgentProvider, ContextInput, Error, FileInput, GenerationFailed, HistoryRecap, MemoryStore,
    RoutedAgent, Runtime, Scope, Status, TokenWindow, Turn, WindowedAgent,
};
use serde::Deserialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};

#[derive(Deserialize)]
struct Case {
    label: String,
    costs: Vec<u32>,
    current: u32,
    capacity: u32,
    recap: u32,
    output: u32,
    overhead: u32,
    keep: Option<usize>,
    summary: bool,
}
fn actor() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}
#[derive(Default)]
struct Seen {
    history: Vec<String>,
    recap: Option<String>,
    calls: usize,
}

struct Reader(Arc<Mutex<Seen>>);
impl AgentProvider for Reader {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        panic!("expected recap path")
    }
    fn accepts_recap(&self) -> bool {
        true
    }
    fn accepts_files(&self) -> bool {
        true
    }
    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let mut state = self.0.lock().unwrap();
        state.calls += 1;
        state.history = turn.history.iter().map(|t| t.message.clone()).collect();
        state.recap = recap.map(str::to_owned);
        preview("working")?;
        Ok("answer".into())
    }
}

#[test]
fn routed_history_matches_fixtures() {
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../docs/specs/075-model-context/cases-v1.json"
    ))
    .unwrap();
    for test in cases {
        let window = TokenWindow::new(test.capacity, test.output, test.overhead).unwrap();
        assert_eq!(window.output_tokens(), test.output);
        let state = Arc::new(Mutex::new(Seen::default()));
        let measurements = Arc::new(AtomicUsize::new(0));
        let m = measurements.clone();
        let size = test.costs.len();
        let small = WindowedAgent::new(
            Reader(state.clone()),
            window,
            move |input: &ContextInput<'_>| {
                m.fetch_add(1, Ordering::SeqCst);
                assert_eq!(input.message, "current");
                let sum: u32 = input
                    .history
                    .iter()
                    .map(|item| test.costs[item.user[1..].parse::<usize>().unwrap()])
                    .sum();
                Ok(test.current + sum + if input.recap.is_some() { test.recap } else { 0 })
            },
        );
        let large = WindowedAgent::new(
            Reader(state.clone()),
            TokenWindow::new(1000, 10, 0).unwrap(),
            |_| Ok(1),
        );
        let routes: Vec<(String, Box<dyn AgentProvider>)> = vec![
            ("large".into(), Box::new(large)),
            ("small".into(), Box::new(small)),
        ];
        let router = RoutedAgent::new(routes, |ctx| {
            Ok(if ctx.message_bytes == 7 {
                "small"
            } else {
                "large"
            }
            .to_owned())
        })
        .unwrap();
        let mut host = Runtime::new(router, MemoryStore::default());
        let mut seed = Vec::new();
        if test.recap != 0 {
            host = host
                .with_history_recap(
                    HistoryRecap::new(size, 128)
                        .unwrap()
                        .with_summarizer(|_, _| Some("older recap".into())),
                )
                .unwrap();
            seed.push("oldest".to_owned());
        }
        seed.extend((0..size).map(|i| format!("e{i}")));
        let user = actor();
        host.open(&user, "s").unwrap();
        for question in &seed {
            assert_eq!(
                host.send(&user, "s", question, question).unwrap().status,
                Status::Completed
            );
        }
        let send = || host.send(&user, "s", "current", "new").unwrap();
        let reply = send();
        let count = measurements.load(Ordering::SeqCst);
        assert!(count > 0);
        assert_eq!(
            reply.status == Status::Completed,
            test.keep.is_some(),
            "{}",
            test.label
        );
        assert_eq!(send(), reply);
        if let Some(first) = seed.first() {
            assert_eq!(
                host.send(&user, "s", first, first).unwrap().text.as_deref(),
                Some("answer")
            );
        }
        assert_eq!(measurements.load(Ordering::SeqCst), count);
        let state = state.lock().unwrap();
        assert_eq!(state.calls, seed.len() + usize::from(test.keep.is_some()));
        if let Some(keep) = test.keep {
            assert_eq!(state.history, seed[seed.len() - keep..]);
            assert_eq!(state.recap.is_some(), test.summary);
        }
        assert_eq!(
            host.inspect(&user, "s").unwrap().turns.len(),
            seed.len() + 1
        );
    }
}

#[test]
fn refuses_invalid_measurements_and_counts_files_before_generation() {
    for values in [
        (1, 0, 0),
        (3, 1, 2),
        (10, 6, 6),
        (u32::MAX, 1, 0),
        (8, 1, u32::MAX),
    ] {
        assert_eq!(
            TokenWindow::new(values.0, values.1, values.2),
            Err(Error::Invalid)
        );
    }
    let window = TokenWindow::new(7, 2, 0).unwrap();
    let state = Arc::new(Mutex::new(Seen::default()));
    let provider = WindowedAgent::new(Reader(state.clone()), window, |ctx| match ctx.message {
        "missing" => Err(GenerationFailed),
        "zero" => Ok(0),
        _ => Ok(ctx.files[0].text.len() as u32),
    });
    let runtime = Runtime::new(provider, MemoryStore::default());
    let owner = actor();
    runtime.open(&owner, "s").unwrap();
    let file = FileInput {
        filename: "note.txt",
        media_type: "text/plain",
        data: b"private excerpt",
    };
    assert_eq!(
        runtime
            .send_files(&owner, "s", "read", "a", &[file], |_| true)
            .unwrap()
            .status,
        Status::Failed
    );
    for text in ["missing", "zero"] {
        assert_eq!(
            runtime.send(&owner, "s", text, text).unwrap().status,
            Status::Failed
        );
    }
    assert_eq!(state.lock().unwrap().calls, 0);
}

#[test]
fn a_routed_revision_is_measured_before_another_call() {
    let owner = actor();
    let store = MemoryStore::default();
    let amend = Runtime::new(|_: Turn<'_>| panic!("must not generate"), store.clone())
        .with_steering("v1", |_| true)
        .unwrap();
    let provider = WindowedAgent::new(
        |_: Turn<'_>| panic!("correction is too large"),
        TokenWindow::new(10, 4, 0).unwrap(),
        |ctx| Ok(ctx.message.len() as u32),
    );
    let route: Box<dyn AgentProvider> = Box::new(provider);
    let host = Runtime::new(
        RoutedAgent::new([("a".into(), route)], |_| Ok("a".into())).unwrap(),
        store,
    )
    .with_steering("v1", |_| true)
    .unwrap();
    host.open(&owner, "s").unwrap();
    let result = host
        .send_recorded(&owner, "s", "books", "first", |receipt| {
            amend
                .steer(&owner, "s", receipt, "in French", "edit")
                .unwrap();
            true
        })
        .unwrap();
    assert_eq!(result.status, Status::Failed);
}

#[cfg(feature = "tokenizer")]
#[test]
fn literal_tokenizers_choose_the_right_window() {
    use ever_zero_agent::TextEncoding;
    let samples: Vec<(String, u32, u32)> = serde_json::from_str(include_str!(
        "../../../docs/specs/075-model-context/text-v1.json"
    ))
    .unwrap();
    let o = TextEncoding::O200kBase;
    let cl = TextEncoding::Cl100kBase;
    for (text, a, b) in samples {
        assert_eq!(o.count(&text), Ok(a));
        assert_eq!(cl.count(&text), Ok(b));
    }
    assert_eq!(cl.count(&"é".repeat(131073)), Err(GenerationFailed));
    let user = actor();
    for (encoding, status) in [(o, Status::Completed), (cl, Status::Failed)] {
        let provider = WindowedAgent::new(
            |_: Turn<'_>| Ok("ok".into()),
            TokenWindow::new(8, 3, 1).unwrap(),
            move |input| encoding.count(input.message),
        );
        let host = Runtime::new(provider, MemoryStore::default());
        host.open(&user, "s").unwrap();
        assert_eq!(
            host.send(&user, "s", "你好，世界！", "key").unwrap().status,
            status
        );
    }
}

#[test]
fn forwards_continuations_progress_and_a_routed_revision_guard() {
    struct Live;
    impl AgentProvider for Live {
        fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
            panic!("wrong entry point")
        }
        fn enforces_token_limit(&self) -> bool {
            true
        }
        fn generate_with_progress(
            &self,
            turn: Turn<'_>,
            preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
        ) -> Result<String, GenerationFailed> {
            assert_eq!(turn.continuation.unwrap().max_tokens, Some(4));
            preview("partial")?;
            Ok("final".into())
        }
        fn generate_revisable(
            &self,
            turn: Turn<'_>,
            _: Option<&str>,
            superseded: &dyn Fn() -> bool,
        ) -> Result<String, GenerationFailed> {
            assert!(turn.continuation.is_none());
            assert!(!superseded());
            Ok("revisable".into())
        }
    }

    let meter = TokenWindow::new(12, 4, 1).unwrap();
    let measured = Arc::new(AtomicUsize::new(0));
    let calls = measured.clone();
    let inner = WindowedAgent::new(Live, meter, move |view| {
        if let Some(reply) = view.continuation {
            assert_eq!(reply.question.as_deref(), Some("Format?"));
            assert_eq!(reply.answer.as_deref(), Some("brief"));
        }
        calls.fetch_add(1, Ordering::SeqCst);
        Ok(7)
    });
    let route: Box<dyn AgentProvider> = Box::new(inner);
    let agent = RoutedAgent::new([("a".into(), route)], |_| Ok("a".into())).unwrap();
    assert!(agent.enforces_token_limit());
    let answer = ever_zero_agent::Continuation {
        question: Some("Format?".into()),
        answer: Some("brief".into()),
        max_tokens: Some(4),
    };
    let turn = |continuation| Turn {
        message: "read",
        receipt: "private",
        files: &[],
        continuation,
        history: &[],
    };
    let mut output = String::new();
    let final_reply = agent.generate_with_progress(turn(Some(&answer)), &mut |value| {
        output = value.to_owned();
        Ok(())
    });
    assert_eq!(output, "partial");
    assert_eq!(final_reply.unwrap(), "final");
    assert_eq!(
        agent
            .generate_revisable(turn(None), None, &|| false)
            .unwrap(),
        "revisable"
    );
    assert_eq!(
        agent.generate_revisable(turn(None), None, &|| true),
        Err(GenerationFailed)
    );
    assert_eq!(measured.load(Ordering::SeqCst), 2);
}
