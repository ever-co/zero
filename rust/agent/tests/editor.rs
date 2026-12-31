//! 068 FR-006. Real, full-duplex local editor pipes. No account or SDK required.
#![cfg(feature = "editor")]
use ever_zero_agent::{
    MemoryStore, Runtime, Scope, Turn,
    editor::{Access, Editor},
};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write, pipe};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
    mpsc,
};
use std::time::Duration;

fn workspace() -> &'static str {
    env!("CARGO_MANIFEST_DIR")
}
fn owner() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}
fn init() -> Value {
    json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":1}})
}
fn new(id: u32) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":"session/new","params":{"cwd":workspace(),"mcpServers":[]}})
}
fn prompt(id: u32, session: &Value, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":"session/prompt","params":{
        "sessionId":session,"prompt":[{"type":"text","text":message}]}})
}
fn attach(id: u32, session: &Value, mode: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":mode,"params":{
        "sessionId":session,"cwd":workspace(),"mcpServers":[]}})
}

struct Client {
    requests: std::io::PipeWriter,
    replies: mpsc::Receiver<Value>,
}
impl Client {
    fn send(&mut self, message: &Value) {
        writeln!(self.requests, "{message}").unwrap();
    }
    fn next(&self) -> Value {
        self.replies
            .recv_timeout(Duration::from_secs(8))
            .expect("protocol reply")
    }
    fn ask(&mut self, message: Value) -> Value {
        self.send(&message);
        let reply = self.next();
        assert_eq!(reply["id"], message["id"]);
        reply
    }
    fn open(&mut self, n: u32) -> Value {
        let reply = self.ask(new(n));
        let id = &reply["result"]["sessionId"];
        assert!(id.is_string(), "{reply}");
        id.clone()
    }
}

fn exercise<P: ever_zero_agent::AgentProvider>(
    editor: &Editor<'_, P, MemoryStore>,
    run: impl FnOnce(Client),
) {
    let (input, requests) = pipe().unwrap();
    let (responses, output) = pipe().unwrap();
    let (notify, replies) = mpsc::channel();
    std::thread::scope(|s| {
        s.spawn(move || editor.serve(BufReader::new(input), output).unwrap());
        s.spawn(move || {
            for line in BufReader::new(responses).lines() {
                let value = serde_json::from_str(&line.unwrap()).unwrap();
                if notify.send(value).is_err() {
                    break;
                }
            }
        });
        run(Client { requests, replies });
    });
}

#[test]
fn separates_parallel_sessions_and_fences_only_the_interrupted_delivery() {
    let (started, entered) = mpsc::channel();
    let (release, wait) = mpsc::channel();
    let wait = Mutex::new(wait);
    let agent = Runtime::new(
        |turn: Turn<'_>| {
            if turn.message == "slow" {
                started.send(()).unwrap();
                wait.lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(8))
                    .unwrap();
                return Ok("must not be published".into());
            }
            Ok("fast".into())
        },
        MemoryStore::default(),
    );
    let editor = Editor {
        runtime: &agent,
        scope: &owner(),
        workspace: workspace(),
        authorize: &|_, _| true,
    };
    exercise(&editor, |mut client| {
        client.ask(init());
        let a = client.open(1);
        let b = client.open(2);
        client.send(&prompt(3, &a, "slow"));
        entered.recv_timeout(Duration::from_secs(8)).unwrap();
        assert!(client.ask(prompt(4, &a, "overlap"))["error"].is_object());
        client.send(&prompt(5, &b, "fast"));
        let update = client.next();
        assert_eq!(update["params"]["sessionId"], b);
        assert_eq!(update["params"]["update"]["content"]["text"], "fast");
        assert_eq!(client.next()["result"]["stopReason"], "end_turn");
        client.send(&json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":a}}));
        // A subsequent synchronous request proves cancellation reached the host.
        client.ask(attach(6, &b, "session/close"));
        release.send(()).unwrap();
        let reply = client.next();
        assert_eq!(reply["id"], 3);
        assert_eq!(reply["result"]["stopReason"], "cancelled");
        client.ask(attach(7, &a, "session/close"));
        assert_eq!(
            client.ask(attach(8, &a, "session/resume"))["result"],
            json!({})
        );
    });
}

