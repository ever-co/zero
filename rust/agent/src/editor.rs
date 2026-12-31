//! 068 FR-006. Private ACP v1 text sessions, independent of any editor SDK.
//! The caller authenticates the transport before calling Editor::serve.
//! Neither workspace nor editor configuration grants filesystem authority.
use crate::{AgentProvider, Runtime, Scope, SessionStore, Status};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{self, BufRead, Read, Write};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use uuid::Uuid;

mod input;
use input::Prompt;
pub use input::{InputGate, Phase};

const LIMIT: usize = 16;
const LINE: usize = 65_536;
const INVALID_REQUEST: i32 = -32600;
const INVALID_PARAMS: i32 = -32602;
const DENIED: i32 = -32000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Access {
    New,
    Load,
    Resume,
    Prompt,
}

/// One fixed identity and application root per private transport.
/// Recheck current permissions from the application's authenticated context.
pub struct Editor<'a, P, S> {
    pub runtime: &'a Runtime<P, S>,
    pub scope: &'a Scope,
    pub workspace: &'a str,
    pub authorize: &'a (dyn Fn(&str, Access) -> bool + Sync),
}

fn valid(text: &str, limit: usize) -> bool {
    text.len() <= limit
        && !text.contains('\0')
        && text.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
}

fn address(workspace: &str, id: &str) -> String {
    let digest = Sha256::new()
        .chain_update(b"editor-v1\0")
        .chain_update(workspace)
        .chain_update([0])
        .chain_update(id)
        .finalize();
    use std::fmt::Write as _;
    let mut name = String::from("editor-v1:");
    for byte in digest {
        write!(name, "{byte:02x}").expect("write to string");
    }
    name
}

fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|v| {
        v.get_version_num() == 4 && v.get_variant() == uuid::Variant::RFC4122 && v.to_string() == id
    })
}

fn send(out: &Mutex<impl Write>, message: Value) -> io::Result<()> {
    checked_send(out, message, || true).map(|_| ())
}

// A different session can occupy the output pipe. Check the grant after
// acquiring the writer, immediately before committing a private notification.
fn checked_send(
    out: &Mutex<impl Write>,
    message: Value,
    allowed: impl FnOnce() -> bool,
) -> io::Result<bool> {
    let mut out = out
        .lock()
        .map_err(|_| io::Error::other("Editor output unavailable"))?;
    if !allowed() {
        return Ok(false);
    }
    serde_json::to_writer(&mut *out, &message)?;
    out.write_all(b"\n")?;
    out.flush()?;
    Ok(true)
}

fn reply(id: &Value, result: Value) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "result":result})
}
fn failure(id: &Value, code: i32) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code, "message":"Editor request unavailable"}})
}
fn update(id: &str, kind: &str, text: &str) -> Value {
    json!({"jsonrpc":"2.0", "method":"session/update", "params":{
        "sessionId":id, "update":{"sessionUpdate":kind,"content":{"type":"text","text":text}}}})
}

fn setup(params: &Value, workspace: &str, mode: Access) -> bool {
    params["cwd"] == workspace
        && params["systemPrompt"].is_null()
        && (mode == Access::Resume || params.get("mcpServers").is_some())
        && ["mcpServers", "additionalDirectories", "configOptions"]
            .iter()
            .all(|k| {
                params
                    .get(k)
                    .is_none_or(|v| v.as_array().is_some_and(Vec::is_empty))
            })
}

fn prompt(params: &Value) -> Option<String> {
    let [part] = params["prompt"].as_array()?.as_slice() else {
        return None;
    };
    let text = part["text"].as_str()?;
    (part["type"] == "text" && valid(text, 8192)).then(|| text.to_owned())
}

#[derive(Default)]
struct Job {
    input: Mutex<Option<input::Waiting>>,
    receipt: Mutex<Option<String>>,
    stopped: AtomicBool,
    done: AtomicBool,
}
struct Slot {
    name: String,
    job: Option<Arc<Job>>,
}

