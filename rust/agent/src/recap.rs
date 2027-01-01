//! 063 FR-011–013. Summaries are ephemeral context, independent of stored replies.
use crate::runtime::{escaped_bytes, exchange_bytes};
use crate::{Error, TranscriptTurn};

pub struct Exchange<'a> {
    pub user: &'a str,
    pub assistant: &'a str,
}

type Summarize = dyn Fn(&[Exchange<'_>], usize) -> Option<String> + Send + Sync;

pub struct HistoryRecap {
    pub(crate) recent: usize,
    max_bytes: usize,
    summarize: Box<Summarize>,
}

impl HistoryRecap {
    /// Keep a suffix of exact exchanges. The local default extracts opening snippets.
    pub fn new(recent: usize, max_bytes: usize) -> Result<Self, Error> {
        if !(1..=8).contains(&recent) || !(3..=8192).contains(&max_bytes) {
            return Err(Error::Invalid);
        }
        Ok(Self {
            recent,
            max_bytes,
            summarize: Box::new(extract),
        })
    }

    /// Return None if the local summarizer is unavailable. No provider is called implicitly.
    pub fn with_summarizer(
        mut self,
        summarize: impl Fn(&[Exchange<'_>], usize) -> Option<String> + Send + Sync + 'static,
    ) -> Self {
        self.summarize = Box::new(summarize);
        self
    }

    pub(crate) fn apply(&self, newest: &[TranscriptTurn], bytes: usize) -> Option<(usize, String)> {
        if newest.len() <= self.recent {
            return None;
        }
        let size = newest[..self.recent]
            .iter()
            .map(exchange_bytes)
            .sum::<usize>()
            + self.recent
            + 1;
        let budget = self.max_bytes.min(bytes.saturating_sub(size));
        if budget < 3 {
            return None;
        }
        let mut cost = 2;
        let mut older = Vec::new();
        for turn in newest[self.recent..].iter().take(32) {
            let next = cost + usize::from(!older.is_empty()) + exchange_bytes(turn);
            if next > 65536 {
                break;
            }
            cost = next;
            older.push(Exchange {
                user: &turn.message,
                assistant: turn.reply.text.as_deref().unwrap_or_default(),
            });
        }
        if older.is_empty() {
            return None;
        }
        older.reverse();
        let value = (self.summarize)(&older, budget)?;
        if value.len() > budget || value.trim().is_empty() || value.contains('\0') {
            return None;
        }
        let length = 2 + escaped_bytes(&value);
        (length <= budget && length < cost).then_some((self.recent, value))
    }
}

fn extract(older: &[Exchange<'_>], budget: usize) -> Option<String> {
    let mut summary = String::new();
    for pair in older.iter().rev() {
        let mut snippet = String::new();
        for ch in pair.assistant.chars().take(96) {
            if matches!(ch, '\r' | '\n') {
                break;
            }
            snippet.push(ch);
            if matches!(ch, '.' | '?' | '!') {
                break;
            }
        }
        if snippet.trim().is_empty() {
            continue;
        }
        if !summary.is_empty() {
            snippet.push('\n');
            snippet.push_str(&summary);
        }
        if 2 + escaped_bytes(&snippet) > budget {
            break;
        }
        summary = snippet;
    }
    (!summary.is_empty()).then_some(summary)
}
