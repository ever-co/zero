//! Scoped conversations. The host supplies identity, storage and an agent provider.
//! All generated responses are untrusted text.
#![forbid(unsafe_code)]

pub mod cards;
#[cfg(feature = "catalog")]
pub mod catalog;
pub mod channel_documents;
#[cfg(feature = "chat")]
pub mod chat;
pub mod controls;
#[cfg(feature = "session-data")]
pub mod data;
#[cfg(feature = "editor")]
pub mod editor;
pub mod evaluations;
#[cfg(any(feature = "chat", feature = "task-peer"))]
mod event_stream;
pub mod events;
mod files;
mod interaction;
#[cfg(feature = "catalog")]
pub mod mounts;
#[cfg(feature = "task-peer")]
pub mod peer;
#[cfg(feature = "catalog")]
pub mod programs;
mod provider;
#[cfg(feature = "queues")]
pub mod queues;
#[cfg(feature = "recall")]
pub mod recall;
mod receipt_check;
pub use receipt_check::{ReceiptCheck, compare_receipts};
mod recap;
pub mod records;
pub use recap::{Exchange, HistoryRecap};
mod route;
mod runtime;
pub mod sandboxes;
#[cfg(feature = "schedules")]
pub mod schedules;
#[cfg(feature = "catalog")]
pub mod selection;
#[cfg(feature = "sqlite")]
mod sqlite;
mod store;
#[cfg(feature = "subscriptions")]
pub mod subscriptions;
pub mod tasks;
pub mod telemetry;
#[cfg(feature = "tokenizer")]
mod tokenizer;
#[cfg(feature = "tokenizer")]
pub use tokenizer::TextEncoding;
mod window;
pub use window::{ContextInput, TokenWindow, WindowedAgent};
pub mod workspace;

pub use files::{Attachment, FileInfo, FileInput, validate_files};
pub use interaction::{
    Answer, Choice, Continuation, InputKind, InputRequest, Interaction, InteractionContext,
    InteractionPolicy,
};
pub use provider::{AgentProvider, ExtractiveAgent, GenerationFailed, Turn};
pub use route::{RouteContext, RoutedAgent};
pub use runtime::{
    ConversationPhase, ConversationView, DisplayPrompt, Error, Inspection, Progress,
    ProgressStatus, Reply, Runtime, Scope, Status, SteeringContext, TranscriptTurn, TurnView,
};
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteStore;
pub use store::{MemoryStore, SessionRecord, SessionStore};
