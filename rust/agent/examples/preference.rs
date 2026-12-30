//! 064 FR-012. Run a private, offline agent for one authenticated reader per request.
use ever_zero_agent::{
    GenerationFailed, MemoryStore, Runtime, Scope, Turn,
    recall::{LocalIndex, Note},
};
use serde::Deserialize;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Deserialize)]
struct Scenario {
    question: String,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    actor: String,
    answer: String,
}

fn account(principal: &str) -> Scope {
    Scope::new("guide-local-books", "local", principal).unwrap()
}

fn main() {
    let contract: Scenario = serde_json::from_str(include_str!(
        "../../../docs/specs/064-scoped-recall/reading-preference-v1.json"
    ))
    .unwrap();
    let reader = account("reader");
    let store = MemoryStore::default();
    for case in contract.cases {
        // This fixture stands in for host authentication. Never accept a model-supplied actor.
        let caller = account(&case.actor);
        let index = LocalIndex::new(
            &caller,
            &[Note {
                owner: &reader,
                id: "reader-only",
                text: "Preferred reference format is magnified print.",
            }],
        )
        .unwrap();
        let calls = AtomicUsize::new(0);
        let provider = |turn: Turn<'_>| {
            calls.fetch_add(1, Ordering::SeqCst);
            if turn.message != "recall-format" {
                return Err(GenerationFailed);
            }
            let facts = index
                .search(&caller, "reference format", 1, |owner, _, _| {
                    owner.tenant() == "local" && owner.principal() == case.actor
                })
                .map_err(|_| GenerationFailed)?;
            // A closed projection keeps note contents and identifiers out of the reply.
            Ok(
                if facts.iter().any(|hit| hit.text.contains("magnified print")) {
                    "Large print."
                } else {
                    "No preference."
                }
                .to_owned(),
            )
        };
        // A request-local provider is bound to this caller only. Receipts share a store.
        let runtime = Runtime::new(provider, store.clone());
        let session = "reading-desk";
        runtime.open(&caller, session).unwrap();
        let send = || {
            runtime
                .send(&caller, session, &contract.question, "reading-preference")
                .unwrap()
        };
        let reply = send();
        assert_eq!(reply.text.as_deref(), Some(case.answer.as_str()));
        let repeated = send();
        assert_eq!(reply.receipt, repeated.receipt);
        assert_eq!(reply.text, repeated.text);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        runtime.close(&caller, session).unwrap();
    }
    println!("Verified scoped reading preferences and replay on the native Rust host.");
}
