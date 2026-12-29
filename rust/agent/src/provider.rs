//! Generation receives private context as data, never caller identity or grants.
use crate::TranscriptTurn;
use std::collections::BTreeSet;

pub struct Turn<'a> {
    pub message: &'a str,
    pub receipt: &'a str,
    /// Up to eight completed, retained prior exchanges, oldest first.
    pub history: &'a [TranscriptTurn],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct GenerationFailed;

pub trait AgentProvider: Send + Sync {
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed>;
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
