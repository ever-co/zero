//! Canonical document paths and layout order for the host (§11, spec 058 FR-005).
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Copy, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Public,
    Private,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DocumentRoute {
    pub pattern: String,
    pub access: Access,
    #[serde(default)]
    pub layouts: Vec<String>,
}

pub struct DocumentTable {
    routes: Vec<DocumentRoute>,
}

#[derive(Debug)]
pub struct DocumentMatch<'a> {
    pub route: &'a DocumentRoute,
    pub params: BTreeMap<&'a str, String>,
}

impl DocumentMatch<'_> {
    /// Apply outermost-first layout names from the innermost child out. Validate before projection.
    pub fn compose<T>(&self, page: T, mut wrap: impl FnMut(&str, T) -> T) -> T {
        self.route
            .layouts
            .iter()
            .rev()
            .fold(page, |child, name| wrap(name, child))
    }
}

fn literal(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"._~-".contains(&b)
}

fn segments(path: &str) -> Option<Vec<&str>> {
    if path == "/" {
        return Some(vec![]);
    }
    if path.len() > 2048 {
        return None;
    }
    let parts: Vec<_> = path.strip_prefix('/')?.split('/').collect();
    (!parts.iter().any(|part| matches!(*part, "" | "." | ".."))).then_some(parts)
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn decode(segment: &str) -> Option<String> {
    let mut bytes = segment.bytes();
    let mut value = Vec::new();
    while let Some(c) = bytes.next() {
        if literal(c) {
            value.push(c);
        } else if c == b'%' {
            let code = hex(bytes.next()?)? * 16 + hex(bytes.next()?)?;
            if code.is_ascii() {
                return None;
            }
            value.push(code);
        } else {
            return None;
        }
    }
    let decoded = String::from_utf8(value).ok()?;
    (!decoded.chars().any(char::is_control)).then_some(decoded)
}

impl DocumentTable {
    pub fn compile(routes: Vec<DocumentRoute>) -> Result<Self, &'static str> {
        let mut shapes = BTreeSet::new();
        let mut entries = Vec::new();
        for route in routes {
            let parts = segments(&route.pattern).ok_or("invalid path")?;
            if route.layouts.len() > 16
                || route.layouts.iter().any(|name| {
                    name.len() > 64
                        || !name.starts_with(|c: char| c.is_ascii_alphabetic())
                        || !name
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                })
            {
                return Err("invalid layout");
            }
            let mut names = BTreeSet::new();
            let mut shape = Vec::new();
            let mut rank = Vec::new();
            for part in parts {
                rank.push(part.starts_with(':'));
                if let Some(name) = part.strip_prefix(':') {
                    if !name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
                        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                        || !names.insert(name)
                    {
                        return Err("invalid or duplicate parameter");
                    }
                    shape.push(":");
                } else if part.bytes().all(literal) {
                    shape.push(part);
                } else {
                    return Err("invalid literal");
                }
            }
            if !shapes.insert(shape.join("/")) {
                return Err("ambiguous route");
            }
            entries.push((rank, route));
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(Self {
            routes: entries.into_iter().map(|(_, route)| route).collect(),
        })
    }

    /// The caller must authorize every private match before resolving facts or projecting a response.
    pub(crate) fn patterns(&self) -> impl Iterator<Item = &str> {
        self.routes.iter().map(|route| route.pattern.as_str())
    }

    pub fn resolve(&self, path: &str) -> Result<DocumentMatch<'_>, u16> {
        let values = segments(path)
            .and_then(|parts| parts.into_iter().map(decode).collect::<Option<Vec<_>>>())
            .ok_or(400u16)?;
        for route in &self.routes {
            let parts = segments(&route.pattern).expect("validated pattern");
            if parts.len() != values.len()
                || parts
                    .iter()
                    .zip(&values)
                    .any(|(part, value)| !part.starts_with(':') && *part != value)
            {
                continue;
            }
            let params = parts
                .into_iter()
                .zip(values)
                .filter_map(|(part, value)| part.strip_prefix(':').map(|name| (name, value)))
                .collect();
            return Ok(DocumentMatch { route, params });
        }
        Err(404)
    }

    /// Validate the complete finite set before exporting any document.
    pub fn public_paths<'a>(&self, paths: &[&'a str]) -> Result<Vec<&'a str>, u16> {
        let targets: BTreeSet<_> = paths.iter().copied().collect();
        if targets.is_empty() {
            return Err(400);
        }
        for path in &targets {
            if self.resolve(path)?.route.access != Access::Public {
                return Err(403);
            }
        }
        Ok(targets.into_iter().collect())
    }
}
