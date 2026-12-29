//! 058 FR-010/011. Bounded multipart form profile for private questions.
//! Keep raw file contents borrowed from the request until the native runtime snapshots them.
use ever_zero_agent::{FileInput, validate_files};

pub struct FormProof<'a> {
    pub csrf: &'a str,
    pub key: &'a str,
}

pub struct ConversationForm<'a> {
    pub message: &'a str,
    pub files: Vec<FileInput<'a>>,
    pub proof: Option<FormProof<'a>>,
}

fn header<'a>(line: &'a str, expected: &str) -> Option<&'a str> {
    let (name, value) = line.split_once(':')?;
    name.eq_ignore_ascii_case(expected)
        .then_some(value.trim_start_matches(' '))
}

fn parameter<'a>(input: &'a str, key: &str) -> Option<&'a str> {
    let (name, value) = input.trim_start_matches(' ').split_once('=')?;
    let value = value.strip_prefix('"')?.strip_suffix('"')?;
    (name.eq_ignore_ascii_case(key) && !value.contains(['"', '\r', '\n'])).then_some(value)
}

fn split<'a>(bytes: &'a [u8], marker: &[u8]) -> Option<(&'a [u8], &'a [u8])> {
    let at = bytes.windows(marker.len()).position(|v| v == marker)?;
    Some((&bytes[..at], &bytes[at + marker.len()..]))
}

/// Body parts use CRLF, quoted portable names, and a single declared type per file.
pub fn parse_conversation_form<'a>(media: &str, body: &'a [u8]) -> Option<ConversationForm<'a>> {
    if body.len() > 98_304 {
        return None;
    }
    let (kind, parameter_text) = media.split_once(';')?;
    let (attr, boundary) = parameter_text.trim_start_matches(' ').split_once('=')?;
    let boundary = boundary
        .strip_prefix('"')
        .and_then(|b| b.strip_suffix('"'))
        .unwrap_or(boundary);
    if !kind.eq_ignore_ascii_case("multipart/form-data")
        || !attr.eq_ignore_ascii_case("boundary")
        || !(1..=70).contains(&boundary.len())
        || !boundary
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return None;
    }
    let marker = format!("\r\n--{boundary}");
    let mut rest = body.strip_prefix(&marker.as_bytes()[2..])?;
    let (mut message, mut key, mut csrf) = (None, None, None);
    let mut files = Vec::new();
    let mut empty = false;
    let mut size = 0;
    while let Some(part) = rest.strip_prefix(b"\r\n") {
        let (raw, _) = split(&part[..part.len().min(1028)], b"\r\n\r\n")?;
        let (data, next) = split(&part[raw.len() + 4..], marker.as_bytes())?;
        rest = next;
        let mut lines = std::str::from_utf8(raw).ok()?.split("\r\n");
        let mut fields = header(lines.next()?, "content-disposition")?.split(';');
        if !fields.next()?.eq_ignore_ascii_case("form-data") {
            return None;
        }
        let name = parameter(fields.next()?, "name")?;
        if name == "file" {
            if files.len() == 8 || empty {
                return None;
            }
            let filename = parameter(fields.next()?, "filename")?;
            let ty = header(lines.next()?, "content-type")?;
            if filename.is_empty() {
                if !data.is_empty()
                    || !files.is_empty()
                    || !ty.eq_ignore_ascii_case("application/octet-stream")
                {
                    return None;
                }
                empty = true;
            } else {
                let media_type = [
                    "text/plain",
                    "text/csv",
                    "text/markdown",
                    "application/json",
                ]
                .into_iter()
                .find(|t| t.eq_ignore_ascii_case(ty))?;
                size += data.len();
                files.push(FileInput {
                    filename,
                    media_type,
                    data,
                });
            }
        } else {
            let text = std::str::from_utf8(data).ok()?;
            if text.trim().is_empty() || text.contains('\0') {
                return None;
            }
            match name {
                "message" if message.is_none() && data.len() <= 8192 => message = Some(text),
                "key" if key.is_none() && data.len() <= 128 => key = Some(text),
                "csrf" if csrf.is_none() && data.len() <= 4096 => csrf = Some(text),
                _ => return None,
            }
        }
        if fields.next().is_some() || lines.next().is_some() {
            return None;
        }
    }
    if !matches!(rest, b"--" | b"--\r\n") || body.len() - size > 32_768 {
        return None;
    }
    let proof = match (key, csrf) {
        (Some(key), Some(csrf)) => Some(FormProof { key, csrf }),
        (None, None) if !files.is_empty() => None,
        _ => return None,
    };
    if !files.is_empty() {
        validate_files(&files).ok()?;
    }
    Some(ConversationForm {
        message: message?,
        proof,
        files,
    })
}
