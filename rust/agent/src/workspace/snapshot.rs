//! 069 FR-003/004. UTF-8 snapshots, deterministic matching and version checks.
use super::{Entry, Error};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub(super) type Files = BTreeMap<String, String>;

pub(super) fn path(input: &str, glob: bool) -> bool {
    input.len() <= 192
        && input.split('/').count() <= 8
        && input.split('/').all(|part| {
            if glob && part == "**" {
                return true;
            }
            !part.contains("..")
                && !part.contains("**")
                && !part.ends_with('.')
                && part
                    .as_bytes()
                    .first()
                    .is_some_and(|c| c.is_ascii_alphanumeric() || glob && *c == b'*')
                && part.bytes().all(|c| {
                    c.is_ascii_alphanumeric()
                        || matches!(c, b'_' | b'.' | b'-')
                        || glob && c == b'*'
                })
        })
}

pub(super) fn text(input: &str) -> bool {
    input.len() <= 16_384 && !input.contains('\0')
}

pub(super) fn snapshot(entries: &[Entry]) -> Result<Files, Error> {
    if entries.len() > 128 {
        return Err(Error::Limit);
    }
    let mut files = Files::new();
    let mut size = 0;
    for entry in entries {
        if !path(&entry.path, false) || entry.text.contains('\0') || files.contains_key(&entry.path)
        {
            return Err(Error::Invalid);
        }
        size += entry.text.len();
        if entry.text.len() > 16_384 || size > 262_144 {
            return Err(Error::Limit);
        }
        files.insert(entry.path.clone(), entry.text.clone());
    }
    for name in files.keys() {
        for (index, _) in name.match_indices('/') {
            if files.contains_key(&name[..index]) {
                return Err(Error::Conflict);
            }
        }
    }
    Ok(files)
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut result = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        write!(result, "{b:02x}").expect("write to string");
    }
    result
}

pub(super) fn version(text: &str) -> String {
    hex(&Sha256::digest(text.as_bytes()))
}

pub(super) fn revision(scope: &str, files: &Files) -> String {
    let mut hash = Sha256::new();
    let mut add = |value: &str| {
        hash.update((value.len() as u32).to_be_bytes());
        hash.update(value.as_bytes());
    };
    add("workspace.v1");
    add(scope);
    for (name, value) in files {
        add(name);
        add(value);
    }
    hex(&hash.finalize())
}

fn wildcard<T: PartialEq>(
    pattern: &[T],
    value: &[T],
    star: T,
    same: impl Fn(&T, &T) -> bool,
) -> bool {
    let mut row = vec![false; value.len() + 1];
    row[0] = true;
    for token in pattern {
        let mut next = vec![false; row.len()];
        next[0] = *token == star && row[0];
        for (i, ch) in value.iter().enumerate() {
            next[i + 1] = if *token == star {
                next[i] || row[i + 1]
            } else {
                row[i] && same(token, ch)
            };
        }
        row = next;
    }
    row[value.len()]
}

pub(super) fn matches(pattern: &str, name: &str) -> bool {
    let parts: Vec<_> = pattern.split('/').collect();
    let values: Vec<_> = name.split('/').collect();
    wildcard(&parts, &values, "**", |a, b| {
        wildcard(a.as_bytes(), b.as_bytes(), b'*', |x, y| x == y)
    })
}
