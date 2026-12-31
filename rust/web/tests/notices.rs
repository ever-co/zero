#![cfg(feature = "notices")]

use ever_zero_web::notices::{
    Effect, Installation, NoticeGrant, NoticeHost, NoticeLedger, Receipt, Status, Subject, deliver,
};
use serde_json::Value;

fn cases() -> Value {
    serde_json::from_str(include_str!(
        "../../../docs/specs/066-conversation-channels/notices-v1.json"
    ))
    .unwrap()
}

fn subject(v: &Value) -> Subject<'_> {
    Subject {
        application: v["application"].as_str().unwrap(),
        tenant: v["tenant"].as_str().unwrap(),
        principal: v["principal"].as_str().unwrap(),
        occurrence: v["occurrence"].as_str().unwrap(),
        subscription: v["subscription"].as_str().unwrap(),
    }
}

fn grant(v: &Value) -> NoticeGrant {
    assert_eq!(v["mode"], "notify");
    NoticeGrant {
        binding: v["binding"].as_str().unwrap().into(),
        channel: v["channel"].as_str().unwrap().into(),
        audience: v["audience"].as_str().unwrap().into(),
        room: v["room"].as_str().unwrap().into(),
        thread: v["thread"].as_str().unwrap().into(),
        expires_at: v["expiresAt"].as_u64().unwrap(),
    }
}

struct Host<'a> {
    scenario: &'a str,
    grant: NoticeGrant,
    time: u64,
    checks: usize,
    posts: Vec<String>,
}

impl<'a> Host<'a> {
    fn new(scenario: &'a str, value: &Value) -> Self {
        Self {
            scenario,
            grant: grant(value),
            time: 100,
            checks: 0,
            posts: vec![],
        }
    }
}

impl NoticeHost for Host<'_> {
    fn now(&self) -> u64 {
        self.time
    }

    fn authorize(&mut self, _: Subject<'_>) -> Option<NoticeGrant> {
        self.checks += 1;
        let mut grant = self.grant.clone();
        if self.checks >= 2 {
            match self.scenario {
                "revoked" => return None,
                "rebind" => grant.binding = "v2".into(),
                "redirect" => grant.thread = "new".into(),
                _ => {}
            }
        }
        Some(grant)
    }

    fn active(&mut self) -> bool {
        if self.scenario == "late" {
            self.time = self.grant.expires_at;
        }
        self.scenario != "lease-lost"
    }

    fn post(&mut self, grant: &NoticeGrant, _: &str, operation: &str) -> Effect {
        assert_eq!(grant.thread, self.grant.thread);
        self.posts.push(operation.to_owned());
        if self.scenario == "unconfirmed" {
            Effect::Indeterminate
        } else {
            Effect::Posted
        }
    }
}

struct SingleAttempt;
impl NoticeLedger for SingleAttempt {
    fn record(&mut self, _: &Receipt, send: impl FnOnce() -> Effect) -> Status {
        send().into()
    }
}

fn installation() -> Installation<'static> {
    Installation {
        channel: "local",
        audience: "library",
    }
}

#[test]
fn shared_cases() {
    let fixtures = cases();
    for case in fixtures["cases"].as_array().unwrap() {
        let merge = |key: &str| {
            let mut value = fixtures[key].clone();
            value
                .as_object_mut()
                .unwrap()
                .extend(case[key].as_object().unwrap().clone());
            value
        };
        let request = merge("request");
        let text = request["text"].as_str().unwrap();
        let name = case["name"].as_str().unwrap();
        let mut host = Host::new(name, &merge("grant"));
        let status = deliver(
            installation(),
            &mut SingleAttempt,
            &mut host,
            subject(&request),
            text,
        );
        assert_eq!(
            format!("{status:?}").to_lowercase(),
            case["status"],
            "{name}"
        );
        assert_eq!(
            host.posts.len(),
            usize::from(matches!(status, Status::Posted | Status::Indeterminate)),
            "{name}"
        );
    }
}

#[test]
fn byte_limits() {
    let fixtures = cases();
    let mut host = Host::new("regular", &fixtures["grant"]);
    let mut send = |text: &str| {
        deliver(
            installation(),
            &mut SingleAttempt,
            &mut host,
            subject(&fixtures["request"]),
            text,
        )
    };
    let text = "📚".repeat(1024);
    assert_eq!(send(&text), Status::Posted);
    assert_eq!(send(&(text + "a")), Status::Invalid);
    assert_eq!(host.posts.len(), 1);
}

#[cfg(feature = "sqlite")]
#[test]
#[ignore = "requires Node and built channel and runtime packages"]
fn exchange_notice_receipts() {
    use ever_zero_web::ledger::{Limits, SqliteActionLedger};
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("notices");
    let fixtures = cases();
    let request = &fixtures["request"];
    let text = request["text"].as_str().unwrap();
    let mut ledger = SqliteActionLedger::open(&file, Limits::default()).unwrap();
    for writer in ["node", "rust"] {
        let input = Subject {
            occurrence: writer,
            ..subject(request)
        };
        let mut host = Host::new("regular", &fixtures["grant"]);
        let receipt = Receipt::new(input, text, &host.grant);
        let node = || {
            let status = std::process::Command::new("node")
                .args(["--import", "tsx"])
                .arg(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/tests/notice-worker.mjs"
                ))
                .arg(&file)
                .args([writer, &receipt.operation])
                .status()
                .unwrap();
            assert!(status.success());
        };
        if writer == "node" {
            node();
        }
        assert_eq!(
            deliver(installation(), &mut ledger, &mut host, input, text),
            Status::Posted
        );
        assert_eq!(
            deliver(installation(), &mut ledger, &mut host, input, "changed"),
            Status::Conflict
        );
        if writer == "rust" {
            assert_eq!(host.posts, std::slice::from_ref(&receipt.operation));
        }
        host.scenario = "unconfirmed";
        let occurrence = format!("{writer}-unknown");
        let unknown = Subject {
            occurrence: &occurrence,
            ..input
        };
        assert_eq!(
            deliver(installation(), &mut ledger, &mut host, unknown, text),
            Status::Indeterminate
        );
        if writer == "rust" {
            node();
        }
        assert_eq!(host.posts.len(), if writer == "rust" { 2 } else { 0 });
        host.scenario = "revoked";
        assert_eq!(
            deliver(installation(), &mut ledger, &mut host, input, text),
            Status::Denied
        );
    }
}
