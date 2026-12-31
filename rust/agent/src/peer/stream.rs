//! Pull backpressure is controlled by the consumer. Discard incomplete results.
use super::{
    Error, Instant, Mode, Operation, Peer, Result, STREAM_LIMIT, State, TEXT_LIMIT, Value, View,
    check_time, field, json, parts, require, rpc,
};
use crate::event_stream::Decoder;

#[derive(Default)]
struct Assembly {
    identity: Option<(String, String)>,
    artifacts: Vec<(String, String, bool)>,
    frames: u16,
}

impl Assembly {
    fn record(&mut self, artifact: &Value, append: bool, last: bool) -> Result<()> {
        let id = field(artifact, "artifactId")?;
        let text = parts(artifact)?;
        if let Some((_, value, closed)) = self.artifacts.iter_mut().find(|(k, _, _)| k == id) {
            if append {
                require(!*closed)?;
                value.push_str(&text);
            } else {
                *value = text;
            }
            *closed = last;
        } else {
            require(!append && self.artifacts.len() < 16)?;
            self.artifacts.push((id.to_owned(), text, last));
        }
        require(
            self.artifacts
                .iter()
                .map(|(_, v, _)| v.len() + 1)
                .sum::<usize>()
                <= TEXT_LIMIT + 1,
        )
    }

    fn event(&mut self, mut result: Value) -> Result<Option<Value>> {
        self.frames += 1;
        require(self.frames <= 512)?;
        require(
            ["task", "message", "artifactUpdate", "statusUpdate"]
                .iter()
                .filter(|&&key| result.get(key).is_some())
                .count()
                == 1,
        )?;
        let Some((id, context)) = &self.identity else {
            let task = result["task"].take();
            self.identity = Some((
                field(&task, "id")?.into(),
                field(&task, "contextId")?.into(),
            ));
            if !task["artifacts"].is_null() {
                let list = task["artifacts"].as_array().ok_or(Error::Invalid)?;
                require(list.len() <= 16)?;
                for a in list {
                    self.record(a, false, false)?;
                }
            }
            return Ok(Some(task));
        };
        let artifact = result.get("artifactUpdate");
        let update = artifact.unwrap_or(&result["statusUpdate"]);
        require(field(update, "taskId")? == id && field(update, "contextId")? == context)?;
        if let Some(entry) = artifact {
            let flag = |name: &str| {
                entry
                    .get(name)
                    .map_or(Ok(false), |v| v.as_bool().ok_or(Error::Invalid))
            };
            self.record(&entry["artifact"], flag("append")?, flag("lastChunk")?)?;
            return Ok(None);
        }
        let status = &update["status"];
        let mut task = json!({"id":id,"contextId":context,"status":status});
        if State::parse(status)? == State::Completed {
            task["artifacts"] = Value::Array(
                self.artifacts
                    .iter()
                    .map(|(_, value, _)| json!({"parts":[{"text":value}]}))
                    .collect(),
            );
        }
        Ok(Some(task))
    }
}

impl Peer<'_> {
    /// Stream a message or subscribe to an existing task with Get. A subscription
    /// stays open through a question. Return false to stop observing, without cancelling work.
    pub fn stream(&self, op: Operation<'_>, mut accept: impl FnMut(&View) -> bool) -> Result<View> {
        let deadline = Instant::now() + self.options.timeout;
        let (id, mut response) = self.open(op, Mode::Stream, deadline)?;
        let mut decoder = Decoder::default();
        let mut state = Assembly::default();
        let mut remaining = STREAM_LIMIT;
        let mut buf = [0; 8192];
        let mut settled = None;
        for _ in 0..32_768 {
            check_time(deadline)?;
            let n = response.read(&mut buf).map_err(|_| Error::Unavailable)?;
            if n == 0 {
                require(decoder.at_boundary())?;
                return Err(Error::Unavailable);
            }
            remaining = remaining.checked_sub(n).ok_or(Error::Invalid)?;
            // Stop at the settlement boundary even when a read contains several events.
            let decoded = decoder.push(&buf[..n], Error::Invalid, &mut |data| {
                check_time(deadline)?;
                let first = state.identity.is_none();
                let Some(task) = state.event(rpc(data.as_bytes(), &id)?)? else {
                    return Ok(());
                };
                let view = self.project(op, &task)?;
                let paused = matches!(view.state, State::Input | State::SignIn);
                if paused && first && matches!(op, Operation::Answer(..)) {
                    return Ok(());
                }
                check_time(deadline)?;
                if !accept(&view) {
                    return Err(Error::Interrupted);
                }
                if !(matches!(view.state, State::Queued | State::Working)
                    || paused && matches!(op, Operation::Get(_)))
                {
                    settled = Some(view);
                    return Err(Error::Interrupted);
                }
                Ok(())
            });
            if let Some(view) = settled {
                check_time(deadline)?;
                return Ok(view);
            }
            decoded?;
        }
        Err(Error::Invalid)
    }
}
