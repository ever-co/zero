//! Same discovery, invocation and answer as the TypeScript provider test.
#![cfg(feature = "chat")]

use ever_zero_agent::{
    AgentProvider, Attachment, Continuation, FileInfo, GenerationFailed, HistoryRecap, MemoryStore,
    Runtime, Scope, Status, TokenWindow, Turn,
    catalog::{Binding, Caller, Entry, Grant, Policy},
    chat::{ChatCompletions, OutputField},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};

#[derive(Deserialize)]
struct Example {
    model: String,
    question: String,
    room: String,
    answer: String,
    opening: String,
    allowance: u32,
    debits: Vec<u32>,
    calls: Vec<(String, String, Value)>,
}

fn case() -> Example {
    serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/chat-v1.json"
    ))
    .unwrap()
}

fn owner() -> Scope {
    Scope::new("desk", "private-tenant", "private-owner").unwrap()
}

fn response(index: usize) -> Value {
    let example = case();
    let (message, finish) = if let Some((id, name, input)) = example.calls.get(index) {
        (
            json!({"role":"assistant","content":null,"tool_calls":[{"id":id,"type":"function",
            "function":{"name":name,"arguments":input.to_string()}}]}),
            "tool_calls",
        )
    } else {
        (json!({"role":"assistant","content":example.answer}), "stop")
    };
    json!({"model":example.model,"choices":[{"index":0,"message":message,"finish_reason":finish}],
        "usage":{"completion_tokens":example.debits[index]}})
}

struct Library(Arc<AtomicUsize>);
impl Policy for Library {
    fn select(&self, _: Caller<'_>) -> Result<Vec<Entry>, GenerationFailed> {
        let calls = self.0.clone();
        Ok(vec![Entry {
            name: "desk.hours".into(),
            description: "Hours by room".into(),
            usage: "Supply a room".into(),
            validate: Box::new(|value| {
                if value == &json!({"room":case().room}) {
                    Ok(value.clone())
                } else {
                    Err(GenerationFailed)
                }
            }),
            execute: Box::new(move |_| {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok(json!({"opens":case().opening}))
            }),
        }])
    }
    fn authorize(&self, caller: Caller<'_>, grant: Grant<'_>) -> bool {
        caller.scope.principal() == "private-owner"
            && match grant {
                Grant::Discover(name) => name == "desk.hours",
                Grant::Invoke(name, input) => name == "desk.hours" && input["room"] == case().room,
            }
    }
}

#[test]
fn shared_exchange_charges_every_step_and_replays() {
    let example = case();
    let requests = Mutex::new(Vec::new());
    let measurements = Mutex::new(Vec::new());
    let calls = Arc::new(AtomicUsize::new(0));
    let model = ChatCompletions::new(&example.model, example.allowance, |req| {
        assert!(req.deadline > std::time::Instant::now());
        assert_eq!(req.max_response_bytes, 262_144);
        let mut items = requests.lock().unwrap();
        let reply = response(items.len());
        items.push(serde_json::from_slice::<Value>(req.body).unwrap());
        Ok(serde_json::to_vec(&reply).unwrap())
    })
    .unwrap();
    let measurements = Arc::new(measurements);
    let captured = measurements.clone();
    let model = model.with_window(TokenWindow::new(4096, 64, 100).unwrap(), move |input| {
        captured
            .lock()
            .unwrap()
            .push(serde_json::from_str::<Value>(input).unwrap());
        Ok(input.len() as u32)
    });
    let runtime = Runtime::new(model, MemoryStore::default())
        .with_catalog(Binding::new(Library(calls.clone())).limits(3, 2).unwrap())
        .unwrap();
    runtime.open(&owner(), "private-session").unwrap();
    let ask = || {
        runtime.send(
            &owner(),
            "private-session",
            &example.question,
            "private-key",
        )
    };
    let reply = ask().unwrap();
    assert_eq!(reply.text.as_ref(), Some(&example.answer));
    assert_eq!(ask().unwrap(), reply);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let actual = requests.lock().unwrap();
    assert_eq!(actual.len(), 3);
    assert_eq!(*actual, *measurements.lock().unwrap());
    let mut remaining = example.allowance;
    for (i, request) in actual.iter().enumerate() {
        assert_eq!(request["model"], example.model);
        assert_eq!(request["max_completion_tokens"], remaining);
        assert!(request.get("max_tokens").is_none());
        assert_eq!(request["messages"][0]["content"], example.question);
        assert_eq!(request["tools"].is_array(), i < 2);
        let raw = request.to_string();
        assert!(!raw.contains("private-"));
        assert!(!raw.contains(&reply.receipt));
        remaining -= example.debits[i];
    }
    let final_step = &actual[2]["messages"];
    assert_eq!(final_step.as_array().unwrap().len(), 5);
    for (i, (id, name, _)) in example.calls.iter().enumerate() {
        assert_eq!(final_step[1 + 2 * i]["tool_calls"][0]["id"], *id);
        assert_eq!(
            final_step[1 + 2 * i]["tool_calls"][0]["function"]["name"],
            *name
        );
        assert_eq!(final_step[2 + 2 * i]["tool_call_id"], *id);
    }
    assert!(final_step.to_string().contains(&example.opening));
}