#[test]
fn rechecks_grants_for_text_and_each_history_notification() {
    let allow = AtomicBool::new(true);
    let replay = std::sync::atomic::AtomicUsize::new(0);
    let grant = |_: &str, action: Access| match action {
        Access::Prompt => allow.load(Ordering::Acquire),
        Access::Load => replay.fetch_add(1, Ordering::Relaxed) < 2,
        _ => true,
    };
    let agent = Runtime::new(
        |_: Turn<'_>| {
            allow.store(false, Ordering::Release);
            Ok("private".into())
        },
        MemoryStore::default(),
    );
    let editor = Editor {
        runtime: &agent,
        scope: &owner(),
        workspace: workspace(),
        authorize: &grant,
    };
    exercise(&editor, |mut client| {
        client.ask(init());
        let id = client.open(1);
        let denied = client.ask(prompt(2, &id, "hello"));
        assert!(denied["error"].is_object());
        assert!(!denied.to_string().contains("private"));
        client.ask(attach(3, &id, "session/close"));
        client.send(&attach(4, &id, "session/load"));
        assert_eq!(
            client.next()["params"]["update"]["content"]["text"],
            "hello"
        );
        assert!(client.next()["error"].is_object());
        assert_eq!(
            client.ask(attach(5, &id, "session/resume"))["result"],
            json!({})
        );
    });
}

#[test]
fn negotiation_limits_and_bad_frames_do_not_publish_or_create_other_threads() {
    let agent = Runtime::new(
        |_: Turn<'_>| panic!("unexpected generation"),
        MemoryStore::default(),
    );
    let editor = Editor {
        runtime: &agent,
        scope: &owner(),
        workspace: workspace(),
        authorize: &|_, _| true,
    };
    exercise(&editor, |mut client| {
        assert!(client.ask(new(1))["error"].is_object());
        writeln!(client.requests, "invalid").unwrap();
        assert_eq!(client.next()["error"]["code"], -32700);
        let mut wrong = init();
        wrong["params"]["protocolVersion"] = json!(2);
        assert!(client.ask(wrong)["error"].is_object());
        assert_eq!(
            client.ask(init())["result"]["agentCapabilities"]["loadSession"],
            true
        );
        assert!(client.ask(init())["error"].is_object());
        for (key, value) in [
            ("cwd", json!("foreign")),
            ("mcpServers", json!([{}])),
            ("additionalDirectories", json!([workspace()])),
            ("configOptions", json!([{}])),
            ("systemPrompt", json!({})),
        ] {
            let mut bad = new(8);
            bad["params"][key] = value;
            assert!(client.ask(bad)["error"].is_object());
        }
        let id = client.open(10);
        let mut image = prompt(11, &id, "image");
        image["params"]["prompt"][0]["type"] = json!("image");
        assert!(client.ask(image)["error"].is_object());
        assert!(client.ask(prompt(12, &id, &"é".repeat(4097)))["error"].is_object());
        for n in 13..28 {
            client.open(n);
        }
        assert!(client.ask(new(28))["error"].is_object());
        assert_eq!(
            client.ask(attach(29, &id, "session/close"))["result"],
            json!({})
        );
        assert_eq!(
            client.ask(attach(30, &id, "session/close"))["result"],
            json!({})
        );
        assert!(
            client.ask(attach(
                31,
                &json!("not-an-editor-session"),
                "session/resume"
            ))["error"]
                .is_object()
        );
        client.open(32);
    });
    let large = vec![b' '; 65537];
    assert!(editor.serve(large.as_slice(), Vec::new()).is_err());
    assert!(editor.serve(b"{}".as_slice(), Vec::new()).is_err());
}
