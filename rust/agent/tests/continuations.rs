//! 062 FR-009, 059 FR-002. Run the same decisions with both native providers.
use ever_zero_agent::{
    AgentProvider, Answer, Choice, Error, GenerationFailed, InputKind, InputRequest, Interaction,
    InteractionContext, InteractionPolicy, MemoryStore, ProgressStatus, Runtime, Scope,
    SessionStore, Status, Turn,
};
use serde::Deserialize;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

#[derive(Deserialize, Debug)]
struct Case {
    kind: String,
    value: String,
    mode: String,
    expected: String,
}

type ValidationHook = Box<dyn Fn(&str) + Send + Sync>;

struct Gate {
    kind: String,
    mode: String,
    hook: Option<ValidationHook>,
}

impl InteractionPolicy for Gate {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        assert_eq!(ctx.scope.principal(), "reader");
        let choices = vec![Choice {
            id: "East".into(),
            label: "East library".into(),
        }];
        Ok(Some(InputRequest {
            prompt: "Continue?".into(),
            kind: match self.kind.as_str() {
                "sign-in" => InputKind::SignIn {
                    connection: "library".into(),
                },
                "budget" => InputKind::Budget { max_tokens: 17 },
                "question" => InputKind::Question { choices },
                "text" => InputKind::Question { choices: vec![] },
                "approval" => InputKind::Approval,
                _ => panic!("unknown request"),
            },
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, prompt: &Interaction, _: &Answer<'_>) -> bool {
        if let Some(hook) = &self.hook {
            hook(&prompt.id);
        }
        self.mode != "refuse"
    }
    fn verify_prerequisite(&self, _: &InteractionContext<'_>, _: &Interaction) -> bool {
        self.mode == "verify"
    }
}

struct Provider(Arc<AtomicUsize>, String);
impl AgentProvider for Provider {
    fn enforces_token_limit(&self) -> bool {
        true
    }
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        self.0.fetch_add(1, Ordering::SeqCst);
        let next = turn.continuation.unwrap();
        match self.1.as_str() {
            "budget" => assert_eq!(next.max_tokens, Some(17)),
            "question" => assert_eq!(next.answer.as_deref(), Some("East library")),
            "text" => assert_eq!(next.answer.as_deref(), Some("library")),
            _ => assert_eq!(next.answer, None),
        }
        Ok("done".into())
    }
}
fn owner() -> Scope {
    Scope::new("app", "org", "reader").unwrap()
}

fn exercise<S: SessionStore>(open: impl Fn() -> S) {
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/continuations-v1.json"
    ))
    .unwrap();
    let owner = owner();
    let guest = Scope::new("app", "org", "guest").unwrap();
    for (index, case) in cases.iter().enumerate() {
        let session = index.to_string();
        let calls = Arc::new(AtomicUsize::new(0));
        let host = |version| {
            Runtime::new(Provider(calls.clone(), case.kind.clone()), open())
                .with_interactions(
                    version,
                    60000,
                    Gate {
                        kind: case.kind.clone(),
                        mode: case.mode.clone(),
                        hook: None,
                    },
                )
                .unwrap()
        };
        let first = host("v1");
        first.open(&owner, &session).unwrap();
        let paused = first.send(&owner, &session, "request", "once").unwrap();
        assert_eq!(paused.status, Status::AwaitingInput);
        let prompt = first.pending(&owner, &session).unwrap().unwrap();
        assert_eq!(prompt.receipt, paused.receipt);
        assert!(first.inspect(&owner, &session).unwrap().turns.is_empty());
        assert_eq!(
            first
                .progress(&owner, &session, &paused.receipt, None)
                .unwrap()
                .unwrap()
                .status,
            ProgressStatus::AwaitingInput
        );
        assert_eq!(first.compact(&owner, &session), Err(Error::Busy));
        assert_eq!(first.clear(&owner, &session), Err(Error::Busy));
        assert_eq!(
            first.send(&owner, &session, "request", "once"),
            Ok(paused.clone())
        );
        drop(first);
        let reader = host(if case.mode == "replace" { "v2" } else { "v1" });
        let restored = reader.pending(&owner, &session).unwrap();
        if case.mode == "replace" {
            assert!(restored.is_none());
        } else {
            assert_eq!(restored, Some(prompt.clone()));
        }
        let mut actor = &owner;
        match case.mode.as_str() {
            "withdraw" => reader.withdraw(&owner, &session, &prompt.id).unwrap(),
            "cancel" => reader.cancel(&owner, &session, &paused.receipt).unwrap(),
            "guest" => actor = &guest,
            _ => {}
        }
        let respond = || {
            reader.respond(
                actor,
                &session,
                &prompt.id,
                if case.mode == "text" {
                    Answer::Text(&case.value)
                } else {
                    Answer::Option(&case.value)
                },
            )
        };
        let result = respond();
        match case.expected.as_str() {
            "invalid" => assert_eq!(result, Err(Error::Invalid)),
            "foreign" => assert_eq!(result, Err(Error::Unavailable)),
            "stale" => assert_eq!(result, Err(Error::Stale)),
            "rejected" => assert_eq!(result, Err(Error::Rejected)),
            status @ ("cancelled" | "completed") => {
                let reply = result.unwrap();
                assert_eq!(
                    reply.status,
                    if status == "completed" {
                        Status::Completed
                    } else {
                        Status::Cancelled
                    }
                );
                assert_eq!(reply.receipt, paused.receipt);
                assert_eq!(respond(), Ok(reply.clone()));
                assert_eq!(reader.send(actor, &session, "request", "once"), Ok(reply));
                assert_eq!(reader.pending(actor, &session), Ok(None));
                assert_eq!(
                    reader.respond(actor, &session, &prompt.id, Answer::Option("changed")),
                    Err(Error::Stale)
                );
                reader.clear(actor, &session).unwrap();
                assert_eq!(respond(), Err(Error::Stale));
            }
            _ => panic!("unknown test"),
        }
        assert_eq!(
            calls.load(Ordering::SeqCst),
            usize::from(case.expected == "completed"),
            "{case:?}"
        );
    }
}