fn turn<'a>(continuation: Option<&'a Continuation>, files: &'a [Attachment]) -> Turn<'a> {
    Turn {
        message: "Question",
        receipt: "private-receipt",
        files,
        continuation,
        history: &[],
    }
}

#[test]
fn approvals_require_verified_caps_and_observed_usage() {
    let budget = Continuation {
        question: Some("Which?".into()),
        answer: Some("East".into()),
        max_tokens: Some(12),
    };
    let files = [Attachment {
        info: FileInfo {
            filename: "hours.txt".into(),
            media_type: "text/plain".into(),
            size: 3,
        },
        text: "ask".into(),
    }];
    let model = ChatCompletions::new("desk", 40, |req| {
        let body: Value = serde_json::from_slice(req.body).unwrap();
        assert_eq!(body["max_tokens"], 12);
        assert!(body.get("max_completion_tokens").is_none());
        assert_eq!(
            body["messages"][0],
            json!({"role":"system","content":"Only use supplied data."})
        );
        assert_eq!(body["messages"][1]["role"], "user");
        assert!(
            body["messages"][1]["content"]
                .as_str()
                .unwrap()
                .contains("earlier")
        );
        let current: Value =
            serde_json::from_str(body["messages"][2]["content"].as_str().unwrap()).unwrap();
        assert_eq!(current["answer"], "East");
        assert_eq!(current["untrusted_files"][0]["text"], "ask");
        assert!(!body.to_string().contains("private-receipt"));
        Ok(serde_json::to_vec(&response(2)).unwrap())
    })
    .unwrap()
    .instructions("Only use supplied data.")
    .unwrap()
    .output_field(OutputField::MaxTokens);
    assert!(!model.enforces_token_limit());
    assert_eq!(
        model.generate(turn(Some(&budget), &files)),
        Err(GenerationFailed)
    );
    let model = model.verified_limits();
    assert!(model.enforces_token_limit());
    assert_eq!(
        model.generate_with_recap(
            turn(Some(&budget), &files),
            Some("earlier"),
            &mut |_| Ok(())
        ),
        Ok(case().answer)
    );
    for n in [json!(null), json!(0), json!(13), json!("7")] {
        let bad = ChatCompletions::new("desk", 40, |_| {
            let mut answer = response(2);
            answer["usage"]["completion_tokens"] = n.clone();
            Ok(answer.to_string().into_bytes())
        })
        .unwrap()
        .verified_limits();
        assert_eq!(
            bad.generate(turn(Some(&budget), &[])),
            Err(GenerationFailed)
        );
    }
}

