//! 075. Local, ordinary text encoding. A profile still needs the provider's framing costs.
use crate::GenerationFailed;
use tiktoken_rs::{cl100k_base_singleton, o200k_base_singleton};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TextEncoding {
    O200kBase,
    Cl100kBase,
}

impl TextEncoding {
    /// Count literal text including any sentinel-looking strings. No remote calls.
    pub fn count(self, text: &str) -> Result<u32, GenerationFailed> {
        if text.len() > 262_144 {
            return Err(GenerationFailed);
        }
        let encoder = match self {
            Self::O200kBase => o200k_base_singleton(),
            Self::Cl100kBase => cl100k_base_singleton(),
        };
        u32::try_from(encoder.count_ordinary(text)).map_err(|_| GenerationFailed)
    }
}
