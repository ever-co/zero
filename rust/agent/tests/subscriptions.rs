#![cfg(feature = "subscriptions")]
use ever_zero_agent::{
    records::MemoryRecords,
    subscriptions::{Action, Registration, State},
};
use serde_json::Value;

fn cases() -> Value {
    serde_json::from_str(include_str!(
        "../../../docs/specs/065-api-connections/registrations-v1.json"
    ))
    .unwrap()
}

fn saved(input: &Value) -> Registration<'_> {
    let get = |key: &str| input[key].as_str().unwrap();
    Registration {
        application: get("application"),
        tenant: get("tenant"),
        principal: Some(get("principal")),
        name: get("name"),
        account: get("account"),
        generation: get("generation"),
        source: get("source"),
        subscription: get("subscription"),
        topic: get("topic"),
        consumer: get("consumer"),
        binding: get("binding"),
        expires_at: input["expiresAt"].as_u64().unwrap(),
    }
}

#[test]
fn shared_recovery_trace() {
    let mut store = MemoryRecords::default();
    let cases = cases();
    let mut first = String::new();
    let mut version = String::new();
    for row in cases["steps"].as_array().unwrap() {
        let step = row[0].as_str().unwrap();
        let mut registration = saved(&cases["saved"]);
        let action = match step {
            "activate" => Action::Activate(registration.subscription),
            "wrong" => Action::Activate("other"),
            "pause" => Action::Pause,
            "stop" => Action::Stop,
            "stale" => Action::Resume(&first),
            "resume" => Action::Resume(&version),
            "redirect" => {
                registration.consumer = "other";
                Action::Inspect
            }
            "rebind" => {
                registration.binding = "other";
                Action::Inspect
            }
            "inspect" | "expire" | "revoke" => Action::Inspect,
            _ => panic!("unknown step"),
        };
        let state = registration.apply(
            &mut store,
            action,
            |_, _| step != "revoke",
            || {
                if step == "expire" {
                    registration.expires_at
                } else {
                    100
                }
            },
        );
        let name = match state {
            State::Paused(v) => {
                if step == "pause" {
                    if first.is_empty() {
                        first.clone_from(&v);
                    }
                    version = v;
                }
                "paused".to_owned()
            }
            _ => format!("{state:?}").to_lowercase(),
        };
        assert_eq!(name, row[1], "{step}");
    }
    assert_ne!(first, version);
}

#[test]
fn fence_before_activation_and_deny_other_owners() {
    let cases = cases();
    let mut registration = saved(&cases["saved"]);
    let mut store = MemoryRecords::default();
    let activate = Action::Activate(registration.subscription);
    assert_eq!(
        registration.apply(&mut store, Action::Stop, |_, _| true, || 1),
        State::Stopped
    );
    assert_eq!(
        registration.apply(&mut store, activate, |_, _| true, || 1),
        State::Stopped
    );
    registration.principal = None;
    assert_eq!(
        registration.apply(&mut store, activate, |_, _| true, || 1),
        State::Conflict
    );
    registration.name = "incorrect";
    assert_eq!(
        registration.apply(&mut store, activate, |_, _| panic!("invalid"), || 1),
        State::Denied
    );
}

#[cfg(feature = "sqlite")]
#[test]
#[ignore = "requires Node and built native runtime and API account packages"]
fn exchange_registration() {
    use ever_zero_agent::records::SqliteRecords;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("records");
    let mut records =
        SqliteRecords::new(rusqlite::Connection::open(&file).unwrap(), "desk").unwrap();
    let cases = cases();
    let registration = saved(&cases["saved"]);
    let node = |action: &str, version: &str| {
        let output = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../packages/plugins/api-accounts/test/registration-worker.mjs"
            ))
            .arg(&file)
            .args([action, version])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    node("activate", "");
    let mut apply = |action| registration.apply(&mut records, action, |_, _| true, || 1);
    assert_eq!(apply(Action::Inspect), State::Active);
    let State::Paused(version) = apply(Action::Pause) else {
        panic!("expected paused")
    };
    node("resume", &version);
    assert_eq!(apply(Action::Inspect), State::Active);
    assert_eq!(apply(Action::Stop), State::Stopped);
    node("retry", "");
}
