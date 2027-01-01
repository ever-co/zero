//! Compatible chat completions. Bind a single authenticated destination in the host.
use crate::{
    AgentProvider, ContextInput, Error, Exchange, GenerationFailed, TokenWindow, Turn,
    catalog::{Decision, Driver, Observation},
};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

mod stream;

type ResultOf<T> = Result<T, GenerationFailed>;
type Counter = dyn Fn(&str) -> ResultOf<u32> + Send + Sync;

/// POST the JSON body only to the selected endpoint. Enforce the absolute
/// deadline and decoded byte limit while reading. Refuse redirects, caching,
/// non-200 responses and unexpected media types. Keep all raw data private.
pub struct Request<'a> {
    pub body: &'a [u8],
    pub deadline: Instant,
    pub max_response_bytes: usize,
}

#[derive(Clone, Copy)]
pub enum OutputField {
    MaxCompletionTokens,
    MaxTokens,
}

type Feed<'a> = dyn FnMut(&[u8]) -> ResultOf<()> + 'a;

enum Transport<F> {
    Complete(fn(&F, Request<'_>) -> ResultOf<Vec<u8>>),
    Stream(fn(&F, Request<'_>, &mut Feed<'_>) -> ResultOf<()>),
}

pub struct ChatCompletions<F> {
    transport: Transport<F>,
    model: String,
    instructions: Option<String>,
    allowance: u32,
    field: OutputField,
    verified: bool,
    window: Option<(TokenWindow, Box<Counter>)>,
    timeout: Duration,
    send: F,
}

struct Run {
    ids: Vec<String>,
    remaining: u32,
    deadline: Instant,
    budgeted: bool,
}

impl<F: Send + Sync> ChatCompletions<F> {
    /// Bind an authenticated application/json transport.
    pub fn new(model: &str, allowance: u32, send: F) -> Result<Self, Error>
    where
        F: Fn(Request<'_>) -> ResultOf<Vec<u8>>,
    {
        Self::configured(
            model,
            allowance,
            send,
            Transport::Complete(|send, req| send(req)),
        )
    }

    /// Bind a text/event-stream transport. Feed each decoded chunk, stop on
    /// callback failure and report success only after a clean transport EOF.
    pub fn streaming(model: &str, allowance: u32, send: F) -> Result<Self, Error>
    where
        F: Fn(Request<'_>, &mut Feed<'_>) -> ResultOf<()>,
    {
        Self::configured(
            model,
            allowance,
            send,
            Transport::Stream(|send, req, feed| send(req, feed)),
        )
    }

    fn configured(
        model: &str,
        allowance: u32,
        send: F,
        transport: Transport<F>,
    ) -> Result<Self, Error> {
        if model.is_empty()
            || model.len() > 512
            || model.chars().any(|c| c.is_control() || c.is_whitespace())
            || allowance == 0
            || allowance > i32::MAX as u32
        {
            return Err(Error::Invalid);
        }
        Ok(Self {
            transport,
            model: model.to_owned(),
            instructions: None,
            allowance,
            field: OutputField::MaxCompletionTokens,
            verified: false,
            window: None,
            timeout: Duration::from_secs(30),
            send,
        })
    }

    pub fn instructions(mut self, text: &str) -> Result<Self, Error> {
        crate::runtime::checked(text, 16_384)?;
        self.instructions = Some(text.to_owned());
        Ok(self)
    }

    pub fn timeout(mut self, duration: Duration) -> Result<Self, Error> {
        if duration.is_zero() || duration > Duration::from_secs(3600) {
            return Err(Error::Invalid);
        }
        self.timeout = duration;
        Ok(self)
    }

    pub fn output_field(mut self, field: OutputField) -> Self {
        self.field = field;
        self
    }

    /// Opt in only after validating the receiving model's limit enforcement
    /// and accounting. Without this assurance budget approvals stay disabled.
    pub fn verified_limits(mut self) -> Self {
        self.verified = true;
        self
    }

    /// Count each actual request, including intermediate tool messages.
    pub fn with_window(
        mut self,
        window: TokenWindow,
        count: impl Fn(&str) -> ResultOf<u32> + Send + Sync + 'static,
    ) -> Self {
        self.allowance = self.allowance.min(window.output_tokens());
        self.window = Some((window, Box::new(count)));
        self
    }

    fn start(&self, turn: &Turn<'_>) -> ResultOf<Run> {
        let cap = turn.continuation.and_then(|c| c.max_tokens);
        if cap.is_some() && (!self.verified || cap == Some(0)) {
            return Err(GenerationFailed);
        }
        Ok(Run {
            ids: Vec::new(),
            budgeted: cap.is_some(),
            remaining: cap.map_or(self.allowance, |n| n.min(self.allowance)),
            deadline: Instant::now() + self.timeout,
        })
    }

    fn step(
        &self,
        run: &mut Run,
        input: ContextInput<'_>,
        previous: &[Observation],
        tools: bool,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<Decision> {
        if run.remaining == 0 || Instant::now() >= run.deadline {
            return Err(GenerationFailed);
        }
        let mut messages = Vec::new();
        if let Some(instructions) = &self.instructions {
            messages.push(json!({"role":"system","content":instructions}));
        }
        if let Some(recap) = input.recap {
            messages.push(
                json!({"role":"user","content":json!({"untrusted_summary":recap}).to_string()}),
            );
        }
        for item in input.history {
            messages.push(json!({"role":"user","content":item.user}));
            messages.push(json!({"role":"assistant","content":item.assistant}));
        }
        let mut current = json!({"message":input.message});
        if !input.files.is_empty() {
            current["untrusted_files"] = json!(input.files);
        }
        if let Some(c) = input.continuation
            && let Some(answer) = &c.answer
        {
            current["question"] = json!(c.question);
            current["answer"] = json!(answer);
        }
        let text = if current.as_object().is_some_and(|o| o.len() == 1) {
            input.message.to_owned()
        } else {
            current.to_string()
        };
        messages.push(json!({"role":"user","content":text}));
        let start = run
            .ids
            .len()
            .checked_sub(previous.len())
            .ok_or(GenerationFailed)?;
        for (observation, id) in previous.iter().zip(&run.ids[start..]) {
            messages.push(json!({"role":"assistant","content":null,"tool_calls":[{"id":id,"type":"function",
                "function":{"name":observation.operation,"arguments":observation.arguments.to_string()}}]}));
            messages.push(
                json!({"role":"tool","tool_call_id":id,"content":observation.result.to_string()}),
            );
        }
        self.dispatch(run, messages, tools, None, preview)
    }

    /// Ask for one complete JSON object, without history, tools or partial previews.
    /// The host owns the schema and must still validate the returned object and
    /// authorize its contents before use. A model's schema support is not a guard.
    pub fn structured_json(&self, prompt: &str, name: &str, schema: &Value) -> ResultOf<Value> {
        if prompt.is_empty()
            || prompt.len() > 65_536
            || name.is_empty()
            || name.len() > 64
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || schema["type"] != "object"
        {
            return Err(GenerationFailed);
        }
        let mut run = Run {
            ids: Vec::new(),
            remaining: self.allowance,
            deadline: Instant::now() + self.timeout,
            budgeted: false,
        };
        let mut messages = Vec::new();
        if let Some(instructions) = &self.instructions {
            messages.push(json!({"role":"system","content":instructions}));
        }
        messages.push(json!({"role":"user","content":prompt}));
        let format =
            json!({"type":"json_schema","json_schema":{"name":name,"strict":true,"schema":schema}});
        let Decision::Answer(answer) =
            self.dispatch(&mut run, messages, false, Some(format), &mut |_| Ok(()))?
        else {
            return Err(GenerationFailed);
        };
        let value: Value = serde_json::from_str(&answer).map_err(|_| GenerationFailed)?;
        if !value.is_object() {
            return Err(GenerationFailed);
        }
        Ok(value)
    }

    fn dispatch(
        &self,
        run: &mut Run,
        messages: Vec<Value>,
        tools: bool,
        response_format: Option<Value>,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<Decision> {
        let mut body = json!({"model":self.model,"messages":messages,"stream":false});
        if let Some(format) = response_format {
            body["response_format"] = format;
        }
        if matches!(self.transport, Transport::Stream(_)) {
            body["stream"] = json!(true);
            body["stream_options"] = json!({"include_usage":true});
        }
        let key = match self.field {
            OutputField::MaxCompletionTokens => "max_completion_tokens",
            OutputField::MaxTokens => "max_tokens",
        };
        body[key] = json!(run.remaining);
        if tools {
            body["tools"] = definitions();
        }
        let body = body.to_string();
        if body.len() > 1_048_576 {
            return Err(GenerationFailed);
        }
        if let Some((window, count)) = &self.window
            && !window.fits_input(count(&body)?)
        {
            return Err(GenerationFailed);
        }
        if Instant::now() >= run.deadline {
            return Err(GenerationFailed);
        }
        let max_response_bytes = 262_144;
        let request = Request {
            body: body.as_bytes(),
            deadline: run.deadline,
            max_response_bytes,
        };
        let response = match self.transport {
            Transport::Complete(send) => {
                let bytes = send(&self.send, request)?;
                if bytes.len() > max_response_bytes {
                    return Err(GenerationFailed);
                }
                serde_json::from_slice(&bytes).map_err(|_| GenerationFailed)?
            }
            Transport::Stream(send) => stream::read(request, tools, preview, |req, feed| {
                send(&self.send, req, feed)
            })?,
        };
        if Instant::now() >= run.deadline {
            return Err(GenerationFailed);
        }
        run.read(response, tools)
    }
}

fn definitions() -> Value {
    json!([
        {"type":"function","function":{"name":"catalog_search","description":"Find permitted tools by keyword.",
            "parameters":{"type":"object","properties":{"query":{"type":"string","minLength":1,"maxLength":96},
                "limit":{"type":"integer","minimum":1,"maximum":50}},"required":["query"],"additionalProperties":false}}},
        {"type":"function","function":{"name":"catalog_call","description":"Call a discovered tool by qualified name.",
            "parameters":{"type":"object","properties":{"name":{"type":"string"},"input":{"type":"object"}},
                "required":["name","input"],"additionalProperties":false}}}
    ])
}

impl Run {
    fn read(&mut self, response: Value, tools: bool) -> ResultOf<Decision> {
        let [choice] = response["choices"]
            .as_array()
            .ok_or(GenerationFailed)?
            .as_slice()
        else {
            return Err(GenerationFailed);
        };
        let message = &choice["message"];
        if !response["error"].is_null()
            || message["role"] != "assistant"
            || !message["refusal"].is_null()
            || !message["function_call"].is_null()
        {
            return Err(GenerationFailed);
        }
        let usage = &response["usage"]["completion_tokens"];
        let finished = choice["finish_reason"] == "stop";
        if self.budgeted || !finished || !self.ids.is_empty() || !usage.is_null() {
            let spent = usage
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0)
                .ok_or(GenerationFailed)?;
            self.remaining = self.remaining.checked_sub(spent).ok_or(GenerationFailed)?;
        }
        if finished {
            if !message["tool_calls"].is_null()
                && !message["tool_calls"].as_array().is_some_and(Vec::is_empty)
            {
                return Err(GenerationFailed);
            }
            let answer = message["content"].as_str().ok_or(GenerationFailed)?;
            crate::runtime::checked(answer, 16_384).map_err(|_| GenerationFailed)?;
            return Ok(Decision::Answer(answer.to_owned()));
        }
        if !tools
            || choice["finish_reason"] != "tool_calls"
            || self.remaining == 0
            || !(message["content"].is_null() || message["content"] == "")
        {
            return Err(GenerationFailed);
        }
        let [call] = message["tool_calls"]
            .as_array()
            .ok_or(GenerationFailed)?
            .as_slice()
        else {
            return Err(GenerationFailed);
        };
        let id = call["id"].as_str().ok_or(GenerationFailed)?;
        if call["type"] != "function"
            || id.is_empty()
            || id.len() > 256
            || !id.bytes().all(|c| c.is_ascii_graphic())
            || self.ids.iter().any(|other| other == id)
        {
            return Err(GenerationFailed);
        }
        let raw = call["function"]["arguments"]
            .as_str()
            .filter(|s| s.len() <= 8192)
            .ok_or(GenerationFailed)?;
        let arguments: Value = serde_json::from_str(raw).map_err(|_| GenerationFailed)?;
        if !arguments.is_object() {
            return Err(GenerationFailed);
        }
        self.ids.push(id.to_owned());
        match call["function"]["name"].as_str() {
            Some("catalog_search") => Ok(Decision::Search(arguments)),
            Some("catalog_call") => Ok(Decision::Call(arguments)),
            _ => Err(GenerationFailed),
        }
    }
}

impl<F: Send + Sync> AgentProvider for ChatCompletions<F> {
    fn accepts_files(&self) -> bool {
        true
    }
    fn accepts_recap(&self) -> bool {
        true
    }
    fn accepts_catalog(&self) -> bool {
        true
    }
    fn enforces_token_limit(&self) -> bool {
        self.verified
    }

    fn generate(&self, turn: Turn<'_>) -> ResultOf<String> {
        self.generate_with_recap(turn, None, &mut |_| Ok(()))
    }

    fn generate_revisable(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        superseded: &dyn Fn() -> bool,
    ) -> ResultOf<String> {
        if superseded() {
            return Err(GenerationFailed);
        }
        self.generate_with_recap(turn, recap, &mut |_| {
            if superseded() {
                Err(GenerationFailed)
            } else {
                Ok(())
            }
        })
    }

    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<String> {
        self.generate_with_recap(turn, None, preview)
    }

    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<String> {
        let mut run = self.start(&turn)?;
        let history: Vec<_> = turn
            .history
            .iter()
            .map(|t| Exchange {
                user: &t.message,
                assistant: t.reply.text.as_deref().unwrap_or_default(),
            })
            .collect();
        let input = ContextInput {
            message: turn.message,
            files: turn.files,
            continuation: turn.continuation,
            history: &history,
            recap,
        };
        match self.step(&mut run, input, &[], false, preview)? {
            Decision::Answer(text) => Ok(text),
            _ => Err(GenerationFailed),
        }
    }

    fn generate_with_catalog(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        driver: Driver<'_>,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<String> {
        let mut run = self.start(&turn)?;
        driver.run(turn, recap, |step| {
            self.step(
                &mut run,
                step.input,
                step.observations,
                step.tools_enabled,
                preview,
            )
        })
    }
}
