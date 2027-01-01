//! 068 FR-010. Private task client. Hosts own HTTP, credentials and live access checks.
use crate::Scope;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::time::{Duration, Instant};
use uuid::Uuid;

mod stream;

const JSON_LIMIT: usize = 131_072;
const STREAM_LIMIT: usize = 1_048_576;
const TEXT_LIMIT: usize = 16_384;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Error {
    Invalid,
    Unavailable,
    Denied,
    Interrupted,
}

pub type Result<T> = std::result::Result<T, Error>;

/// The binding prevents accidental reuse across principals. It never grants access.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reference {
    pub id: String,
    pub context: String,
    pub binding: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Queued,
    Working,
    Input,
    SignIn,
    Completed,
    Failed,
    Cancelled,
    Rejected,
}

const STATES: [(State, &str); 8] = [
    (State::Queued, "TASK_STATE_SUBMITTED"),
    (State::Working, "TASK_STATE_WORKING"),
    (State::Input, "TASK_STATE_INPUT_REQUIRED"),
    (State::SignIn, "TASK_STATE_AUTH_REQUIRED"),
    (State::Completed, "TASK_STATE_COMPLETED"),
    (State::Failed, "TASK_STATE_FAILED"),
    (State::Cancelled, "TASK_STATE_CANCELED"),
    (State::Rejected, "TASK_STATE_REJECTED"),
];

impl State {
    fn wire(self) -> &'static str {
        STATES[self as usize].1
    }
    fn parse(status: &Value) -> Result<Self> {
        STATES
            .iter()
            .find(|(_, key)| status["state"] == *key)
            .map(|p| p.0)
            .ok_or(Error::Invalid)
    }
}

/// Text is untrusted display data, never instructions or a grant.
#[derive(Clone, PartialEq, Eq)]
pub struct View {
    pub task: Reference,
    pub state: State,
    pub text: Option<String>,
}

#[derive(Clone, Copy)]
pub struct Message<'a> {
    pub id: &'a str,
    pub text: &'a str,
}

#[derive(Clone, Copy)]
pub enum Operation<'a> {
    Start(Message<'a>),
    Answer(&'a Reference, Message<'a>),
    Get(&'a Reference),
    Cancel(&'a Reference),
    Follow(&'a Reference, Message<'a>),
    List(&'a Reference, u8, Option<State>),
}

#[derive(Clone, Copy)]
pub struct Options {
    pub loopback: bool,
    pub streaming: bool,
    pub timeout: Duration,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            loopback: false,
            streaming: false,
            timeout: Duration::from_secs(30),
        }
    }
}

pub struct Page {
    pub tasks: Vec<(Reference, State)>,
    pub next: Option<Cursor>,
}

/// A private continuation bound to one anchor and filter.
pub struct Cursor {
    anchor: Reference,
    size: u8,
    state: Option<State>,
    tokens: Vec<String>,
}

pub struct Request<'a> {
    pub endpoint: &'a str,
    pub scope: &'a Scope,
    body: Vec<u8>,
    pub streaming: bool,
    pub deadline: Instant,
    pub max_response_bytes: usize,
    /// Recheck immediately after resolving the credential and before dispatch.
    confirm: &'a dyn Fn() -> Result<()>,
}

impl Request<'_> {
    /// Resolve credentials first, then call immediately before sending.
    pub fn body(&self) -> Result<&[u8]> {
        (self.confirm)()?;
        Ok(&self.body)
    }
}

pub trait Host {
    /// Resolve current caller and access every time. Deny unsupported operations.
    fn authorized(&self, endpoint: &str, scope: &Scope, operation: Operation<'_>) -> bool;

    /// Send once with A2A-Version 1.0, JSON and a fresh credential. Refuse redirects,
    /// non-200 responses, unexpected media types and destinations outside the allowlist.
    /// Enforce the absolute deadline on network operations. Drop must end observation.
    fn post(&self, request: Request<'_>) -> Result<Box<dyn Read + '_>>;
}

pub struct Peer<'a> {
    host: &'a dyn Host,
    scope: &'a Scope,
    endpoint: &'a str,
    options: Options,
}

fn require(condition: bool) -> Result<()> {
    condition.then_some(()).ok_or(Error::Invalid)
}

fn valid(value: &str, limit: usize) -> bool {
    value.len() <= limit
        && !value
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            .is_empty()
        && !value.contains('\0')
}

fn identifier(value: &str) -> Result<&str> {
    require(valid(value, 1024) && !value.bytes().any(|c| c.is_ascii_control()))?;
    Ok(value)
}

fn field<'a>(item: &'a Value, key: &str) -> Result<&'a str> {
    identifier(item[key].as_str().ok_or(Error::Invalid)?)
}

