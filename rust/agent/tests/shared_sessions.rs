//! FR-024. Each host reads, changes and recovers the other host's real database rows.
#![cfg(feature = "sqlite")]

use ever_zero_agent::{
    AgentProvider, Answer, Choice, Error, FileInput, GenerationFailed, InputKind, InputRequest,
    Interaction, InteractionContext, InteractionPolicy, ProgressStatus, Runtime, Scope,
    SqliteStore, Status, Turn,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Deserialize)]
struct Fixture {
    application: String,
    tenant: String,
    principal: String,
    session: String,
    policy: String,
    message: String,
    question: String,
    choice: String,
    label: String,
    answer: String,
    file: String,
    evidence: String,
    preview: String,
    opening: String,
    amendment: String,
}

fn fixture() -> Fixture {
    serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/shared-sessions-v1.json"
    ))
    .unwrap()
}

fn owner() -> Scope {
    let f = fixture();
    Scope::new(&f.application, &f.tenant, &f.principal).unwrap()
}

fn node(file: &Path, mode: &str) -> Command {
    let mut cmd = Command::new("node");
    cmd.current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
        .args([
            "--import",
            "tsx",
            "packages/plugins/runtime-native/test/shared-worker.mjs",
            mode,
        ])
        .arg(file);
    cmd
}

fn worker(file: &Path, mode: &str, receipt: &str, value: &str) -> String {
    let result = node(file, mode).args([receipt, value]).output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout).unwrap()
}

struct Gate(bool);
impl InteractionPolicy for Gate {
    fn request(&self, _: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        let f = fixture();
        Ok(Some(InputRequest {
            prompt: f.question,
            kind: InputKind::Question {
                choices: vec![Choice {
                    id: f.choice,
                    label: f.label,
                }],
            },
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
    fn verify_prerequisite(&self, _: &InteractionContext<'_>, _: &Interaction) -> bool {
        self.0
    }
}

struct Agent<'a>(&'a AtomicUsize);
impl AgentProvider for Agent<'_> {
    fn accepts_files(&self) -> bool {
        true
    }
    fn enforces_token_limit(&self) -> bool {
        true
    }
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        self.0.fetch_add(1, Ordering::SeqCst);
        let f = fixture();
        if turn.message == "budget" {
            assert_eq!(turn.history.len(), 1);
            assert_eq!(turn.history[0].reply.text.as_ref(), Some(&f.answer));
            assert_eq!(turn.continuation.unwrap().max_tokens, Some(25));
        } else {
            assert_eq!(turn.message, "sign-in");
        }
        Ok(f.answer)
    }
}

#[test]
#[ignore = "requires Node, tsx and the installed native runtime workspace"]
fn two_way_continuations_preserve_receipts_and_evidence() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("shared.db");
    let f = fixture();
    let calls = AtomicUsize::new(0);
    let bind = |grant| {
        Runtime::new(Agent(&calls), SqliteStore::open_shared(&file).unwrap())
            .with_interactions(&f.policy, 120_000, Gate(grant))
            .unwrap()
    };
    let runtime = bind(true);
    let user = owner();
    let s = &f.session;
    runtime.open(&user, s).unwrap();
    let evidence = format!("\u{feff}{}", f.evidence);
    let ask = || {
        runtime.send_files(
            &user,
            s,
            &f.message,
            "with-file",
            &[FileInput {
                filename: &f.file,
                media_type: "text/plain",
                data: evidence.as_bytes(),
            }],
            |_| true,
        )
    };
    let first = ask().unwrap();
    assert_eq!(first.status, Status::AwaitingInput);
    let id = runtime.pending(&user, s).unwrap().unwrap().id;
    let more = worker(&file, "continue", &first.receipt, "");
    let finished = ask().unwrap();
    assert_eq!(finished.receipt, first.receipt);
    assert_eq!(finished.text.as_ref(), Some(&f.answer));
    assert_eq!(
        runtime.recover(&user, s, &first.receipt).unwrap(),
        Some(finished)
    );
    assert_eq!(
        runtime.respond(&user, s, &id, Answer::Option(&f.choice)),
        Err(Error::Stale)
    );
    let pending = runtime.pending(&user, s).unwrap().unwrap();
    assert_eq!(pending.receipt, more);
    assert_eq!(
        bind(false).respond(&user, s, &pending.id, Answer::Option("continue")),
        Err(Error::Rejected)
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    let budget = runtime
        .respond(&user, s, &pending.id, Answer::Option("continue"))
        .unwrap();
    assert_eq!(budget.receipt, more);
    assert_eq!(budget.text, Some(f.answer));
    worker(
        &file,
        "replay",
        &more,
        &json!([pending.id, "continue"]).to_string(),
    );
    let cleared = runtime.inspect(&user, s).unwrap();
    assert!(cleared.turns.is_empty());
    assert_eq!(cleared.cursor, 2);
    assert_eq!(ask(), Err(Error::Conflict));
    assert_eq!(runtime.recover(&user, s, &more).unwrap(), None);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    runtime.close(&user, s).unwrap();
    worker(&file, "closed", "", "");
}

#[test]
#[ignore = "requires Node, tsx and the installed native runtime workspace"]
fn type_script_approval_requires_live_local_verification() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("login.db");
    let input: Value = serde_json::from_str(&worker(&file, "start", "", "")).unwrap();
    let id = input["id"].as_str().unwrap();
    let receipt = input["receipt"].as_str().unwrap();
    let f = fixture();
    let calls = AtomicUsize::new(0);
    let serve = |version: &str, granted| {
        Runtime::new(Agent(&calls), SqliteStore::open_shared(&file).unwrap())
            .with_interactions(version, 120_000, Gate(granted))
            .unwrap()
    };
    let answer = |version: &str, granted| {
        serve(version, granted).respond(&owner(), &f.session, id, Answer::Option("continue"))
    };
    assert_eq!(answer("changed", true), Err(Error::Stale));
    assert_eq!(answer(&f.policy, false), Err(Error::Rejected));
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    let reply = answer(&f.policy, true).unwrap();
    assert_eq!(reply.receipt, receipt);
    assert_eq!(answer(&f.policy, true).unwrap(), reply);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    worker(
        &file,
        "replay",
        receipt,
        &json!([id, "continue"]).to_string(),
    );
    assert_eq!(
        serve(&f.policy, true).send(&owner(), &f.session, "sign-in", "login"),
        Err(Error::Conflict)
    );
}

