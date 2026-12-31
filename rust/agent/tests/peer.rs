#![cfg(feature = "task-peer")]

use ever_zero_agent::{
    Scope,
    peer::{Error, Host, Message, Operation, Options, Peer, Reference, Request, Result, State},
};
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::io::{Cursor, Read};

const URL: &str = "https://desk.example/remote";
const START: Operation<'_> = Operation::Start(Message {
    id: "hello",
    text: "Which room?",
});
fn row(id: &str, state: &str) -> Value {
    json!({"id":id,"contextId":"library","status":{"state":format!("TASK_STATE_{state}")},
        "history":["secret"],"artifacts":[{"artifactId":"page","parts":[{"text":"private"}]}]})
}

#[derive(Default)]
struct Desk {
    denied: Cell<bool>,
    hide: Cell<bool>,
    events: RefCell<Vec<Value>>,
    calls: RefCell<Vec<Value>>,
    substitute: Cell<bool>,
}

struct Split(Cursor<Vec<u8>>);
impl Read for Split {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = buf.len().min(1);
        self.0.read(&mut buf[..n])
    }
}
impl Host for Desk {
    fn authorized(&self, _: &str, _: &Scope, op: Operation<'_>) -> bool {
        !self.denied.get() && !(self.hide.get() && matches!(op,Operation::Get(r) if r.id=="two"))
    }
    fn post(&self, r: Request<'_>) -> Result<Box<dyn Read + '_>> {
        assert_eq!(r.endpoint, URL);
        let rpc: Value = serde_json::from_slice(r.body()?).unwrap();
        self.calls.borrow_mut().push(rpc.clone());
        let reply =
            |result: Value| json!({"jsonrpc":"2.0","id":rpc["id"],"result":result}).to_string();
        let data = if r.streaming {
            self.events
                .borrow()
                .iter()
                .map(|e| format!(": keep alive\r\ndata: {}\r\n\r\n", reply(e.clone())))
                .collect::<String>()
        } else {
            let payload = match rpc["method"].as_str().unwrap() {
                "ListTasks" => {
                    let next = rpc["params"].get("pageToken").is_some();
                    json!({"tasks":[row(if next {"one"} else {"two"},"COMPLETED")],"pageSize":1,"totalSize":2,
                        "nextPageToken":if next {""} else {"hidden-cursor"}})
                }
                "SendMessage" => {
                    let msg = &rpc["params"]["message"];
                    let follow = msg.get("contextId").is_some() && msg.get("taskId").is_none();
                    json!({"task":row(if follow && !self.substitute.get() {"two"} else {"one"},"COMPLETED")})
                }
                "CancelTask" => row("one", "CANCELED"),
                "GetTask" => row("one", "COMPLETED"),
                _ => panic!("unexpected request"),
            };
            reply(payload)
        };
        Ok(Box::new(Split(Cursor::new(data.into_bytes()))))
    }
}
fn peer<'a>(host: &'a Desk, scope: &'a Scope) -> Peer<'a> {
    let card = json!({"supportedInterfaces":[{"url":URL,"protocolBinding":"JSONRPC","protocolVersion":"1.0"}],
        "capabilities":{"streaming":true}});
    Peer::new(
        host,
        scope,
        URL,
        card.to_string().as_bytes(),
        Options {
            streaming: true,
            ..Default::default()
        },
    )
    .unwrap()
}
fn owner() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}

#[test]
fn restores_a_bound_handle_and_separates_answers_from_follow_ups() {
    let (desk, scope) = (Desk::default(), owner());
    let saved = peer(&desk, &scope).submit(START).unwrap().task;
    let r: Reference = serde_json::from_str(&serde_json::to_string(&saved).unwrap()).unwrap();
    let stranger = Scope::new("desk", "north", "other").unwrap();
    assert!(matches!(
        peer(&desk, &stranger).request(Operation::Get(&r)),
        Err(Error::Denied)
    ));
    assert_eq!(desk.calls.borrow().len(), 1);
    let p = peer(&desk, &scope);
    let reply = Message {
        id: "follow",
        text: "West",
    };
    let follow = p.request(Operation::Follow(&r, reply)).unwrap();
    assert_eq!(follow.task.id, "two");
    assert_eq!(
        p.request(Operation::Answer(&r, reply)).unwrap().task.id,
        "one"
    );
    assert_eq!(
        p.request(Operation::Cancel(&r)).unwrap().state,
        State::Cancelled
    );
    desk.substitute.set(true);
    assert!(matches!(
        p.request(Operation::Follow(&r, reply)),
        Err(Error::Invalid)
    ));
    let log = desk.calls.borrow();
    assert_eq!(log[0]["params"]["configuration"]["returnImmediately"], true);
    assert_eq!(log[1]["params"]["message"]["contextId"], "library");
    assert!(log[1]["params"]["message"].get("taskId").is_none());
    assert_eq!(log[2]["params"]["message"]["taskId"], "one");
}

