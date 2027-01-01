//! 069 FR-007. A selected object source supplies read handles, never physical paths.
use super::{Entry, Error, snapshot};
use std::io::Read;

/// Authorize the complete selection before opening, during delivery and at release.
/// Return Closed on cancellation. Sources must implement their own I/O deadline.
pub fn read_workspace_files<R: Read>(
    paths: &[&str],
    mut check: impl FnMut(&[&str]) -> Result<(), Error>,
    mut open: impl FnMut(&str) -> std::io::Result<R>,
) -> Result<Vec<Entry>, Error> {
    if paths.is_empty() || paths.len() > 128 {
        return Err(Error::Invalid);
    }
    let empty: Vec<_> = paths
        .iter()
        .map(|name| Entry {
            path: (*name).to_owned(),
            text: String::new(),
        })
        .collect();
    let files = snapshot(&empty)?;
    let names: Vec<_> = files.keys().map(String::as_str).collect();
    let mut budget: usize = 262_144;
    let mut result = Vec::new();
    let mut buf = [0; 4096];
    for path in &names {
        check(&names)?;
        let mut reader = open(path).map_err(|_| Error::Storage)?;
        let limit = budget.min(16_384);
        let mut bytes = Vec::new();
        loop {
            check(&names)?;
            let chunk = buf.len().min(limit + 1 - bytes.len());
            let n = reader.read(&mut buf[..chunk]).map_err(|_| Error::Storage)?;
            if n == 0 {
                break;
            }
            if n > chunk || bytes.len() + n > limit {
                return Err(Error::Limit);
            }
            bytes.extend_from_slice(&buf[..n]);
        }
        budget -= bytes.len();
        let text = String::from_utf8(bytes).map_err(|_| Error::Invalid)?;
        if text.contains('\0') {
            return Err(Error::Invalid);
        }
        result.push(Entry {
            path: (*path).to_owned(),
            text,
        });
    }
    check(&names)?;
    Ok(result)
}
