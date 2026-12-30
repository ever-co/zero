//! Decode one event stream. The ordinary response reader applies the same
//! decision, call ID and accounting checks after the transport has succeeded.
use super::{Feed, GenerationFailed, Instant, Request, ResultOf, Value, json};

pub(super) fn read(
    request: Request<'_>,
    tools: bool,
    preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    send: impl FnOnce(Request<'_>, &mut Feed<'_>) -> ResultOf<()>,
) -> ResultOf<Value> {
    let deadline = request.deadline;
    let mut left = request.max_response_bytes;
    let mut decoder = Decoder::default();
    let mut response = Response::default();
    let mut failed = false;
    send(request, &mut |bytes| {
        if failed || Instant::now() >= deadline || bytes.len() > left {
            failed = true;
            return Err(GenerationFailed);
        }
        // Latch every error even when a host ignores the callback result.
        failed = true;
        left -= bytes.len();
        decoder.push(bytes, &mut |data| {
            if Instant::now() >= deadline {
                return Err(GenerationFailed);
            }
            response.event(data, tools, preview)
        })?;
        failed = false;
        Ok(())
    })?;
    if failed || !decoder.line.is_empty() || !decoder.data.is_empty() || !response.done {
        return Err(GenerationFailed);
    }
    Ok(response.into_completion())
}

#[derive(Default)]
struct Decoder {
    started: bool,
    cr: bool,
    line: Vec<u8>,
    data: String,
}

impl Decoder {
    fn push(&mut self, bytes: &[u8], event: &mut dyn FnMut(&str) -> ResultOf<()>) -> ResultOf<()> {
        for &byte in bytes {
            let skip = self.cr && byte == b'\n';
            self.cr = byte == b'\r';
            if skip {
                continue;
            }
            if byte != b'\r' && byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let mut line = std::str::from_utf8(&self.line).map_err(|_| GenerationFailed)?;
            if !self.started {
                line = line.strip_prefix('\u{feff}').unwrap_or(line);
                self.started = true;
            }
            if line.is_empty() {
                if !self.data.is_empty() {
                    self.data.pop();
                    event(&self.data)?;
                    self.data.clear();
                }
            } else {
                let (field, value) = line.split_once(':').unwrap_or((line, ""));
                let value = value.strip_prefix(' ').unwrap_or(value);
                match field {
                    "data" => {
                        self.data.push_str(value);
                        self.data.push('\n');
                    }
                    "event" if !matches!(value, "" | "message") => return Err(GenerationFailed),
                    _ => {}
                }
            }
            self.line.clear();
        }
        Ok(())
    }
}

#[derive(Default)]
struct Response {
    id: Option<String>,
    model: Option<String>,
    text: String,
    tool: Option<Call>,
    finish: Option<String>,
    usage: Value,
    done: bool,
}

struct Call {
    id: String,
    name: String,
    arguments: String,
}

fn stable(stored: &mut Option<String>, value: &Value) -> ResultOf<()> {
    if !value.is_null() {
        let s = value
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or(GenerationFailed)?;
        if let Some(old) = stored {
            if old != s {
                return Err(GenerationFailed);
            }
        } else {
            *stored = Some(s.to_owned());
        }
    }
    Ok(())
}

impl Response {
    fn event(
        &mut self,
        data: &str,
        tools: bool,
        preview: &mut dyn FnMut(&str) -> ResultOf<()>,
    ) -> ResultOf<()> {
        if self.done {
            return Err(GenerationFailed);
        }
        if data == "[DONE]" {
            self.done = self.finish.is_some();
            return self.done.then_some(()).ok_or(GenerationFailed);
        }
        let chunk: Value = serde_json::from_str(data).map_err(|_| GenerationFailed)?;
        if !chunk["error"].is_null() || !self.usage.is_null() {
            return Err(GenerationFailed);
        }
        stable(&mut self.id, &chunk["id"])?;
        stable(&mut self.model, &chunk["model"])?;
        let choices = chunk["choices"].as_array().ok_or(GenerationFailed)?;
        match choices.as_slice() {
            [] if self.finish.is_some() && !chunk["usage"].is_null() => {}
            [choice] if self.finish.is_none() && choice["index"] == 0 => {
                let delta = &choice["delta"];
                if !delta.is_object()
                    || (!delta["role"].is_null() && delta["role"] != "assistant")
                    || !delta["refusal"].is_null()
                    || !delta["function_call"].is_null()
                    || !choice["error"].is_null()
                    || !delta["error"].is_null()
                {
                    return Err(GenerationFailed);
                }
                let before = self.text.len();
                if !delta["content"].is_null() {
                    self.text
                        .push_str(delta["content"].as_str().ok_or(GenerationFailed)?);
                    if self.text.len() > 16_384 || self.tool.is_some() && !self.text.is_empty() {
                        return Err(GenerationFailed);
                    }
                }
                if !delta["tool_calls"].is_null() {
                    let calls = delta["tool_calls"].as_array().ok_or(GenerationFailed)?;
                    match calls.as_slice() {
                        [] => {}
                        [call] if tools && self.text.is_empty() => self.fragment(call)?,
                        _ => return Err(GenerationFailed),
                    }
                }
                let finish = &choice["finish_reason"];
                if !finish.is_null() {
                    let expected = if self.tool.is_some() {
                        "tool_calls"
                    } else {
                        "stop"
                    };
                    if finish != expected {
                        return Err(GenerationFailed);
                    }
                    self.finish = Some(expected.into());
                }
                // A step with access to tools might still be an intermediate draft.
                if !tools && self.text.len() > before && !self.text.trim().is_empty() {
                    preview(&self.text)?;
                }
            }
            _ => return Err(GenerationFailed),
        }
        if !chunk["usage"].is_null() {
            if self.finish.is_none()
                || !chunk["usage"]["completion_tokens"]
                    .as_u64()
                    .is_some_and(|n| n > 0)
            {
                return Err(GenerationFailed);
            }
            self.usage = chunk["usage"].clone();
        }
        Ok(())
    }

    fn fragment(&mut self, part: &Value) -> ResultOf<()> {
        let f = &part["function"];
        if part["index"] != 0 || !f.is_object() {
            return Err(GenerationFailed);
        }
        if self.tool.is_none() {
            if part["type"] != "function" {
                return Err(GenerationFailed);
            }
            let name = f["name"].as_str().ok_or(GenerationFailed)?;
            if !matches!(name, "catalog_search" | "catalog_call") {
                return Err(GenerationFailed);
            }
            self.tool = Some(Call {
                id: part["id"].as_str().ok_or(GenerationFailed)?.into(),
                name: name.into(),
                arguments: String::new(),
            });
        }
        let call = self.tool.as_mut().ok_or(GenerationFailed)?;
        if (!part["id"].is_null() && part["id"] != call.id)
            || (!part["type"].is_null() && part["type"] != "function")
            || (!f["name"].is_null() && f["name"] != call.name)
        {
            return Err(GenerationFailed);
        }
        if !f["arguments"].is_null() {
            call.arguments
                .push_str(f["arguments"].as_str().ok_or(GenerationFailed)?);
            if call.arguments.len() > 8192 {
                return Err(GenerationFailed);
            }
        }
        Ok(())
    }

    fn into_completion(self) -> Value {
        let mut message = json!({"role":"assistant","content":self.text});
        if let Some(call) = self.tool {
            message["tool_calls"] = json!([{"id":call.id,"type":"function",
                "function":{"name":call.name,"arguments":call.arguments}}]);
        }
        json!({"choices":[{"message":message,"finish_reason":self.finish}],"usage":self.usage})
    }
}
