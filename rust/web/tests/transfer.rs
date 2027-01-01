//! 059 FR-008. Native transfer plus replay between hosts.
#![cfg(feature = "transfer")]
use ever_zero_agent::{
    AgentProvider, Answer, Error, GenerationFailed, InputKind, InputRequest, Interaction,
    InteractionContext, InteractionPolicy, MemoryStore, Runtime, Scope, Turn,
};
use ever_zero_web::ledger::{Limits, SqliteActionLedger};
use ever_zero_web::transfer::{Mode, Outcome, Transfer, TransferPolicy};
use std::cell::Cell;
use std::process::Command;

struct Destination;
impl AgentProvider for Destination {
    fn accepts_files(&self) -> bool {
        true
    }
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        if turn.message == "earlier" {
            return Ok("earlier reply".into());
        }
        assert_eq!(turn.message, "Please describe");
        assert_eq!(turn.files.len(), 1);
        assert_eq!(turn.files[0].text, "café 🌿");
        assert_eq!(turn.files[0].info.filename, "evidence.txt");
        assert_eq!(turn.files[0].info.media_type, "text/plain");
        assert!(turn.history.iter().all(|t| t.message == "earlier"));
        Ok("destination answer".into())
    }
}
struct Approval;
impl InteractionPolicy for Approval {
    fn request(&self, _: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(Some(InputRequest {
            prompt: "Destination consent".into(),
            kind: InputKind::Approval,
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        false
    }
}

#[derive(Default)]
struct Policy {
    refused: Cell<bool>,
    revoke: Cell<bool>,
    failed_journal: Cell<bool>,
    writes: Cell<u32>,
}
impl TransferPolicy for Policy {
    fn authorize_source(&self, r: &Transfer<'_>) -> bool {
        r.actor.principal() == "Mélanie"
    }
    fn authorize_destination(&self, _: &Transfer<'_>) -> bool {
        !self.refused.get()
    }
    fn review(&self, r: &Transfer<'_>) -> bool {
        if self.revoke.get() {
            self.refused.set(true);
        }
        r.excerpt == "café 🌿"
    }
    fn accepted(&self, _: &Transfer<'_>, receipt: &str) -> bool {
        assert!(!receipt.is_empty());
        self.writes.set(self.writes.get() + 1);
        !self.failed_journal.get()
    }
}

fn request<'a>(actor: &'a Scope, receipt: &'a str) -> Transfer<'a> {
    Transfer {
        actor,
        idempotency_key: "rust",
        source: "first",
        destination: "second",
        mode: Mode::New,
        receipt,
        question: "Please describe",
        excerpt: "café 🌿",
    }
}
fn actor() -> Scope {
    Scope::new("desk", "org", "Mélanie").unwrap()
}
fn origin(actor: &Scope) -> (Runtime<impl AgentProvider, MemoryStore>, String) {
    let source = Runtime::new(
        |_: Turn<'_>| Ok("private café 🌿 details".into()),
        MemoryStore::default(),
    );
    source.open(actor, "first").unwrap();
    let receipt = source
        .send(actor, "first", "source prompt", "1")
        .unwrap()
        .receipt;
    (source, receipt)
}

#[test]
fn own_history_exact_excerpt_and_independent_grants() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("receipts");
    let actor = actor();
    let (source, receipt) = origin(&actor);
    let req = request(&actor, &receipt);
    let target = Runtime::new(Destination, MemoryStore::default());
    let policy = Policy::default();
    let run = |r: Transfer<'_>| {
        let mut ledger = SqliteActionLedger::open(&path, Limits::default()).unwrap();
        r.run(&source, &target, &policy, &mut ledger)
    };
    assert_eq!(
        run(Transfer {
            destination: "first",
            ..req
        }),
        Outcome::Invalid
    );
    assert_eq!(
        run(Transfer {
            excerpt: &"é".repeat(4097),
            ..req
        }),
        Outcome::Invalid
    );
    assert_eq!(
        run(Transfer {
            excerpt: "private",
            ..req
        }),
        Outcome::Denied
    );
    assert_eq!(
        run(Transfer {
            receipt: "wrong",
            ..req
        }),
        Outcome::Denied
    );
    policy.revoke.set(true);
    assert_eq!(run(req), Outcome::Denied);
    assert!(target.inspect(&actor, "second").is_err());
    policy.revoke.set(false);
    policy.refused.set(false);
    assert_eq!(run(req), Outcome::Completed);
    assert_eq!(run(req), Outcome::Completed);
    assert_eq!(
        run(Transfer {
            destination: "third",
            ..req
        }),
        Outcome::Conflict
    );
    policy.refused.set(true);
    assert_eq!(run(req), Outcome::Denied);
    assert_eq!(policy.writes.get(), 1);
    assert_eq!(target.inspect(&actor, "second").unwrap().turns.len(), 1);
    policy.refused.set(false);
    target.open(&actor, "other").unwrap();
    target.send(&actor, "other", "earlier", "1").unwrap();
    assert_eq!(
        run(Transfer {
            destination: "other",
            idempotency_key: "fresh",
            ..req
        }),
        Outcome::Denied
    );
    assert_eq!(
        run(Transfer {
            destination: "other",
            mode: Mode::Existing,
            idempotency_key: "append",
            ..req
        }),
        Outcome::Completed
    );
    assert_eq!(target.inspect(&actor, "other").unwrap().turns.len(), 2);
    policy.failed_journal.set(true);
    let lost = Transfer {
        destination: "lost",
        idempotency_key: "uncertain",
        ..req
    };
    assert_eq!(run(lost), Outcome::Indeterminate);
    assert_eq!(run(lost), Outcome::Indeterminate);
    assert_eq!(policy.writes.get(), 3);
    source.clear(&actor, "first").unwrap();
    assert_eq!(run(req), Outcome::Denied);
}

#[test]
fn receiving_policy_can_pause_a_new_conversation() {
    let tmp = tempfile::tempdir().unwrap();
    let mut ledger =
        SqliteActionLedger::open(tmp.path().join("ledger"), Limits::default()).unwrap();
    let actor = actor();
    let (source, receipt) = origin(&actor);
    let req = request(&actor, &receipt);
    let policy = Policy::default();
    let target = Runtime::new(Destination, MemoryStore::default())
        .with_interactions("consent", 30000, Approval)
        .unwrap();
    assert_eq!(
        req.run(&source, &target, &policy, &mut ledger),
        Outcome::Pending
    );
    assert_eq!(
        target
            .pending(&actor, "second")
            .unwrap()
            .unwrap()
            .request
            .prompt,
        "Destination consent"
    );
    assert!(source.pending(&actor, "first").unwrap().is_none());
    assert_eq!(policy.writes.get(), 1);
}

#[test]
#[ignore = "requires Node and the built TypeScript runtime"]
fn exchange_transfer_receipts() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("receipts");
    let mut ledger = SqliteActionLedger::open(&path, Limits::default()).unwrap();
    let actor = actor();
    let (source, receipt) = origin(&actor);
    let req = request(&actor, &receipt);
    let host = Policy::default();
    let target = Runtime::new(Destination, MemoryStore::default());
    let node = |r: Transfer<'_>| {
        let (_, delivery) = r.keys().unwrap();
        let status = Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/transfer-worker.mjs"
            ))
            .arg(&path)
            .args([r.idempotency_key, r.receipt, &delivery])
            .status()
            .unwrap();
        assert!(status.success());
    };
    let other = Transfer {
        idempotency_key: "node",
        ..req
    };
    node(other);
    assert_eq!(
        other.run(&source, &target, &host, &mut ledger),
        Outcome::Completed
    );
    assert_eq!(host.writes.get(), 0);
    assert_eq!(
        req.run(&source, &target, &host, &mut ledger),
        Outcome::Completed
    );
    node(req);
    assert_eq!(host.writes.get(), 1);
}
