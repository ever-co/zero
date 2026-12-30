//! Structural limits for the opt-in v1 session journal shared by native hosts.
use crate::{
    Error, FileInput, SessionRecord,
    files::{Prepared, valid_name},
    runtime::checked,
    store::{State, StoredTurn},
};
use std::collections::BTreeSet;

pub(super) const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_SAFE: u64 = (1 << 53) - 1;

fn unique<'a>(ids: &mut BTreeSet<&'a str>, id: &'a str) -> Result<(), Error> {
    checked(id, 256)?;
    if !ids.insert(id) {
        return Err(Error::Invalid);
    }
    Ok(())
}

fn evidence(turn: &StoredTurn) -> Result<(), Error> {
    let mut names = BTreeSet::new();
    let mut remaining = 65_536usize;
    if turn.files.len() > 8 || turn.file_hash.is_some() == turn.files.is_empty() {
        return Err(Error::Invalid);
    }
    for info in &turn.files {
        if !valid_name(&info.filename)
            || !names.insert(info.filename.to_ascii_lowercase())
            || !matches!(
                info.media_type.as_str(),
                "text/plain" | "text/csv" | "text/markdown" | "application/json"
            )
            || info.size == 0
            || info.size > remaining
        {
            return Err(Error::Invalid);
        }
        remaining -= info.size;
    }
    let State::Waiting(pending) = &turn.state else {
        return Ok(());
    };
    if pending.files.len() != turn.files.len() {
        return Err(Error::Invalid);
    }
    if turn.files.is_empty() {
        return Ok(());
    }
    // The UTF-8 decoder consumes one initial BOM. The original size lets us
    // reproduce the admission bytes for pending evidence before continuation.
    let mut originals = Vec::new();
    for (item, info) in pending.files.iter().zip(&turn.files) {
        if &item.info != info {
            return Err(Error::Invalid);
        }
        let text = &item.text;
        if info.size == text.len() + 3 {
            originals.push(format!("\u{feff}{text}"));
        } else if info.size == text.len() && !text.starts_with('\u{feff}') {
            originals.push(text.clone());
        } else {
            return Err(Error::Invalid);
        }
    }
    let inputs: Vec<_> = originals
        .iter()
        .zip(&turn.files)
        .map(|(data, info)| FileInput {
            filename: &info.filename,
            media_type: &info.media_type,
            data: data.as_bytes(),
        })
        .collect();
    if Some(Prepared::new(&inputs)?.digest) != turn.file_hash {
        return Err(Error::Invalid);
    }
    Ok(())
}

pub(super) fn validate(row: &SessionRecord) -> Result<(), Error> {
    if !(1..=MAX_SAFE).contains(&row.revision)
        || row.turns.len() > 100
        || row.ended && !row.turns.is_empty()
        || row.expires_at_ms.is_some_and(|n| n == 0 || n >= MAX_SAFE)
    {
        return Err(Error::Invalid);
    }
    let mut ids = BTreeSet::new();
    let mut keys = BTreeSet::new();
    for (i, turn) in row.turns.iter().enumerate() {
        unique(&mut ids, &turn.receipt)?;
        if !keys.insert(turn.key) {
            return Err(Error::Invalid);
        }
        let forgotten = matches!(turn.state, State::Forgotten);
        if forgotten {
            if !turn.message.is_empty() || turn.answer.is_some() || !turn.files.is_empty() {
                return Err(Error::Invalid);
            }
        } else {
            checked(&turn.message, 8192)?;
        }
        if !matches!(turn.state, State::Running)
            && (turn.preview.is_some() || turn.tool_calls.is_some())
        {
            return Err(Error::Invalid);
        }
        if matches!(turn.state, State::Running | State::Waiting(_)) && i + 1 != row.turns.len() {
            return Err(Error::Invalid);
        }
        if let Some(draft) = &turn.steering {
            checked(&draft.policy, 256)?;
            if draft.edits.len() > 4
                || !turn.files.is_empty()
                || turn.answer.is_some()
                || turn.preview.is_some()
                || turn.tool_calls.is_some()
                || matches!(turn.state, State::Waiting(_))
                || (forgotten && draft.opening_hash != [0; 32])
            {
                return Err(Error::Invalid);
            }
            for edit in &draft.edits {
                if !keys.insert(edit.key) || (forgotten && edit.message_hash != [0; 32]) {
                    return Err(Error::Invalid);
                }
                unique(&mut ids, &edit.receipt)?;
            }
        }
        evidence(turn)?;
        match &turn.state {
            State::Running => {
                if let Some(text) = &turn.preview {
                    checked(text, 16_384)?;
                }
                if turn.tool_calls.is_some_and(|n| n == 0 || n > 256) {
                    return Err(Error::Invalid);
                }
            }
            State::Completed(text) => checked(text, 16_384)?,
            State::Waiting(p) => {
                let item = &p.interaction;
                checked(&p.version, 256)?;
                unique(&mut ids, &item.id)?;
                item.request.validate()?;
                if turn.answer.is_some()
                    || item.receipt != turn.receipt
                    || item.expires_at_ms == 0
                    || item.expires_at_ms > row.expires_at_ms.unwrap_or(MAX_SAFE)
                {
                    return Err(Error::Invalid);
                }
            }
            _ => {}
        }
    }
    Ok(())
}