#[test]
fn pages_through_task_states_with_per_row_policy() {
    let (desk, scope) = (Desk::default(), owner());
    let p = peer(&desk, &scope);
    let r = p.request(START).unwrap().task;
    desk.hide.set(true);
    assert!(matches!(p.list(&r, 1, None), Err(Error::Denied)));
    desk.hide.set(false);
    let page = p.list(&r, 1, Some(State::Completed)).unwrap();
    assert_eq!(page.tasks[0].0.id, "two");
    let last = p.next(page.next.unwrap()).unwrap();
    assert_eq!(last.tasks[0].0.id, "one");
    assert!(last.next.is_none());
    assert!(matches!(
        p.list(&r, 1, Some(State::Working)),
        Err(Error::Invalid)
    ));
    let log = desk.calls.borrow();
    assert_eq!(log[2]["params"]["includeArtifacts"], false);
    assert_eq!(log[3]["params"]["pageToken"], "hidden-cursor");
}

fn frame(text: &str, append: bool) -> Value {
    json!({"artifactUpdate":{"taskId":"one","contextId":"library","append":append,
        "artifact":{"artifactId":"answer","parts":[{"text":text}]}}})
}
fn status(state: &str) -> Value {
    json!({"statusUpdate":{"taskId":"one","contextId":"library","status":{"state":format!("TASK_STATE_{state}"),
        "message":{"parts":[{"text":"Which shelf?"}]}}}})
}
#[test]
fn separates_a_paused_message_from_an_open_subscription() {
    let (desk, scope) = (Desk::default(), owner());
    let p = peer(&desk, &scope);
    let first = json!({"task":row("one","WORKING")});
    // A working task may already have an artifact on a resumed stream.
    let mut initial = first.clone();
    initial["task"]["artifacts"] = json!([]);
    *desk.events.borrow_mut() = vec![
        initial,
        status("INPUT_REQUIRED"),
        frame("📘 ", false),
        frame("West", true),
        status("COMPLETED"),
    ];
    let waiting = p.stream(START, |_| true).unwrap();
    assert_eq!(waiting.state, State::Input);
    let mut states = Vec::new();
    let final_reply = p
        .stream(Operation::Get(&waiting.task), |view| {
            states.push(view.state);
            true
        })
        .unwrap();
    assert_eq!(states, [State::Working, State::Input, State::Completed]);
    assert_eq!(final_reply.text.as_deref(), Some("📘 West"));
    assert_eq!(desk.calls.borrow()[1]["method"], "SubscribeToTask");
    *desk.events.borrow_mut() = vec![first, status("COMPLETED")];
    assert_eq!(
        p.stream(START, |_| true).unwrap().text.as_deref(),
        Some("private")
    );
}

#[test]
fn rejects_partial_foreign_and_revoked_updates_without_repeating_the_send() {
    let (desk, scope) = (Desk::default(), owner());
    let p = peer(&desk, &scope);
    let first = json!({"task":row("one","WORKING")});
    let mut foreign = status("COMPLETED");
    foreign["statusUpdate"]["contextId"] = json!("other");
    for event in [foreign, first.clone(), frame("missing", true)] {
        *desk.events.borrow_mut() = vec![first.clone(), event];
        assert!(matches!(p.stream(START, |_| true), Err(Error::Invalid)));
    }
    *desk.events.borrow_mut() = vec![first.clone(), frame("partial", false)];
    assert!(matches!(p.stream(START, |_| true), Err(Error::Unavailable)));
    *desk.events.borrow_mut() = vec![first, frame("secret", false), status("FAILED")];
    assert!(p.stream(START, |_| true).unwrap().text.is_none());
    assert!(matches!(
        p.stream(START, |_| false),
        Err(Error::Interrupted)
    ));
    assert!(matches!(
        p.stream(START, |_| {
            desk.denied.set(true);
            true
        }),
        Err(Error::Denied)
    ));
    assert_eq!(desk.calls.borrow().len(), 7);
}
