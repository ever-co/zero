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
