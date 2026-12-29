//! 065 FR-007/008. Test the approval and account grant independently of transport.
#![cfg(feature = "sqlite")]

use ever_zero_web::changes::{Approval, Change, Credential, Host, Intent, Mode, Outcome, Scalar};
use ever_zero_web::ledger::{Limits, SqliteActionLedger};
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::process::Command;

fn change(key: &str) -> Change<'_> {
    Change {
        application: "desk",
        tenant: "north",
        principal: "Mélanie",
        request_key: key,
        operation: "addLabel",
        target: "https://api.example.org/labels?page=0",
        fields: BTreeMap::from([
            ("region", Scalar::Text("north")),
            ("label", Scalar::Text("Sentier \"Bleu\" ☀")),
            ("notify", Scalar::Boolean(false)),
            ("count", Scalar::Integer(-3)),
        ]),
        mode: Mode::Caller,
        credential_name: "API",
        account: "org",
        generation: "grant-1",
    }
}

#[derive(Default)]
struct App {
    approval: RefCell<String>,
    revoked: Cell<bool>,
    resolved: Cell<usize>,
    writes: Cell<usize>,
    failure: Cell<&'static str>,
}

impl App {
    fn approve(&self, req: &Change<'_>) {
        self.approval.replace(req.review(self).unwrap().digest);
    }
}

impl Host for App {
    type Access = ();
    fn authorized(&self, intent: &Intent<'_>) -> bool {
        !self.revoked.get()
            && intent.change.principal == "Mélanie"
            && intent.change.target == "https://api.example.org/labels?page=0"
            && intent.change.operation == "addLabel"
    }
    fn confirmation(&self, _intent: &Intent<'_>) -> Option<Approval> {
        Some(Approval {
            digest: self.approval.borrow().clone(),
            expires_at_ms: if self.failure.get() == "expired" {
                0
            } else {
                u64::MAX
            },
        })
    }
    fn resolve(&self, _intent: &Intent<'_>) -> Option<Credential<()>> {
        self.resolved.set(self.resolved.get() + 1);
        if self.failure.get() == "revoked" {
            self.revoked.set(true);
        }
        Some(Credential {
            account: "org".into(),
            generation: if self.failure.get() == "changed" {
                "grant-2"
            } else {
                "grant-1"
            }
            .into(),
            value: (),
        })
    }
    fn post(&self, intent: &Intent<'_>, (): ()) -> Option<u16> {
        assert_eq!(intent.digest, *self.approval.borrow());
        self.writes.set(self.writes.get() + 1);
        match self.failure.get() {
            "redirect" => Some(307),
            "lost" => None,
            "revoked-after" => {
                self.revoked.set(true);
                Some(200)
            }
            _ => Some(202),
        }
    }
}

#[test]
fn preview_requires_policy_and_exact_approval() {
    let dir = tempfile::tempdir().unwrap();
    let mut store =
        SqliteActionLedger::open(dir.path().join("receipts"), Limits::default()).unwrap();
    let host = App::default();
    let mut req = change("one");
    host.approve(&req);
    assert_eq!(host.resolved.get(), 0);
    req.fields.insert("label", Scalar::Text("another"));
    assert_eq!(req.execute(&host, &mut store), Outcome::Denied);
    assert_eq!(host.resolved.get(), 0);
    req.fields.insert("count", Scalar::Integer(i64::MAX));
    assert!(req.review(&host).is_none());
    req.fields.insert("count", Scalar::Integer(-3));
    req.principal = "other";
    assert!(req.review(&host).is_none());
    assert_eq!(host.writes.get(), 0);
}

#[test]
fn rechecks_before_and_after_the_effect() {
    let dir = tempfile::tempdir().unwrap();
    let mut store =
        SqliteActionLedger::open(dir.path().join("receipts"), Limits::default()).unwrap();
    for failure in [
        "expired",
        "changed",
        "revoked",
        "lost",
        "redirect",
        "revoked-after",
    ] {
        let host = App::default();
        host.failure.set(failure);
        let req = change(failure);
        host.approve(&req);
        let expected = match failure {
            "expired" | "revoked" | "revoked-after" => Outcome::Denied,
            _ => Outcome::Indeterminate,
        };
        assert_eq!(req.execute(&host, &mut store), expected);
        assert_eq!(req.execute(&host, &mut store), expected);
        assert_eq!(
            host.writes.get(),
            usize::from(matches!(failure, "lost" | "redirect" | "revoked-after"))
        );
    }
}

#[test]
fn conflicting_approvals_do_not_replace_a_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let mut store =
        SqliteActionLedger::open(dir.path().join("receipts"), Limits::default()).unwrap();
    let host = App::default();
    let mut req = change("one");
    host.approve(&req);
    assert_eq!(req.execute(&host, &mut store), Outcome::Accepted);
    req.fields.insert("notify", Scalar::Boolean(true));
    host.approve(&req);
    assert_eq!(req.execute(&host, &mut store), Outcome::Conflict);
    assert_eq!(host.writes.get(), 1);
}

#[test]
#[ignore = "requires Node and built REST and runtime packages"]
fn exchange_approved_writes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("receipts");
    let mut store = SqliteActionLedger::open(&file, Limits::default()).unwrap();
    let host = App::default();
    let node = |req: &Change<'_>| {
        let status = Command::new("node")
            .args(["--import", "tsx"])
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/change-worker.mjs"
            ))
            .arg(&file)
            .args([req.request_key, &req.review(&host).unwrap().digest])
            .status()
            .unwrap();
        assert!(status.success());
    };
    let first = change("node");
    host.approve(&first);
    node(&first);
    assert_eq!(first.execute(&host, &mut store), Outcome::Accepted);
    assert_eq!(host.writes.get(), 0);
    let second = change("rust");
    host.approve(&second);
    assert_eq!(second.execute(&host, &mut store), Outcome::Accepted);
    node(&second);
    assert_eq!(host.writes.get(), 1);
}