#[test]
fn shared_memory() {
    let store = MemoryStore::default();
    exercise(|| store.clone());
}
#[cfg(feature = "sqlite")]
#[test]
fn shared_sqlite() {
    let dir = tempfile::tempdir().unwrap();
    exercise(|| ever_zero_agent::SqliteStore::open(dir.path().join("db")).unwrap());
}

fn approval() -> Gate {
    Gate {
        kind: "approval".into(),
        mode: "normal".into(),
        hook: None,
    }
}

#[test]
fn withdraw_during_verification_fences_approval() {
    let store = MemoryStore::default();
    let reader = Runtime::new(|_: Turn<'_>| panic!(), store.clone())
        .with_interactions("v1", 60000, approval())
        .unwrap();
    let host = Runtime::new(|_: Turn<'_>| panic!(), store.clone())
        .with_interactions(
            "v1",
            60000,
            Gate {
                hook: Some(Box::new(move |id| {
                    reader.withdraw(&owner(), "s", id).unwrap()
                })),
                ..approval()
            },
        )
        .unwrap();
    let user = owner();
    host.open(&user, "s").unwrap();
    let prior = host.send(&user, "s", "ask", "k").unwrap();
    let id = host.pending(&user, "s").unwrap().unwrap().id;
    assert_eq!(
        host.respond(&user, "s", &id, Answer::Option("approve")),
        Err(Error::Stale)
    );
    assert_eq!(
        host.send(&user, "s", "ask", "k").unwrap().status,
        Status::Cancelled
    );
    let next = host.send(&user, "s", "again", "k2").unwrap();
    assert_eq!(host.cancel(&user, "s", &prior.receipt), Err(Error::Stale));
    assert_eq!(host.withdraw(&user, "s", &id), Err(Error::Stale));
    assert_eq!(
        host.inspect(&user, "s").unwrap().active_receipt,
        Some(next.receipt)
    );
}

#[test]
fn expiry_is_enforced_after_a_slow_check() {
    let host = Runtime::new(|_: Turn<'_>| panic!(), MemoryStore::default())
        .with_interactions(
            "v1",
            100,
            Gate {
                hook: Some(Box::new(|_| {
                    std::thread::sleep(std::time::Duration::from_millis(130))
                })),
                ..approval()
            },
        )
        .unwrap();
    let user = owner();
    host.open(&user, "s").unwrap();
    host.send(&user, "s", "ask", "k").unwrap();
    let id = host.pending(&user, "s").unwrap().unwrap().id;
    assert_eq!(
        host.respond(&user, "s", &id, Answer::Option("approve")),
        Err(Error::Stale)
    );
    assert_eq!(host.pending(&user, "s"), Ok(None));
    assert_eq!(
        host.send(&user, "s", "ask", "k").unwrap().status,
        Status::Cancelled
    );
}

#[test]
fn rejects_budgets_without_provider_support() {
    let host = Runtime::new(|_: Turn<'_>| panic!(), MemoryStore::default())
        .with_interactions(
            "v1",
            60000,
            Gate {
                kind: "budget".into(),
                ..approval()
            },
        )
        .unwrap();
    host.open(&owner(), "s").unwrap();
    assert_eq!(host.send(&owner(), "s", "ask", "k"), Err(Error::Rejected));
    assert_eq!(host.inspect(&owner(), "s").unwrap().active_receipt, None);
}

#[test]
fn interrupt_fences_late_inference_on_a_specific_turn() {
    let store = MemoryStore::default();
    let reader = Runtime::new(|_: Turn<'_>| panic!(), store.clone());
    let host = Runtime::new(
        |turn: Turn<'_>| {
            reader.cancel(&owner(), "s", turn.receipt).unwrap();
            Ok("late".into())
        },
        store,
    );
    host.open(&owner(), "s").unwrap();
    assert_eq!(
        host.send(&owner(), "s", "ask", "key"),
        Err(Error::Concurrent)
    );
    let interrupted = host.send(&owner(), "s", "ask", "key").unwrap();
    assert_eq!(interrupted.status, Status::Cancelled);
    assert_eq!(host.recover(&owner(), "s", &interrupted.receipt), Ok(None));
}

#[test]
fn private_card_authorizes_one_current_interaction() {
    use ever_zero_agent::cards::{CardContext, private_answer, private_card};
    let calls = Arc::new(AtomicUsize::new(0));
    let host = Runtime::new(
        Provider(calls.clone(), "approval".into()),
        MemoryStore::default(),
    )
    .with_interactions(
        "v1",
        60_000,
        Gate {
            kind: "approval".into(),
            mode: "allow".into(),
            hook: None,
        },
    )
    .unwrap();
    let user = owner();
    host.open(&user, "desk").unwrap();
    host.send(&user, "desk", "report", "one").unwrap();
    let pending = host.pending(&user, "desk").unwrap().unwrap();
    let context = CardContext {
        private: true,
        route: "reader-v1",
        now_ms: pending.expires_at_ms - 1,
    };
    let button = &private_card(&context, &pending).unwrap().controls[0];
    let answer = || private_answer(&context, &pending, &button.action, None).unwrap();
    let reply = host.respond(&user, "desk", &pending.id, answer()).unwrap();
    assert_eq!(
        host.respond(&user, "desk", &pending.id, answer()).unwrap(),
        reply
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(host.pending(&user, "desk").unwrap().is_none());
}
