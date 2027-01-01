//! 062 FR-010. Inline, untrusted text only. Never fetch or open a filename.
use crate::Error;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

#[derive(Clone, Copy)]
pub struct FileInput<'a> {
    pub filename: &'a str,
    pub media_type: &'a str,
    pub data: &'a [u8],
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct FileInfo {
    pub filename: String,
    pub media_type: String,
    pub size: usize,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Attachment {
    pub info: FileInfo,
    pub text: String,
}

pub(crate) struct Prepared {
    pub digest: [u8; 32],
    pub files: Vec<Attachment>,
}

pub(crate) fn valid_name(name: &str) -> bool {
    if name.len() > 120
        || !name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || name.ends_with(['.', ' '])
        || name.contains("..")
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b' ' | b'_' | b'-'))
    {
        return false;
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_lowercase();
    !matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        && !(stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit())
}

impl Prepared {
    pub fn new(input: &[FileInput<'_>]) -> Result<Self, Error> {
        if !(1..=8).contains(&input.len()) {
            return Err(Error::Invalid);
        }
        let mut budget = 65_536usize;
        let mut names = BTreeSet::new();
        let mut files = Vec::new();
        let mut hash = Sha256::new();
        for file in input {
            if !valid_name(file.filename)
                || !names.insert(file.filename.to_ascii_lowercase())
                || !matches!(
                    file.media_type,
                    "text/plain" | "text/csv" | "text/markdown" | "application/json"
                )
                || file.data.is_empty()
                || file.data.len() > budget
                || file.data.contains(&0)
            {
                return Err(Error::Invalid);
            }
            budget -= file.data.len();
            let text = std::str::from_utf8(file.data).map_err(|_| Error::Invalid)?;
            for field in [
                file.filename.as_bytes(),
                file.media_type.as_bytes(),
                file.data,
            ] {
                hash.update((field.len() as u64).to_be_bytes());
                hash.update(field);
            }
            files.push(Attachment {
                info: FileInfo {
                    filename: file.filename.to_owned(),
                    media_type: file.media_type.to_owned(),
                    size: file.data.len(),
                },
                text: text.strip_prefix('\u{feff}').unwrap_or(text).to_owned(),
            });
        }
        Ok(Self {
            digest: hash.finalize().into(),
            files,
        })
    }
}

/// Apply native attachment admission before an application presents its approval policy.
pub fn validate_files(input: &[FileInput<'_>]) -> Result<(), Error> {
    Prepared::new(input).map(|_| ())
}