struct Paused<'a>(&'a Path);
impl AgentProvider for Paused<'_> {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        panic!("unexpected send")
    }
    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        publish: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let f = fixture();
        publish(&f.preview)?;
        let host = Runtime::new(
            |_: Turn<'_>| panic!("read caused inference"),
            SqliteStore::open_shared(self.0).unwrap(),
        );
        let state = host
            .progress(&owner(), &f.session, turn.receipt, None)
            .unwrap()
            .unwrap();
        worker(self.0, "interrupt", turn.receipt, &state.cursor);
        assert!(publish("late").is_err());
        Ok("late answer".into())
    }
}

#[test]
#[ignore = "requires Node, tsx and the installed native runtime workspace"]
fn cancelled_after_rust_preview() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("active.db");
    let host = Runtime::new(Paused(&file), SqliteStore::open_shared(&file).unwrap());
    let s = fixture().session;
    host.open(&owner(), &s).unwrap();
    assert_eq!(
        host.send(&owner(), &s, "ask", "once"),
        Err(Error::Concurrent)
    );
    let result = host.send(&owner(), &s, "ask", "once").unwrap();
    assert_eq!(result.status, Status::Cancelled);
    assert!(
        host.recover(&owner(), &s, &result.receipt)
            .unwrap()
            .is_none()
    );
}

#[test]
#[ignore = "requires Node, tsx and the installed native runtime workspace"]
fn another_language_can_interrupt_or_steer_the_original_worker() {
    let f = fixture();
    for mode in ["preview", "draft"] {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("active.db");
        let mut child = node(&file, mode)
            .stdout(Stdio::piped())
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut receipt = String::new();
        stdout.read_line(&mut receipt).unwrap();
        let receipt = receipt.trim();
        assert!(!receipt.is_empty());
        let host = Runtime::new(
            |_: Turn<'_>| panic!("duplicate inference"),
            SqliteStore::open_shared(&file).unwrap(),
        )
        .with_steering(&f.policy, |_| true)
        .unwrap();
        let s = &f.session;
        let view = host.view(&owner(), s).unwrap();
        let current = view.by_receipt(receipt).unwrap();
        assert_eq!(current.status, ProgressStatus::Running);
        assert_eq!(
            host.send(&owner(), s, &f.opening, "first"),
            Err(Error::Busy)
        );
        let edit = if mode == "preview" {
            assert_eq!(current.preview.as_ref(), Some(&f.preview));
            assert_eq!(current.tool_calls, Some(1));
            host.cancel(&owner(), s, receipt).unwrap();
            None
        } else {
            assert!(current.can_steer);
            Some(
                host.steer(&owner(), s, receipt, &f.amendment, "edit")
                    .unwrap(),
            )
        };
        child.stdin.take().unwrap().write_all(b"resume\n").unwrap();
        assert!(child.wait().unwrap().success());
        let reply = host.send(&owner(), s, &f.opening, "first").unwrap();
        if let Some(id) = edit {
            assert_eq!(reply.text.as_ref(), Some(&f.answer));
            assert_eq!(
                host.recover(&owner(), s, &id).unwrap().unwrap().text,
                reply.text
            );
            assert_eq!(
                host.delivery_receipts(&owner(), s, receipt).unwrap(),
                [receipt, &id]
            );
        } else {
            assert_eq!(reply.status, Status::Cancelled);
            assert!(
                host.view(&owner(), s)
                    .unwrap()
                    .by_receipt(receipt)
                    .unwrap()
                    .tool_calls
                    .is_none()
            );
        }
    }
}

