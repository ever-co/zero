use ever_zero_agent::{
    Error, GenerationFailed, MemoryStore, Reply, Runtime, Scope, SessionStore, Status, Turn,
};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    actor: Option<String>,
    session: String,
    op: String,
    message: Option<String>,
    key: Option<String>,
    receipt: Option<String>,
    text: Option<String>,
    turns: Option<usize>,
    cursor: Option<usize>,
    expect: String,
    calls: usize,
}

fn caller(actor: Option<&str>) -> Scope {
    match actor {
        None => Scope::new("app", "org", "member"),
        Some("otherTenant") => Scope::new("app", "else", "member"),
        Some("otherPrincipal") => Scope::new("app", "org", "else"),
        Some("otherApplication") => Scope::new("else", "org", "member"),
        Some(actor) => panic!("unknown actor {actor}"),
    }
    .unwrap()
}

fn reply_status(reply: Reply, step: &Step, aliases: &mut HashMap<String, String>) -> &'static str {
    let alias = step.receipt.as_ref().unwrap();
    if let Some(expected) = aliases.get(alias) {
        assert_eq!(&reply.receipt, expected);
    } else {
        assert_eq!(step.op, "send");
        assert!(!aliases.values().any(|r| r == &reply.receipt));
        aliases.insert(alias.clone(), reply.receipt);
    }
    assert_eq!(reply.text, step.text);
    match reply.status {
        Status::Completed => "completed",
        Status::Failed => "failed",
        Status::Cancelled => "cancelled",
        Status::AwaitingInput => "awaiting-input",
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Compaction {
    keep: usize,
    steps: Vec<Step>,
}

fn conformance(store: impl SessionStore) {
    let original: Vec<Step> = serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/conversation-v1.json"
    ))
    .unwrap();
    let compact: Compaction = serde_json::from_str(include_str!(
        "../../../docs/specs/063-turn-composition/compaction-v1.json"
    ))
    .unwrap();
    let store = run(store, original, None);
    run(store, compact.steps, Some(compact.keep));
}

fn run<S: SessionStore>(store: S, vectors: Vec<Step>, keep: Option<usize>) -> S {
    assert!(!vectors.is_empty());
    let calls = AtomicUsize::new(0);
    let agent = |turn: Turn<'_>| {
        calls.fetch_add(1, Ordering::SeqCst);
        match turn.message {
            "fail" => Err(GenerationFailed),
            other => Ok(format!("Echo: {other}")),
        }
    };
    let runtime = Runtime::new(agent, store);
    let runtime = match keep {
        Some(n) => runtime.with_context_turns(n).unwrap(),
        None => runtime,
    };
    let mut aliases = HashMap::new();
    for (index, step) in vectors.iter().enumerate() {
        let session = step.session.as_str();
        let owner = caller(step.actor.as_deref());
        let outcome: Result<&str, Error> = match step.op.as_str() {
            "open" => runtime.open(&owner, session).map(|()| "opened"),
            "send" => runtime
                .send(
                    &owner,
                    session,
                    step.message.as_deref().unwrap(),
                    step.key.as_deref().unwrap(),
                )
                .map(|reply| reply_status(reply, step, &mut aliases)),
            "recover" => {
                let receipt = aliases
                    .get(step.receipt.as_ref().unwrap())
                    .map(String::as_str)
                    .unwrap_or("unknown");
                runtime
                    .recover(&owner, session, receipt)
                    .map(|found| match found {
                        Some(reply) => reply_status(reply, step, &mut aliases),
                        None => "missing",
                    })
            }
            "inspect" => runtime.inspect(&owner, session).map(|view| {
                assert_eq!(Some(view.turns.len()), step.turns);
                if let Some(cursor) = step.cursor {
                    assert_eq!(view.cursor, cursor);
                }
                "inspected"
            }),
            "compact" => runtime.compact(&owner, session).map(|()| "compacted"),
            "clear" => runtime.clear(&owner, session).map(|()| "cleared"),
            "close" => runtime.close(&owner, session).map(|()| "closed"),
            other => panic!("unknown step {other}"),
        };
        let observed = match outcome {
            Ok(name) => name,
            Err(Error::Unavailable) => "unavailable",
            Err(Error::Conflict) => "conflict",
            Err(Error::Exists) => "exists",
            Err(error) => panic!("step {index}: {error}"),
        };
        assert_eq!(observed, step.expect, "step {index}");
        assert_eq!(
            calls.load(Ordering::SeqCst),
            step.calls,
            "calls at step {index}"
        );
    }
    runtime.into_store()
}

#[test]
fn memory_contract_v1() {
    conformance(MemoryStore::default());
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite_contract_v1() {
    let dir = tempfile::tempdir().unwrap();
    conformance(ever_zero_agent::SqliteStore::open(dir.path().join("db")).unwrap());
}
