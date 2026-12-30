//! Spec 071. Typed measurements with a bounded non-blocking handoff to a host worker.
use crate::{Reply, Status};
use serde::{Deserialize, Serialize};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum Operation {
    #[serde(rename = "stage.ingress")]
    StageIngress,
    #[serde(rename = "stage.resolve")]
    StageResolve,
    #[serde(rename = "stage.ground")]
    StageGround,
    #[serde(rename = "stage.generate")]
    StageGenerate,
    #[serde(rename = "stage.validate")]
    StageValidate,
    #[serde(rename = "stage.project")]
    StageProject,
    #[serde(rename = "stage.persist")]
    StagePersist,
    #[serde(rename = "stage.cache")]
    StageCache,
    #[serde(rename = "cache.lookup")]
    CacheLookup,
    #[serde(rename = "cache.write")]
    CacheWrite,
    #[serde(rename = "runtime.active")]
    RuntimeActive,
    #[serde(rename = "runtime.boot")]
    RuntimeBoot,
    #[serde(rename = "runtime.request")]
    RuntimeRequest,
    #[serde(rename = "runtime.teardown")]
    RuntimeTeardown,
    #[serde(rename = "conversation.send")]
    ConversationSend,
    #[serde(rename = "conversation.sendFiles")]
    ConversationSendFiles,
    #[serde(rename = "conversation.respond")]
    ConversationRespond,
    #[serde(rename = "conversation.withdraw")]
    ConversationWithdraw,
    #[serde(rename = "conversation.cancel")]
    ConversationCancel,
    #[serde(rename = "conversation.inspect")]
    ConversationInspect,
    #[serde(rename = "conversation.progress")]
    ConversationProgress,
    #[serde(rename = "conversation.recover")]
    ConversationRecover,
    #[serde(rename = "conversation.clear")]
    ConversationClear,
    #[serde(rename = "conversation.compact")]
    ConversationCompact,
    #[serde(rename = "conversation.prewarm")]
    ConversationPrewarm,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Outcome {
    Ok,
    Completed,
    Cancelled,
    Failed,
    AwaitingInput,
    Unknown,
    Missing,
    Error,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum Latency {
    #[serde(rename = "under_100ms")]
    Under100ms,
    #[serde(rename = "100ms_to_1s")]
    Under1s,
    #[serde(rename = "1s_to_10s")]
    Under10s,
    #[serde(rename = "at_least_10s")]
    AtLeast10s,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub operation: Operation,
    pub outcome: Outcome,
    pub latency: Latency,
}

impl Observation {
    pub fn new(operation: Operation, outcome: Outcome, elapsed: Duration) -> Self {
        let latency = match elapsed.as_millis() {
            0..100 => Latency::Under100ms,
            100..1000 => Latency::Under1s,
            1000..10000 => Latency::Under10s,
            _ => Latency::AtLeast10s,
        };
        Self {
            operation,
            outcome,
            latency,
        }
    }
}

pub struct Measurements {
    writer: SyncSender<Observation>,
    dropped: u64,
}

impl Measurements {
    /// Drain the receiver on the host's own worker. Never block the request on an exporter.
    pub fn bounded(capacity: usize) -> Option<(Self, Receiver<Observation>)> {
        if !(1..=1024).contains(&capacity) {
            return None;
        }
        let (writer, reader) = mpsc::sync_channel(capacity);
        Some((Self { writer, dropped: 0 }, reader))
    }
    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    pub fn emit(&mut self, event: Observation) {
        if self.writer.try_send(event).is_err() {
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    /// The caller retains the original result, including errors, without exporting it.
    pub fn reply<E>(
        &mut self,
        operation: Operation,
        run: impl FnOnce() -> Result<Reply, E>,
    ) -> Result<Reply, E> {
        let start = Instant::now();
        let reply = run();
        let outcome = match &reply {
            Ok(reply) => match reply.status {
                Status::Completed => Outcome::Completed,
                Status::Failed => Outcome::Failed,
                Status::Cancelled => Outcome::Cancelled,
                Status::AwaitingInput => Outcome::AwaitingInput,
            },
            Err(_) => Outcome::Error,
        };
        self.emit(Observation::new(operation, outcome, start.elapsed()));
        reply
    }
}
