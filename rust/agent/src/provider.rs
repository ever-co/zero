//! Generation receives private context as data, never caller identity or grants.
use crate::TranscriptTurn;
use std::collections::BTreeSet;

pub struct Turn<'a> {
    pub message: &'a str,
    pub receipt: &'a str,
    /// Untrusted evidence for this generation only. Never resolve a filename.
    pub files: &'a [crate::Attachment],
    /// Optional untrusted answer and host-approved ceiling for this turn only.
    pub continuation: Option<&'a crate::Continuation>,
    /// Completed, retained prior exchanges, oldest first. Defaults to at most eight.
    pub history: &'a [TranscriptTurn],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct GenerationFailed;

pub trait AgentProvider: Send + Sync {
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed>;

    #[cfg(feature = "catalog")]
    fn accepts_catalog(&self) -> bool {
        false
    }

    #[cfg(feature = "catalog")]
    fn generate_with_catalog(
        &self,
        _turn: Turn<'_>,
        _recap: Option<&str>,
        _driver: crate::catalog::Driver<'_>,
        _preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        Err(GenerationFailed)
    }

    /// Called only when the host explicitly enables repeatable text generation.
    /// Check superseded during expensive work to stop an obsolete attempt early.
    /// The runtime independently fences the final result with the stored revision.
    fn generate_revisable(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        superseded: &dyn Fn() -> bool,
    ) -> Result<String, GenerationFailed> {
        if superseded() {
            return Err(GenerationFailed);
        }
        self.generate_with_recap(turn, recap, &mut |_| Ok(()))
    }

    /// Hosts must explicitly opt in to file processing.
    fn accepts_files(&self) -> bool {
        false
    }

    /// Budget continuations are rejected unless the provider enforces the ceiling.
    fn enforces_token_limit(&self) -> bool {
        false
    }

    fn accepts_recap(&self) -> bool {
        false
    }

    /// A separate untrusted summary, never a new message or an instruction.
    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        if recap.is_some() {
            return Err(GenerationFailed);
        }
        self.generate_with_progress(turn, preview)
    }

    /// Opt in by reporting complete replacement previews of display text only.
    /// Stop on callback failure. Settlement still requires a successful return.
    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        _preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        self.generate(turn)
    }
}

impl<F> AgentProvider for F
where
    F: Fn(Turn<'_>) -> Result<String, GenerationFailed> + Send + Sync,
{
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        self(turn)
    }
}

/// A deterministic, offline extractive question-answering provider. It selects
/// the sentence with the most distinct query terms, breaking ties in source order.
pub struct ExtractiveAgent {
    sentences: Vec<(String, BTreeSet<String>)>,
}

fn terms(text: &str) -> BTreeSet<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.chars().count() > 2)
        .map(str::to_lowercase)
        .filter(|s| {
            !matches!(
                s.as_str(),
                "the" | "what" | "when" | "where" | "does" | "and" | "how"
            )
        })
        .collect()
}

impl ExtractiveAgent {
    pub fn new<S: AsRef<str>>(passages: impl IntoIterator<Item = S>) -> Self {
        let mut sentences = Vec::new();
        for passage in passages {
            for sentence in passage
                .as_ref()
                .split_inclusive(['.', '?', '!'])
                .map(str::trim)
            {
                if !sentence.is_empty() {
                    sentences.push((sentence.to_owned(), terms(sentence)));
                }
            }
        }
        Self { sentences }
    }
}

impl AgentProvider for ExtractiveAgent {
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        let query = terms(turn.message);
        let mut best = "No matching passage.";
        let mut score = 0;
        for (sentence, words) in &self.sentences {
            let matches = words.intersection(&query).count();
            if matches > score {
                score = matches;
                best = sentence;
            }
        }
        Ok(best.to_owned())
    }
}
