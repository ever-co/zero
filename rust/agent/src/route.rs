//! 063 FR-010. A host-owned route chooses an approved provider for one generation.
use crate::{AgentProvider, Error, GenerationFailed, Turn};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RouteContext {
    pub message_bytes: usize,
    pub history_turns: usize,
    pub files: usize,
    pub continuing: bool,
}

/// Bind the selector and provider roster to the authenticated host.
/// Routing is independent of model output and there is no implicit fallback.
pub struct RoutedAgent<F> {
    providers: BTreeMap<String, Box<dyn AgentProvider>>,
    select: F,
}

impl<F> RoutedAgent<F>
where
    F: Fn(RouteContext) -> Result<String, GenerationFailed> + Send + Sync,
{
    pub fn new(
        choices: impl IntoIterator<Item = (String, Box<dyn AgentProvider>)>,
        select: F,
    ) -> Result<Self, Error> {
        let mut providers = BTreeMap::new();
        for (name, provider) in choices {
            if name.trim().is_empty()
                || name.trim() != name
                || name.len() > 512
                || providers.len() >= 64
                || providers.insert(name, provider).is_some()
            {
                return Err(Error::Invalid);
            }
        }
        if providers.is_empty() {
            return Err(Error::Invalid);
        }
        Ok(Self { providers, select })
    }

    fn route(&self, turn: &Turn<'_>) -> Result<&dyn AgentProvider, GenerationFailed> {
        let name = (self.select)(RouteContext {
            message_bytes: turn.message.len(),
            history_turns: turn.history.len(),
            files: turn.files.len(),
            continuing: turn.continuation.is_some(),
        })?;
        self.providers
            .get(&name)
            .map(Box::as_ref)
            .ok_or(GenerationFailed)
    }
}

impl<F> AgentProvider for RoutedAgent<F>
where
    F: Fn(RouteContext) -> Result<String, GenerationFailed> + Send + Sync,
{
    #[cfg(feature = "catalog")]
    fn accepts_catalog(&self) -> bool {
        self.providers
            .values()
            .all(|provider| provider.accepts_catalog())
    }

    #[cfg(feature = "catalog")]
    fn generate_with_catalog(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        driver: crate::catalog::Driver<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        self.route(&turn)?
            .generate_with_catalog(turn, recap, driver, preview)
    }

    fn accepts_files(&self) -> bool {
        self.providers
            .values()
            .all(|provider| provider.accepts_files())
    }
    fn accepts_recap(&self) -> bool {
        self.providers
            .values()
            .all(|provider| provider.accepts_recap())
    }

    fn generate_with_recap(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        self.route(&turn)?.generate_with_recap(turn, recap, preview)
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
        self.route(&turn)?
            .generate_revisable(turn, recap, superseded)
    }

    fn enforces_token_limit(&self) -> bool {
        self.providers
            .values()
            .all(|provider| provider.enforces_token_limit())
    }

    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        self.route(&turn)?.generate(turn)
    }

    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        self.route(&turn)?.generate_with_progress(turn, preview)
    }
}