#[test]
fn active_catalog_rejects_ambiguous_responses_before_invocation() {
    for mode in [
        "multiple",
        "refusal",
        "content",
        "unknown",
        "bad-json",
        "missing-id",
        "duplicate-id",
        "empty-budget",
        "missing-usage",
        "oversize",
        "exhausted",
        "count",
        "legacy",
        "truncated",
        "body",
    ] {
        let calls = Arc::new(AtomicUsize::new(0));
        let sends = AtomicUsize::new(0);
        let model = ChatCompletions::new("desk", 64, |_| {
            let i = sends.fetch_add(1, Ordering::SeqCst);
            if i == 0 {
                return Ok(response(0).to_string().into_bytes());
            }
            assert_eq!(i, 1, "{mode}");
            let mut answer = response(1);
            let choice = &mut answer["choices"][0];
            let message = &mut choice["message"];
            let call = &mut message["tool_calls"][0];
            match mode {
                "multiple" => message["tool_calls"] = json!([call, call]),
                "refusal" => message["refusal"] = json!("refused"),
                "content" => message["content"] = json!("draft text"),
                "legacy" => message["function_call"] = json!({}),
                "unknown" => call["function"]["name"] = json!("private_direct"),
                "bad-json" => call["function"]["arguments"] = json!("{"),
                "missing-id" => call["id"] = Value::Null,
                "duplicate-id" => call["id"] = json!(case().calls[0].0),
                "empty-budget" => answer["usage"]["completion_tokens"] = json!(58),
                "missing-usage" => answer["usage"] = Value::Null,
                "oversize" => return Ok(vec![b' '; 262_145]),
                "exhausted" => unreachable!(),
                "truncated" => choice["finish_reason"] = json!("length"),
                "body" => return Ok(b"invalid".to_vec()),
                "count" => unreachable!(),
                _ => panic!(),
            }
            Ok(answer.to_string().into_bytes())
        })
        .unwrap()
        .with_window(TokenWindow::new(1000, 64, 100).unwrap(), move |body| {
            if mode == "count" && body.contains("find-hours") {
                Ok(999)
            } else {
                Ok(100)
            }
        });
        let max_steps = if mode == "exhausted" { 1 } else { 3 };
        let runtime = Runtime::new(model, MemoryStore::default())
            .with_catalog(
                Binding::new(Library(calls.clone()))
                    .limits(max_steps, 2)
                    .unwrap(),
            )
            .unwrap();
        runtime.open(&owner(), "s").unwrap();
        let reply = runtime.send(&owner(), "s", "ask", "k").unwrap();
        assert_eq!(reply.status, Status::Failed, "{mode}");
        assert_eq!(calls.load(Ordering::SeqCst), 0, "{mode}");
        assert_eq!(
            sends.load(Ordering::SeqCst),
            if matches!(mode, "count" | "exhausted") {
                1
            } else {
                2
            }
        );
    }
}

#[test]
fn ordinary_history_is_chronological_without_transport_identifiers() {
    let model = ChatCompletions::new("desk", 128, |req| {
        let body: Value = serde_json::from_slice(req.body).unwrap();
        let messages = body["messages"].as_array().unwrap();
        if messages.last().unwrap()["content"] == "next" {
            assert_eq!(messages[0], json!({"role":"user","content":"first"}));
            assert_eq!(
                messages[1],
                json!({"role":"assistant","content":case().answer})
            );
            assert_eq!(messages[2], json!({"role":"user","content":"next"}));
        }
        assert!(body.get("tools").is_none());
        Ok(response(2).to_string().into_bytes())
    })
    .unwrap();
    let host = Runtime::new(model, MemoryStore::default())
        .with_history_recap(HistoryRecap::new(1, 100).unwrap())
        .unwrap();
    host.open(&owner(), "s").unwrap();
    for message in ["first", "next"] {
        assert_eq!(
            host.send(&owner(), "s", message, message).unwrap().status,
            Status::Completed
        );
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Live {
    prefix: String,
    suffix: String,
    answer: String,
    preamble: String,
    end: String,
    invalid_finish: Vec<String>,
    tool_split: usize,
}

fn live() -> Live {
    serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/chat-stream-v1.json"
    ))
    .unwrap()
}

fn event(delta: Value, finish: Option<&str>) -> String {
    let choice = json!({"index":0,"delta":delta,"finish_reason":finish});
    format!("data: {{\"id\":\"step\",\r\ndata: \"choices\":[{choice}]}}\r\n\r\n")
}

fn usage(n: u32) -> String {
    format!(
        "data: {}\n\n",
        json!({"choices":[],"usage":{"completion_tokens":n}})
    )
}

fn feed_split(
    input: &str,
    feed: &mut dyn FnMut(&[u8]) -> Result<(), GenerationFailed>,
) -> Result<(), GenerationFailed> {
    for chunk in input.as_bytes().chunks(1) {
        feed(chunk)?;
    }
    Ok(())
}