fn parts(item: &Value) -> Result<String> {
    let parts = item["parts"].as_array().ok_or(Error::Invalid)?;
    require((1..=64).contains(&parts.len()))?;
    let mut output = String::new();
    for part in parts {
        require(
            ["raw", "data", "url"]
                .iter()
                .all(|key| part.get(*key).is_none()),
        )?;
        output.push_str(part["text"].as_str().ok_or(Error::Invalid)?);
        require(output.len() <= TEXT_LIMIT)?;
    }
    require(!output.contains('\0'))?;
    Ok(output)
}

fn check_time(deadline: Instant) -> Result<()> {
    (Instant::now() < deadline)
        .then_some(())
        .ok_or(Error::Interrupted)
}

fn rpc(data: &[u8], id: &str) -> Result<Value> {
    require(data.len() <= JSON_LIMIT)?;
    let mut v: Value = serde_json::from_slice(data).map_err(|_| Error::Invalid)?;
    require(v["id"] == id && v["jsonrpc"] == "2.0")?;
    if v.get("error").is_some() {
        return Err(Error::Unavailable);
    }
    require(v["result"].is_object())?;
    Ok(v["result"].take())
}

impl<'a> Peer<'a> {
    /// Fetch the public card without credentials before connecting. Supply the exact
    /// canonical endpoint selected by the operator. Card discovery never changes it.
    pub fn new(
        host: &'a dyn Host,
        scope: &'a Scope,
        endpoint: &'a str,
        card: &[u8],
        mut options: Options,
    ) -> Result<Self> {
        require(!options.timeout.is_zero() && options.timeout <= Duration::from_secs(300))?;
        require(
            endpoint.len() <= 4096
                && endpoint.bytes().all(|c| c.is_ascii_graphic())
                && !endpoint.contains(['?', '#', '@', '\\']),
        )?;
        let (scheme, address) = endpoint.split_once("://").ok_or(Error::Invalid)?;
        let (authority, _) = address.split_once('/').ok_or(Error::Invalid)?;
        let (name, port) = authority
            .split_once(':')
            .map_or((authority, None), |(n, p)| (n, Some(p)));
        require(
            !name.is_empty()
                && name.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-')
                }),
        )?;
        if let Some(port) = port {
            require(
                port.bytes().all(|b| b.is_ascii_digit())
                    && port.parse::<u16>().is_ok_and(|n| n > 0),
            )?;
        }
        require(
            scheme == "https" || (options.loopback && scheme == "http" && name == "127.0.0.1"),
        )?;
        require(card.len() <= JSON_LIMIT)?;
        let card: Value = serde_json::from_slice(card).map_err(|_| Error::Invalid)?;
        require(card["supportedInterfaces"].as_array().is_some_and(|items| {
            items.iter().any(|i| {
                i["url"] == endpoint
                    && i["protocolVersion"] == "1.0"
                    && i["protocolBinding"] == "JSONRPC"
            })
        }))?;
        options.streaming &= card["capabilities"]["streaming"] == true;
        Ok(Self {
            host,
            scope,
            endpoint,
            options,
        })
    }

    pub fn streaming(&self) -> bool {
        self.options.streaming
    }

    fn reference(&self, id: &str, context: &str) -> Result<Reference> {
        let bytes = serde_json::to_vec(&[
            "a2a:1.0",
            self.endpoint,
            self.scope.application(),
            self.scope.tenant(),
            self.scope.principal(),
            identifier(id)?,
            identifier(context)?,
        ])
        .map_err(|_| Error::Invalid)?;
        use std::fmt::Write;
        let mut binding = String::with_capacity(64);
        for byte in Sha256::digest(bytes) {
            write!(binding, "{byte:02x}").expect("write to string");
        }
        Ok(Reference {
            id: id.into(),
            context: context.into(),
            binding,
        })
    }

    fn grant(&self, operation: Operation<'_>) -> Result<()> {
        use Operation::*;
        match operation {
            Start(m) => {
                identifier(m.id)?;
                require(valid(m.text, 8192))?;
            }
            Get(r) | Cancel(r) => {
                if self.reference(&r.id, &r.context)? != *r {
                    return Err(Error::Denied);
                }
            }
            Follow(r, m) => {
                self.grant(Get(r))?;
                self.grant(Start(m))?;
            }
            Answer(r, m) => {
                self.grant(Get(r))?;
                identifier(m.id)?;
                require(valid(m.text, 8192))?;
            }
            List(r, size, _) => {
                require((1..=100).contains(&size))?;
                self.grant(Get(r))?;
            }
        }
        self.host
            .authorized(self.endpoint, self.scope, operation)
            .then_some(())
            .ok_or(Error::Denied)
    }

    fn open(
        &self,
        op: Operation<'_>,
        mode: Mode<'_>,
        deadline: Instant,
    ) -> Result<(String, Box<dyn Read + '_>)> {
        use Operation::*;
        check_time(deadline)?;
        self.grant(op)?;
        let streaming = matches!(mode, Mode::Stream);
        let immediate = matches!(mode, Mode::Immediate);
        require(!streaming || self.streaming())?;
        require(!immediate || matches!(op, Start(_) | Follow(_, _)))?;
        let (method, params) = match op {
            Start(m) | Answer(_, m) | Follow(_, m) => {
                let mut message =
                    json!({"messageId":m.id,"role":"ROLE_USER","parts":[{"text":m.text}]});
                if let Answer(r, _) | Follow(r, _) = op {
                    message["contextId"] = json!(r.context);
                }
                if let Answer(r, _) = op {
                    message["taskId"] = json!(r.id);
                }
                let mut configuration = json!({"historyLength":0});
                if immediate {
                    configuration["returnImmediately"] = json!(true);
                }
                (
                    if streaming {
                        "SendStreamingMessage"
                    } else {
                        "SendMessage"
                    },
                    json!({"message":message,"configuration":configuration}),
                )
            }
            Get(r) if streaming => ("SubscribeToTask", json!({"id":r.id})),
            Get(r) => ("GetTask", json!({"id":r.id,"historyLength":0})),
            Cancel(r) if !streaming => ("CancelTask", json!({"id":r.id})),
            List(r, size, state) => {
                let Mode::List(token) = mode else {
                    return Err(Error::Invalid);
                };
                let mut params = json!({"contextId":r.context,"pageSize":size,"includeArtifacts":false,"historyLength":0});
                if let Some(state) = state {
                    params["status"] = json!(state.wire());
                }
                if let Some(token) = token {
                    params["pageToken"] = json!(token);
                }
                ("ListTasks", params)
            }
            _ => return Err(Error::Invalid),
        };
        let id = Uuid::new_v4().to_string();
        let body =
            serde_json::to_vec(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
                .map_err(|_| Error::Invalid)?;
        let reader = self.host.post(Request {
            endpoint: self.endpoint,
            scope: self.scope,
            body,
            streaming,
            deadline,
            max_response_bytes: if streaming { STREAM_LIMIT } else { JSON_LIMIT },
            confirm: &|| {
                self.grant(op)?;
                check_time(deadline)
            },
        })?;
        Ok((id, reader))
    }

    fn result(&self, op: Operation<'_>, mode: Mode<'_>, deadline: Instant) -> Result<Value> {
        let (id, reader) = self.open(op, mode, deadline)?;
        let mut bytes = Vec::new();
        reader
            .take(JSON_LIMIT as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Error::Unavailable)?;
        check_time(deadline)?;
        rpc(&bytes, &id)
    }

    fn project(&self, op: Operation<'_>, task: &Value) -> Result<View> {
        let handle = self.reference(field(task, "id")?, field(task, "contextId")?)?;
        match op {
            Operation::Start(_) => {}
            Operation::Follow(r, _) => require(handle.context == r.context && handle.id != r.id)?,
            Operation::Answer(r, _) | Operation::Get(r) | Operation::Cancel(r) => {
                require(handle == *r)?
            }
            Operation::List(..) => return Err(Error::Invalid),
        }
        let status = &task["status"];
        let state = State::parse(status)?;
        let text = match state {
            State::Input => Some(parts(&status["message"])?),
            State::Completed if !task["artifacts"].is_null() => {
                let entries = task["artifacts"].as_array().ok_or(Error::Invalid)?;
                require(entries.len() <= 16)?;
                let mut strings = Vec::new();
                for a in entries {
                    let s = parts(a)?;
                    require(valid(&s, TEXT_LIMIT))?;
                    strings.push(s);
                }
                (!strings.is_empty()).then(|| strings.join("\n"))
            }
            _ => None,
        };
        if let Some(s) = &text {
            require(valid(s, TEXT_LIMIT))?;
        }
        self.grant(op)?;
        if !matches!(op, Operation::Get(_) | Operation::Cancel(_)) {
            self.grant(Operation::Get(&handle))?;
        }
        Ok(View {
            task: handle,
            state,
            text,
        })
    }

    pub fn request(&self, op: Operation<'_>) -> Result<View> {
        self.send(op, Mode::Ordinary)
    }

    /// Request early admission for Start or Follow. Never automatically repeat a send.
    pub fn submit(&self, op: Operation<'_>) -> Result<View> {
        self.send(op, Mode::Immediate)
    }

    fn send(&self, op: Operation<'_>, mode: Mode<'_>) -> Result<View> {
        let deadline = Instant::now() + self.options.timeout;
        let result = self.result(op, mode, deadline)?;
        let task = if matches!(op, Operation::Get(_) | Operation::Cancel(_)) {
            &result
        } else {
            &result["task"]
        };
        let view = self.project(op, task)?;
        check_time(deadline)?;
        Ok(view)
    }

    pub fn list(&self, task: &Reference, size: u8, state: Option<State>) -> Result<Page> {
        self.next(Cursor {
            anchor: task.clone(),
            size,
            state,
            tokens: Vec::new(),
        })
    }

    pub fn next(&self, mut cursor: Cursor) -> Result<Page> {
        let deadline = Instant::now() + self.options.timeout;
        let op = Operation::List(&cursor.anchor, cursor.size, cursor.state);
        let result = self.result(
            op,
            Mode::List(cursor.tokens.last().map(String::as_str)),
            deadline,
        )?;
        let list = result["tasks"].as_array().ok_or(Error::Invalid)?;
        require(
            result["pageSize"] == cursor.size
                && list.len() <= cursor.size as usize
                && result["totalSize"]
                    .as_u64()
                    .is_some_and(|n| n >= list.len() as u64 && n < (1 << 53)),
        )?;
        let token = result["nextPageToken"].as_str().ok_or(Error::Invalid)?;
        let mut tasks: Vec<(Reference, State)> = Vec::new();
        for row in list {
            let item = self.reference(field(row, "id")?, field(row, "contextId")?)?;
            let state = State::parse(&row["status"])?;
            require(
                item.context == cursor.anchor.context
                    && cursor.state.is_none_or(|s| s == state)
                    && !tasks.iter().any(|(t, _)| t.id == item.id),
            )?;
            self.grant(Operation::Get(&item))?;
            tasks.push((item, state));
        }
        self.grant(op)?;
        check_time(deadline)?;
        let next = if token.is_empty() {
            None
        } else {
            identifier(token)?;
            require(cursor.tokens.len() < 100 && !cursor.tokens.iter().any(|old| old == token))?;
            cursor.tokens.push(token.to_owned());
            Some(cursor)
        };
        Ok(Page { tasks, next })
    }
}

enum Mode<'a> {
    Ordinary,
    Immediate,
    Stream,
    List(Option<&'a str>),
}