impl<P: AgentProvider, S: SessionStore> Editor<'_, P, S> {
    fn stop(&self, slot: &Slot) {
        let Some(job) = &slot.job else {
            return;
        };
        if job.done.load(Ordering::Acquire) {
            return;
        }
        job.stopped.store(true, Ordering::Release);
        job.release_input();
        if let Ok(receipt) = job.receipt.lock()
            && let Some(id) = receipt.as_deref()
        {
            let _ = self.runtime.cancel(self.scope, &slot.name, id);
        }
    }

    fn attach(&self, out: &Mutex<impl Write>, id: &str, mode: Access) -> Result<Slot, i32> {
        let allowed = || (self.authorize)(id, mode);
        if !allowed() {
            return Err(DENIED);
        }
        let name = address(self.workspace, id);
        if mode == Access::New {
            self.runtime.open(self.scope, &name).map_err(|_| DENIED)?;
        }
        let snapshot = self
            .runtime
            .inspect(self.scope, &name)
            .map_err(|_| DENIED)?;
        if snapshot.active_receipt.is_some() {
            return Err(DENIED);
        }
        if mode == Access::Load {
            if snapshot.turns.len() != snapshot.cursor || snapshot.cursor > 128 {
                return Err(DENIED);
            }
            let mut chunks = Vec::new();
            let mut left = 256 * 1024usize;
            for turn in &snapshot.turns {
                if !valid(&turn.message, 8192) {
                    return Err(DENIED);
                }
                left = left.checked_sub(turn.message.len()).ok_or(DENIED)?;
                chunks.push(("user_message_chunk", turn.message.as_str()));
                if turn.reply.status == Status::Completed {
                    let text = turn
                        .reply
                        .text
                        .as_deref()
                        .filter(|s| valid(s, 16384))
                        .ok_or(DENIED)?;
                    left = left.checked_sub(text.len()).ok_or(DENIED)?;
                    chunks.push(("agent_message_chunk", text));
                }
            }
            for (kind, text) in chunks {
                let visible = || {
                    allowed() && self.runtime.inspect(self.scope, &name).as_ref() == Ok(&snapshot)
                };
                if !checked_send(out, update(id, kind, text), visible).map_err(|_| DENIED)? {
                    return Err(DENIED);
                }
            }
        }
        if !allowed() || self.runtime.inspect(self.scope, &name).as_ref() != Ok(&snapshot) {
            return Err(DENIED);
        }
        Ok(Slot { name, job: None })
    }

    fn answer(&self, out: &Mutex<impl Write>, job: &Job, prompt: &Prompt<'_>) -> io::Result<()> {
        let Prompt {
            request,
            id,
            name,
            text,
            ..
        } = prompt;
        let stopped = || job.stopped.load(Ordering::Acquire);
        let allowed = || (self.authorize)(id, Access::Prompt);
        let stop = |reason: &str| reply(request, json!({"stopReason":reason}));
        let result = if stopped() {
            stop("cancelled")
        } else if !allowed() {
            failure(request, DENIED)
        } else {
            let response = self.runtime.send_recorded(
                self.scope,
                name,
                text,
                &Uuid::new_v4().to_string(),
                |receipt| {
                    if let Ok(mut current) = job.receipt.lock() {
                        *current = Some(receipt.to_owned());
                        if !stopped() {
                            return true;
                        }
                    }
                    let _ = self.runtime.cancel(self.scope, name, receipt);
                    false
                },
            );
            let response = response.map(|reply| {
                if reply.status == Status::AwaitingInput && !stopped() {
                    self.resolve_input(out, job, prompt, &reply.receipt)
                        .unwrap_or(reply)
                } else {
                    reply
                }
            });
            match response {
                _ if stopped() => stop("cancelled"),
                Err(crate::Error::Rejected) => stop("refusal"),
                Err(_) => failure(request, -32603),
                Ok(r) if r.status == Status::Cancelled => stop("cancelled"),
                Ok(r) if r.status == Status::AwaitingInput => {
                    if let Ok(Some(item)) = self.runtime.pending(self.scope, name)
                        && item.receipt == r.receipt
                    {
                        let _ = self.runtime.withdraw(self.scope, name, &item.id);
                    }
                    stop("refusal")
                }
                Ok(r)
                    if r.status == Status::Completed
                        && r.text.as_ref().is_some_and(|s| valid(s, 16384)) =>
                {
                    let message = update(
                        id,
                        "agent_message_chunk",
                        r.text.as_deref().unwrap_or_default(),
                    );
                    if checked_send(out, message, || allowed() && !stopped())? {
                        stop("end_turn")
                    } else if stopped() {
                        stop("cancelled")
                    } else {
                        failure(request, DENIED)
                    }
                }
                _ => stop("refusal"),
            }
        };
        job.done.store(true, Ordering::Release);
        send(out, result)
    }

    /// Serve one authenticated editor until EOF. Each prompt runs on its own scoped
    /// worker so an interrupt can reach the original receipt during generation.
    /// Providers must bound their work. Disconnect fences results and joins workers.
    pub fn serve(&self, input: impl BufRead, output: impl Write + Send) -> io::Result<()> {
        self.run(input, output, None)
    }

    /// Allow a reviewed one-time interaction. The transport owner and runtime
    /// retain independent vetoes before any user's answer takes effect.
    pub fn serve_with_input(
        &self,
        input: impl BufRead,
        output: impl Write + Send,
        policy: &InputGate<'_>,
    ) -> io::Result<()> {
        self.run(input, output, Some(policy))
    }

    fn run(
        &self,
        mut input: impl BufRead,
        output: impl Write + Send,
        policy: Option<&InputGate<'_>>,
    ) -> io::Result<()> {
        if !valid(self.workspace, 4096) || !std::path::Path::new(self.workspace).is_absolute() {
            return Err(io::Error::other("Expected an absolute workspace"));
        }
        let output = Mutex::new(output);
        let out = &output;
        let failed = AtomicBool::new(false);
        let failure_flag = &failed;
        std::thread::scope(|threads| {
            let mut initialized = false;
            let mut forms = false;
            let mut sessions = HashMap::<String, Slot>::new();
            let mut jobs = Vec::<Arc<Job>>::new();
            let result = (|| -> io::Result<()> {
                let mut line = Vec::new();
                loop {
                    line.clear();
                    let n = input
                        .by_ref()
                        .take((LINE + 1) as u64)
                        .read_until(b'\n', &mut line)?;
                    if n == 0 {
                        break;
                    }
                    if n > LINE || line.last() != Some(&b'\n') {
                        return Err(io::Error::other("Invalid editor frame"));
                    }
                    let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                        send(out, failure(&Value::Null, -32700))?;
                        continue;
                    };
                    if message["jsonrpc"] == "2.0"
                        && message.get("method").is_none()
                        && message["id"].is_string()
                        && (message.get("result").is_some() || message.get("error").is_some())
                    {
                        // Only the outstanding request on this transport can consume a result.
                        // A cancelled or timed-out result is inert.
                        let _ = jobs.iter().any(|job| job.receive(&message));
                        continue;
                    }
                    let method = message["method"].as_str().unwrap_or_default();
                    let params = &message["params"];
                    if message["jsonrpc"] != "2.0" || method.is_empty() {
                        send(out, failure(&Value::Null, INVALID_REQUEST))?;
                        continue;
                    }
                    let id = params["sessionId"].as_str().unwrap_or_default();
                    let Some(request) = message.get("id") else {
                        if method == "session/cancel"
                            && let Some(slot) = sessions.get(id)
                        {
                            self.stop(slot);
                        }
                        continue;
                    };
                    if !request.is_i64() && !request.as_str().is_some_and(|s| s.len() <= 256) {
                        send(out, failure(&Value::Null, INVALID_REQUEST))?;
                        continue;
                    }
                    if !initialized && method != "initialize" {
                        send(out, failure(request, INVALID_REQUEST))?;
                        continue;
                    }
                    let response = match method {
                        "initialize" if !initialized && params["protocolVersion"] == 1 => {
                            initialized = true;
                            forms = params["clientCapabilities"]["elicitation"]["form"].is_object();
                            reply(
                                request,
                                json!({"protocolVersion":1, "agentCapabilities":{
                                "loadSession":true,"sessionCapabilities":{"close":{},"resume":{}}
                            },"authMethods":[]}),
                            )
                        }
                        "initialize" => failure(request, INVALID_REQUEST),
                        "session/new" | "session/load" | "session/resume" => {
                            let mode = match method {
                                "session/new" => Access::New,
                                "session/load" => Access::Load,
                                _ => Access::Resume,
                            };
                            let id = if mode == Access::New {
                                Uuid::new_v4().to_string()
                            } else {
                                id.to_owned()
                            };
                            if !setup(params, self.workspace, mode)
                                || !valid_id(&id)
                                || sessions.len() >= LIMIT
                                || sessions.contains_key(&id)
                            {
                                failure(request, INVALID_PARAMS)
                            } else {
                                match self.attach(out, &id, mode) {
                                    Ok(slot) => {
                                        let result = if mode == Access::New {
                                            json!({"sessionId":id})
                                        } else {
                                            json!({})
                                        };
                                        sessions.insert(id, slot);
                                        reply(request, result)
                                    }
                                    Err(code) => failure(request, code),
                                }
                            }
                        }
                        "session/close" if !id.is_empty() => {
                            if let Some(slot) = sessions.remove(id) {
                                self.stop(&slot);
                            }
                            reply(request, json!({}))
                        }
                        "session/prompt" => {
                            jobs.retain(|job| !job.done.load(Ordering::Acquire));
                            let Some((slot, text)) = sessions.get_mut(id).zip(prompt(params))
                            else {
                                send(out, failure(request, INVALID_PARAMS))?;
                                continue;
                            };
                            if jobs.len() >= LIMIT
                                || slot
                                    .job
                                    .as_ref()
                                    .is_some_and(|job| !job.done.load(Ordering::Acquire))
                            {
                                send(out, failure(request, INVALID_PARAMS))?;
                                continue;
                            }
                            let job = Arc::new(Job::default());
                            jobs.push(job.clone());
                            slot.job = Some(job.clone());
                            let prompt = Prompt {
                                name: slot.name.clone(),
                                id: id.to_owned(),
                                request: request.clone(),
                                text,
                                policy,
                                forms,
                            };
                            std::thread::Builder::new().spawn_scoped(threads, move || {
                                if self.answer(out, &job, &prompt).is_err() {
                                    failure_flag.store(true, Ordering::Release);
                                }
                            })?;
                            continue;
                        }
                        _ => failure(request, -32601),
                    };
                    send(out, response)?;
                }
                Ok(())
            })();
            for slot in sessions.values() {
                self.stop(slot);
            }
            result
        })?;
        if failed.into_inner() {
            return Err(io::Error::other("Editor output unavailable"));
        }
        Ok(())
    }
}