#[test]
#[ignore = "requires Node, tsx and the installed native runtime workspace"]
fn writer_loss_never_restarts_admitted_work() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("lost.db");
    let id = worker(&file, "lost", "", "");
    let f = fixture();
    let s = &f.session;
    let host = Runtime::new(
        |_: Turn<'_>| panic!("uncertain effect repeated"),
        SqliteStore::open_shared(&file).unwrap(),
    );
    use ever_zero_agent::{ReceiptCheck, compare_receipts};
    let prior = host.view(&owner(), s).unwrap();
    let turn = host.operation_view(&owner(), s, "first").unwrap().unwrap();
    assert_eq!(turn.turn_id, id);
    assert_eq!(turn.status, ProgressStatus::Running);
    assert_eq!(turn.preview.as_ref(), Some(&f.preview));
    assert_eq!(
        host.send(&owner(), s, &f.opening, "first"),
        Err(Error::Busy)
    );
    assert!(host.recover(&owner(), s, &id).unwrap().is_none());
    assert_eq!(host.cancel(&owner(), s, "other"), Err(Error::Stale));
    host.cancel(&owner(), s, &id).unwrap();
    let after = host.view(&owner(), s).unwrap();
    assert_eq!(
        compare_receipts(&prior, &after, &[&id]),
        vec![ReceiptCheck::Settled]
    );
    let settled = host.send(&owner(), s, &f.opening, "first").unwrap();
    assert_eq!(settled.status, Status::Cancelled);
    assert_eq!(settled.receipt, id);
}

#[test]
fn rejects_future_encodings_duplicate_receipts_and_expiry() {
    use rusqlite::Connection;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("future.db");
    let f = fixture();
    let s = &f.session;
    let host = Runtime::new(
        |_: Turn<'_>| Ok("OK".into()),
        SqliteStore::open_shared(&file).unwrap(),
    );
    host.open(&owner(), s).unwrap();
    assert_eq!(host.send(&owner(), s, "\u{feff}", "a"), Err(Error::Invalid));
    host.send(&owner(), s, "first", "a").unwrap();
    host.send(&owner(), s, "second", "b").unwrap();
    let db = Connection::open(&file).unwrap();
    let read = || {
        db.query_row(
            "SELECT record FROM ever_zero_agent_sessions_v1",
            [],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .unwrap()
    };
    let write = |bytes: &[u8]| {
        db.execute("UPDATE ever_zero_agent_sessions_v1 SET record=?1", [bytes])
            .unwrap();
    };
    let original = String::from_utf8(read()).unwrap();
    let record: Value = serde_json::from_str(&original).unwrap();
    let first = &record["turns"][0]["receipt"];
    let second = &record["turns"][1]["receipt"];
    for invalid in [
        original.replacen('{', "{\"future\":true,", 1),
        original.replacen('{', "{\"revision\":5,", 1),
        original.replace(&second.to_string(), &first.to_string()),
        original.replace("\"Completed\":\"OK\"", "\"Completed\":\"\""),
        original.replace("\"Completed\":\"OK\"", "\"Completed\":\"\u{feff}\""),
        original.replacen("\"ended\":false", "\"ended\":true", 1),
    ] {
        assert_ne!(original, invalid);
        write(invalid.as_bytes());
        assert_eq!(host.inspect(&owner(), s), Err(Error::Storage));
        assert_eq!(host.send(&owner(), s, "first", "a"), Err(Error::Storage));
        assert_eq!(read(), invalid.as_bytes());
    }
    let expired = original.replace("\"turns\":", "\"expires_at_ms\":1,\"turns\":");
    write(expired.as_bytes());
    assert_eq!(host.inspect(&owner(), s), Err(Error::Unavailable));
    assert_eq!(host.open(&owner(), s), Err(Error::Exists));
    assert_eq!(read(), expired.as_bytes());
}

#[test]
fn stored_question_cannot_substitute_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("evidence.db");
    let f = fixture();
    let calls = AtomicUsize::new(0);
    let host = Runtime::new(Agent(&calls), SqliteStore::open_shared(&file).unwrap())
        .with_interactions(&f.policy, 60_000, Gate(true))
        .unwrap();
    host.open(&owner(), &f.session).unwrap();
    host.send_files(
        &owner(),
        &f.session,
        &f.message,
        "file",
        &[FileInput {
            filename: &f.file,
            media_type: "text/plain",
            data: f.evidence.as_bytes(),
        }],
        |_| true,
    )
    .unwrap();
    let interaction = host.pending(&owner(), &f.session).unwrap().unwrap();
    let db = rusqlite::Connection::open(&file).unwrap();
    let raw: Vec<u8> = db
        .query_row(
            "SELECT record FROM ever_zero_agent_sessions_v1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let modified = String::from_utf8(raw).unwrap().replace("09:00", "10:00");
    db.execute(
        "UPDATE ever_zero_agent_sessions_v1 SET record=?1",
        [modified.as_bytes()],
    )
    .unwrap();
    assert_eq!(
        host.respond(
            &owner(),
            &f.session,
            &interaction.id,
            Answer::Option(&f.choice)
        ),
        Err(Error::Storage)
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
}