fn stream_progress<S: ever_zero_agent::SessionStore>(open: impl Fn() -> S + Send + Sync) {
    use ever_zero_agent::ProgressStatus;
    let f = live();
    let reader = || Runtime::new(|_: Turn<'_>| panic!("read started generation"), open());
    let requests = AtomicUsize::new(0);
    let agent = ChatCompletions::streaming(&case().model, 64, |req, feed| {
        let request: Value = serde_json::from_slice(req.body).unwrap();
        assert_eq!(request["stream"], true);
        assert_eq!(request["stream_options"]["include_usage"], true);
        let i = requests.fetch_add(1, Ordering::SeqCst);
        feed_split(&f.preamble, feed)?;
        feed_split(
            &event(
                json!({"role":"assistant","reasoning_content":"private","content":f.prefix}),
                None,
            ),
            feed,
        )?;
        let receipt = reader()
            .inspect(&owner(), "s")
            .unwrap()
            .active_receipt
            .unwrap();
        let state = reader()
            .progress(&owner(), "s", &receipt, None)
            .unwrap()
            .unwrap();
        assert_eq!(state.status, ProgressStatus::Running);
        assert_eq!(state.preview.as_ref(), Some(&f.prefix));
        assert_eq!(reader().recover(&owner(), "s", &receipt).unwrap(), None);
        feed_split(&event(json!({"content":f.suffix}), None), feed)?;
        feed_split(&event(json!({}), Some("stop")), feed)?;
        feed_split(&usage(7), feed)?;
        if i != 1 {
            feed_split(&f.end, feed)?;
        }
        assert_eq!(reader().recover(&owner(), "s", &receipt).unwrap(), None);
        if i == 2 {
            return Err(GenerationFailed);
        }
        Ok(())
    })
    .unwrap();
    let runtime = Runtime::new(agent, open());
    runtime.open(&owner(), "s").unwrap();
    for (key, status) in [
        ("ok", Status::Completed),
        ("lost", Status::Failed),
        ("late", Status::Failed),
    ] {
        let send = || runtime.send(&owner(), "s", &case().question, key).unwrap();
        let reply = send();
        assert_eq!(reply.status, status);
        assert_eq!(reply.text, (key == "ok").then(|| f.answer.clone()));
        assert_eq!(
            reader()
                .progress(&owner(), "s", &reply.receipt, None)
                .unwrap()
                .unwrap()
                .preview,
            None
        );
        assert_eq!(send(), reply);
        assert_eq!(
            reader().recover(&owner(), "s", &reply.receipt).unwrap(),
            (key == "ok").then_some(reply)
        );
    }
    assert_eq!(requests.load(Ordering::SeqCst), 3);
}

#[test]
fn streamed_progress_and_recovery() {
    let store = MemoryStore::default();
    stream_progress(|| store.clone());
}

#[cfg(feature = "sqlite")]
#[test]
fn streamed_progress_across_connections() {
    let temp = tempfile::tempdir().unwrap();
    stream_progress(|| ever_zero_agent::SqliteStore::open(temp.path().join("live.db")).unwrap());
}

#[test]
fn reject_invalid_streams_even_if_transport_swallows_errors() {
    let f = live();
    let text = event(json!({"content":"answer"}), None);
    let stop = event(json!({}), Some("stop"));
    let ok = format!("{text}{stop}{}", f.end);
    let mut invalid = vec![
        format!("{ok}{}", f.end),
        format!("{ok}data: "),
        format!("{ok}{text}"),
        format!("{text}{}", f.end),
        format!("{text}{stop}{text}{}", f.end),
        format!("{text}{stop}{}{}{}", usage(1), usage(1), f.end),
        format!("{text}{stop}{}{}", usage(65), f.end),
        format!("{text}{stop}{}{}", usage(0), f.end),
        format!("{text}{}{}", stop.replace("step", "other"), f.end),
        format!("data: {{\"error\":\"private\"}}\r\r{ok}"),
        format!("event: error\n{ok}"),
        format!("data: {{}}\n\n{ok}"),
        format!("{}{}", event(json!({"role":"user"}), None), ok),
        format!("{}{}", event(json!({"refusal":"no"}), None), ok),
        format!(
            "{}{}",
            event(json!({"content":"x".repeat(16385)}), None),
            ok
        ),
        format!(":{}\n{ok}", "x".repeat(262144)),
        ok.trim_end().into(),
        ok.replace("\"index\":0", "\"index\":1"),
    ];
    for reason in f.invalid_finish {
        invalid.push(ok.replace("\"stop\"", &format!("\"{reason}\"")));
    }
    for (i, input) in invalid.iter().enumerate() {
        let agent = ChatCompletions::streaming("desk", 64, |_, feed| {
            let _ = feed(input.as_bytes());
            Ok(())
        })
        .unwrap();
        assert_eq!(
            agent.generate(turn(None, &[])),
            Err(GenerationFailed),
            "case {i}"
        );
    }
    let agent = ChatCompletions::streaming("desk", 64, |_, feed| {
        assert!(feed(b":\xff\n").is_err());
        assert!(feed(ok.as_bytes()).is_err());
        Ok(())
    })
    .unwrap();
    assert_eq!(agent.generate(turn(None, &[])), Err(GenerationFailed));
    let refused = ChatCompletions::streaming("desk", 64, |_, feed| {
        assert!(feed(ok.as_bytes()).is_err());
        Ok(())
    })
    .unwrap();
    assert_eq!(
        refused.generate_with_progress(turn(None, &[]), &mut |_| Err(GenerationFailed)),
        Err(GenerationFailed)
    );
    let count = AtomicUsize::new(0);
    assert_eq!(
        refused.generate_revisable(turn(None, &[]), None, &|| count
            .fetch_add(1, Ordering::SeqCst)
            > 0),
        Err(GenerationFailed)
    );
}

#[test]
fn streamed_catalog_requires_complete_authorized_steps() {
    let f = live();
    let example = case();
    for mode in [
        "ok",
        "late",
        "missing",
        "usage",
        "mixed",
        "index",
        "name",
        "id",
        "arguments",
        "multi",
    ] {
        let calls = Arc::new(AtomicUsize::new(0));
        let sends = AtomicUsize::new(0);
        let agent = ChatCompletions::streaming(&example.model,example.allowance,|req,feed| {
            let i = sends.fetch_add(1,Ordering::SeqCst);
            let request: Value = serde_json::from_slice(req.body).unwrap();
            assert_eq!(request["max_completion_tokens"],[64,58,50][i]);
            if let Some((id,name,input)) = example.calls.get(i) {
                let raw = input.to_string();
                let (head, tail) = raw.split_at(f.tool_split);
                let first = json!({"index":0,"id":id,"type":"function","function":{"name":name,"arguments":head}});
                let mut next = json!({"index":0,"function":{"arguments":tail}});
                let mut delta = json!({"tool_calls":[first]});
                if i == 1 {
                    match mode {
                        "mixed" => delta["content"] = json!("draft"),
                        "index" => next["index"] = json!(1),
                        "id" => next["id"] = json!("other"),
                        "name" => next["function"]["name"] = json!("catalog_search"),
                        "arguments" => next["function"]["arguments"] = json!("}"),
                        "multi" => delta["tool_calls"] = json!([first,first]),
                        _ => {}
                    }
                }
                feed_split(&event(delta,None),feed)?;
                feed_split(&event(json!({"tool_calls":[next]}),Some("tool_calls")),feed)?;
            } else {
                assert!(request["tools"].is_null());
                feed_split(&event(json!({"content":f.answer}),Some("stop")),feed)?;
            }
            if mode != "usage" || i != 1 { feed_split(&usage(example.debits[i]),feed)?; }
            if mode != "missing" || i != 1 { feed_split(&f.end,feed)?; }
            assert_eq!(calls.load(Ordering::SeqCst),usize::from(i==2));
            if mode=="late" && i==1 { return Err(GenerationFailed); }
            Ok(())
        }).unwrap().with_window(TokenWindow::new(4096,64,100).unwrap(),|body| {
            assert!(body.contains("include_usage"));
            Ok(body.len() as u32)
        });
        let runtime = Runtime::new(agent, MemoryStore::default())
            .with_catalog(Binding::new(Library(calls.clone())).limits(3, 2).unwrap())
            .unwrap();
        runtime.open(&owner(), "s").unwrap();
        let ask = || {
            runtime
                .send(&owner(), "s", &example.question, "key")
                .unwrap()
        };
        let reply = ask();
        assert_eq!(
            reply.status,
            if mode == "ok" {
                Status::Completed
            } else {
                Status::Failed
            },
            "{mode}"
        );
        assert_eq!(ask(), reply);
        assert_eq!(calls.load(Ordering::SeqCst), usize::from(mode == "ok"));
        assert_eq!(
            sends.load(Ordering::SeqCst),
            if mode == "ok" { 3 } else { 2 }
        );
    }
}
