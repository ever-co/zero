//! Protocol conformance fixture for the private loopback service. The parent
//! supplies the HTTP transport and owns the ephemeral credential.
use ever_zero_agent::{
    Scope,
    peer::{Error, Host, Message, Operation, Options, Peer, Reference, Request, Result, State},
};
use serde_json::{Value, json};
use std::io::{self, BufRead, Cursor, Read, Write};
use uuid::Uuid;

const URL: &str = "http://127.0.0.1:43117/desk/tasks";
struct Pipe;
fn line() -> Result<Value> {
    let mut data = Vec::new();
    io::stdin()
        .lock()
        .take(5_000_000)
        .read_until(b'\n', &mut data)
        .map_err(|_| Error::Unavailable)?;
    if data.last() != Some(&b'\n') {
        return Err(Error::Unavailable);
    }
    serde_json::from_slice(&data).map_err(|_| Error::Invalid)
}
fn write(item: Value) -> Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{item}")
        .and_then(|_| out.flush())
        .map_err(|_| Error::Unavailable)
}
impl Host for Pipe {
    fn authorized(&self, endpoint: &str, scope: &Scope, op: Operation<'_>) -> bool {
        endpoint == URL
            && scope.application() == "desk"
            && scope.tenant() == "local"
            && scope.principal() == "reader"
            && matches!(
                op,
                Operation::Start(_)
                    | Operation::Get(_)
                    | Operation::Follow(..)
                    | Operation::List(..)
            )
    }
    fn post(&self, r: Request<'_>) -> Result<Box<dyn Read + '_>> {
        let body: Value = serde_json::from_slice(r.body()?).map_err(|_| Error::Invalid)?;
        write(json!({"post":body,"streaming":r.streaming}))?;
        let data: Vec<u8> = serde_json::from_value(line()?).map_err(|_| Error::Invalid)?;
        if data.len() > r.max_response_bytes {
            return Err(Error::Invalid);
        }
        Ok(Box::new(Cursor::new(data)))
    }
}

fn main() -> Result<()> {
    let input = line()?;
    let card = input["card"].to_string();
    let task: Reference =
        serde_json::from_value(input["task"].clone()).map_err(|_| Error::Invalid)?;
    let owner = Scope::new("desk", "local", "reader").map_err(|_| Error::Invalid)?;
    let guest = Scope::new("desk", "local", "guest").map_err(|_| Error::Invalid)?;
    let opts = Options {
        loopback: true,
        streaming: true,
        ..Default::default()
    };
    let stranger = Peer::new(&Pipe, &guest, URL, card.as_bytes(), opts)?;
    assert!(matches!(
        stranger.request(Operation::Get(&task)),
        Err(Error::Denied)
    ));
    let peer = Peer::new(&Pipe, &owner, URL, card.as_bytes(), opts)?;
    let earlier = peer.request(Operation::Get(&task))?;
    assert_eq!(
        earlier.text.as_deref(),
        Some("The reading room opens at nine.")
    );
    let id = Uuid::new_v4().to_string();
    let follow = peer.request(Operation::Follow(
        &task,
        Message {
            id: &id,
            text: "When does the garden close?",
        },
    ))?;
    assert_eq!(follow.text.as_deref(), Some("The garden closes at sunset."));
    let page = peer.list(&task, 1, Some(State::Completed))?;
    assert!(page.tasks[0].0 == follow.task);
    let next = peer.next(page.next.ok_or(Error::Invalid)?)?;
    assert!(next.tasks[0].0 == task);
    let id = Uuid::new_v4().to_string();
    let paused = peer.stream(
        Operation::Start(Message {
            id: &id,
            text: "choose-library",
        }),
        |_| true,
    )?;
    assert_eq!(paused.state, State::Input);
    assert!(
        paused
            .text
            .as_deref()
            .is_some_and(|s| s.contains("Which library?"))
    );
    write(json!({"pause":paused.task,"completed":follow.task}))
}
