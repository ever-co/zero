//! 066 FR-007–008. Use inside the winning claim of an authenticated channel callback.
use crate::{FileInput, files::valid_name, validate_files};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
pub struct Document<'a> {
    /// Opaque immutable identity supplied by the verified installation.
    pub reference: &'a str,
    pub filename: &'a str,
    pub media_type: &'a str,
    pub size: usize,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Failure {
    Invalid,
    Denied,
    Indeterminate,
}

pub fn validate(batch: &[Document<'_>]) -> Result<(), Failure> {
    if !(1..=8).contains(&batch.len()) {
        return Err(Failure::Invalid);
    }
    let mut names = BTreeSet::new();
    let mut versions = BTreeSet::new();
    let mut remaining = 65536;
    for file in batch {
        if file
            .reference
            .trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
            .is_empty()
            || file.reference.len() > 512
            || file.reference.bytes().any(|b| b.is_ascii_control())
            || !versions.insert(file.reference)
            || !valid_name(file.filename)
            || !names.insert(file.filename.to_ascii_lowercase())
            || !matches!(
                file.media_type,
                "text/plain" | "text/csv" | "text/markdown" | "application/json"
            )
            || file.size == 0
            || file.size > remaining
        {
            return Err(Failure::Invalid);
        }
        remaining -= file.size;
    }
    Ok(())
}

/// The host binds the verified installation, address, grant and event in its callbacks.
/// Check transport support and current membership as well as file access in authorize.
/// Enforce both the declared byte limit and the supplied absolute deadline in the loader.
/// The submit closure can call Runtime::send_files with the event's operation key.
pub fn with_documents<T>(
    batch: &[Document<'_>],
    mut authorize: impl FnMut(&[Document<'_>]) -> bool,
    mut load: impl FnMut(&Document<'_>, Instant) -> Result<Vec<u8>, Failure>,
    submit: impl FnOnce(&[FileInput<'_>]) -> T,
) -> Result<T, Failure> {
    validate(batch)?;
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut data = Vec::with_capacity(batch.len());
    for doc in batch {
        if !authorize(batch) {
            return Err(Failure::Denied);
        }
        if Instant::now() >= deadline {
            return Err(Failure::Indeterminate);
        }
        let bytes = load(doc, deadline)?;
        if bytes.len() != doc.size {
            return Err(Failure::Invalid);
        }
        data.push(bytes);
    }
    let input: Vec<_> = batch
        .iter()
        .zip(&data)
        .map(|(doc, data)| FileInput {
            filename: doc.filename,
            media_type: doc.media_type,
            data,
        })
        .collect();
    validate_files(&input).map_err(|_| Failure::Invalid)?;
    if !authorize(batch) {
        return Err(Failure::Denied);
    }
    if Instant::now() >= deadline {
        return Err(Failure::Indeterminate);
    }
    Ok(submit(&input))
}
