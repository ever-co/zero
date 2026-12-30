//! 075. Fit private model input after routing. Never alter the stored transcript.
use crate::{AgentProvider, Attachment, Continuation, Error, Exchange, GenerationFailed, Turn};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TokenWindow {
    allowance: u32,
    output_tokens: u32,
}

impl TokenWindow {
    /// Reserve a fixed reply and protocol allowance. Bind the provider's actual
    /// output limit to output_tokens independently of this local input calculation.
    pub fn new(
        capacity_tokens: u32,
        output_tokens: u32,
        overhead_tokens: u32,
    ) -> Result<Self, Error> {
        if capacity_tokens > i32::MAX as u32 || output_tokens == 0 {
            return Err(Error::Invalid);
        }
        let allowance = capacity_tokens
            .checked_sub(output_tokens)
            .and_then(|n| n.checked_sub(overhead_tokens))
            .filter(|n| *n > 0)
            .ok_or(Error::Invalid)?;
        Ok(Self {
            allowance,
            output_tokens,
        })
    }
    /// Allow a complete positive input count after reserving framing and reply tokens.
    pub fn fits_input(self, count: u32) -> bool {
        count > 0 && count <= self.allowance
    }

    pub fn output_tokens(self) -> u32 {
        self.output_tokens
    }
}

/// A read-only local tokenizer sees the candidate, never the owner's receipts.
pub struct ContextInput<'a> {
    pub message: &'a str,
    pub files: &'a [Attachment],
    pub continuation: Option<&'a Continuation>,
    pub history: &'a [Exchange<'a>],
    pub recap: Option<&'a str>,
}

/// Wrap each route individually to use the tokenizer and capacity of the chosen model.
pub struct WindowedAgent<P, C> {
    provider: P,
    window: TokenWindow,
    count: C,
}

impl<P: AgentProvider, C> WindowedAgent<P, C>
where
    C: Fn(&ContextInput<'_>) -> Result<u32, GenerationFailed> + Send + Sync,
{
    pub fn new(provider: P, window: TokenWindow, count: C) -> Self {
        Self {
            provider,
            window,
            count,
        }
    }

    fn fit<'a>(
        &self,
        mut turn: Turn<'a>,
        mut recap: Option<&'a str>,
    ) -> Result<(Turn<'a>, Option<&'a str>), GenerationFailed> {
        if turn.history.len() > 64 {
            return Err(GenerationFailed);
        }
        let history: Vec<_> = turn
            .history
            .iter()
            .map(|t| Exchange {
                user: &t.message,
                assistant: t.reply.text.as_deref().unwrap_or_default(),
            })
            .collect();
        let mut start = 0;
        loop {
            let cost = (self.count)(&ContextInput {
                message: turn.message,
                files: turn.files,
                continuation: turn.continuation,
                history: &history[start..],
                recap,
            })?;
            if cost == 0 {
                return Err(GenerationFailed);
            }
            if cost <= self.window.allowance {
                turn.history = &turn.history[start..];
                return Ok((turn, recap));
            }
            if recap.take().is_none() {
                if start == history.len() {
                    return Err(GenerationFailed);
                }
                start += 1;
            }
        }
    }
}

impl<P: AgentProvider, C> AgentProvider for WindowedAgent<P, C>
where
    C: Fn(&ContextInput<'_>) -> Result<u32, GenerationFailed> + Send + Sync,
{
    #[cfg(feature = "catalog")]
    fn accepts_catalog(&self) -> bool {
        self.provider.accepts_catalog()
    }

    #[cfg(feature = "catalog")]
    fn generate_with_catalog(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        driver: crate::catalog::Driver<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let (turn, recap) = self.fit(turn, recap)?;
        self.provider
            .generate_with_catalog(turn, recap, driver, preview)
    }

    fn accepts_files(&self) -> bool {
        self.provider.accepts_files()
    }
    fn accepts_recap(&self) -> bool {
        self.provider.accepts_recap()
    }
    fn enforces_token_limit(&self) -> bool {
        self.provider.enforces_token_limit()
    }

    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        self.provider.generate(self.fit(turn, None)?.0)
    }
    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        self.provider
            .generate_with_progress(self.fit(turn, None)?.0, preview)
    }
    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let (turn, recap) = self.fit(turn, recap)?;
        self.provider.generate_with_recap(turn, recap, preview)
    }
    fn generate_revisable(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        superseded: &dyn Fn() -> bool,
    ) -> Result<String, GenerationFailed> {
        if superseded() {
            return Err(GenerationFailed);
        }
        let (turn, recap) = self.fit(turn, recap)?;
        if superseded() {
            return Err(GenerationFailed);
        }
        self.provider.generate_revisable(turn, recap, superseded)
    }
}
