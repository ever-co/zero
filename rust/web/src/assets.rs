//! 058 FR-019–021. Content-addressed public media owned by one trusted build.
use http::{Method, Request, Response};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fmt::Write};

const ROOT: &str = "/_zero/assets/";
const PRIVATE: &str = "private, no-store";
const PUBLIC: &str = "public, max-age=31536000, immutable";

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicAsset {
    pub id: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub bytes: Vec<u8>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidAsset;

pub struct AssetAddress {
    pub url: String,
    pub etag: String,
    pub source: PublicAsset,
}

/// Only trusted deployment adapters can supply a transformation URL.
pub trait ImageProvider {
    fn widths(&self) -> &[u32];
    fn url(&self, source: &AssetAddress, width: u32) -> Result<String, InvalidAsset>;
}

pub struct AssetCatalog {
    by_id: BTreeMap<String, AssetAddress>,
    paths: BTreeMap<String, String>,
}

fn signature(file: &PublicAsset) -> Result<&'static str, InvalidAsset> {
    let bytes = &file.bytes;
    match file.media_type.as_str() {
        "image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => Ok("png"),
        "image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") => Ok("jpg"),
        "image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            Ok("webp")
        }
        "image/avif" if bytes.get(4..12) == Some(b"ftypavif") => Ok("avif"),
        "font/woff2" if bytes.starts_with(b"wOF2") => Ok("woff2"),
        _ => Err(InvalidAsset),
    }
}

fn dimensions(item: &PublicAsset) -> Result<(u32, u32), InvalidAsset> {
    match (item.width, item.height) {
        (Some(w @ 1..=16384), Some(h @ 1..=16384)) => Ok((w, h)),
        _ => Err(InvalidAsset),
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

impl AssetCatalog {
    pub fn compile(inputs: Vec<PublicAsset>) -> Result<Self, InvalidAsset> {
        if inputs.len() > 256 {
            return Err(InvalidAsset);
        }
        let mut by_id = BTreeMap::new();
        let mut paths = BTreeMap::new();
        let mut total = 0;
        for file in inputs {
            let id = file.id.clone();
            if !id.starts_with(|c: char| c.is_ascii_lowercase())
                || id.len() > 64
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                || by_id.contains_key(&id)
                || file.bytes.len() > 8388608
            {
                return Err(InvalidAsset);
            }
            total += file.bytes.len();
            if total > 67108864 {
                return Err(InvalidAsset);
            }
            let ext = signature(&file)?;
            if ext == "woff2" {
                if file.width.is_some() || file.height.is_some() {
                    return Err(InvalidAsset);
                }
            } else {
                dimensions(&file)?;
            }
            let mut digest = String::with_capacity(64);
            for byte in Sha256::digest(&file.bytes) {
                write!(digest, "{byte:02x}").expect("writing to a string");
            }
            let url = format!("{ROOT}{digest}/{id}.{ext}");
            paths.insert(url.clone(), id.clone());
            by_id.insert(
                id,
                AssetAddress {
                    url,
                    etag: format!("\"{digest}\""),
                    source: file,
                },
            );
        }
        Ok(Self { by_id, paths })
    }

    pub fn address(&self, id: &str) -> Result<&AssetAddress, InvalidAsset> {
        self.by_id.get(id).ok_or(InvalidAsset)
    }

    /// Relative names and original bytes for a trusted static publisher.
    pub fn files(&self) -> impl Iterator<Item = (&str, &[u8])> {
        self.by_id
            .values()
            .map(|file| (&file.url[1..], file.source.bytes.as_slice()))
    }

    pub fn preload_font(&self, id: &str) -> Result<String, InvalidAsset> {
        let file = self.address(id)?;
        if file.source.media_type != "font/woff2" {
            return Err(InvalidAsset);
        }
        Ok(format!(
            r#"<link rel="preload" href="{}" as="font" type="font/woff2" crossorigin>"#,
            file.url
        ))
    }

    pub fn image(&self, id: &str, alt: &str, variants: &[&str]) -> Result<String, InvalidAsset> {
        if variants.len() > 16 {
            return Err(InvalidAsset);
        }
        let item = self.address(id)?;
        let (width, height) = dimensions(&item.source)?;
        let mut candidates = BTreeMap::new();
        for other in variants {
            let image = self.address(other)?;
            let (w, h) = dimensions(&image.source)?;
            if w >= width
                || w * height != h * width
                || candidates.insert(w, image.url.clone()).is_some()
            {
                return Err(InvalidAsset);
            }
        }
        render(item, alt, candidates)
    }

    pub fn transformed(
        &self,
        id: &str,
        alt: &str,
        provider: &dyn ImageProvider,
    ) -> Result<String, InvalidAsset> {
        let source = self.address(id)?;
        let (width, _) = dimensions(&source.source)?;
        let widths = provider.widths();
        if widths.len() > 16 {
            return Err(InvalidAsset);
        }
        let mut candidates = BTreeMap::new();
        for &w in widths {
            if !(1..=16384).contains(&w) {
                return Err(InvalidAsset);
            }
            if w >= width {
                continue;
            }
            let url = provider.url(source, w)?;
            if url.len() > 2048
                || !url.starts_with('/')
                || !url
                    .as_bytes()
                    .get(1)
                    .is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
                || !url
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_./?&%=,+-".contains(&b))
                || candidates.insert(w, url).is_some()
            {
                return Err(InvalidAsset);
            }
        }
        render(source, alt, candidates)
    }

    /// Mount before document routing. Only unrelated requests fall through.
    pub fn serve<B>(&self, request: &Request<B>, credentials: bool) -> Option<Response<Vec<u8>>> {
        let path = request.uri().path();
        if !path.starts_with(ROOT) && path != "/_zero/assets" {
            return None;
        }
        let empty = |status: u16| {
            let mut builder = Response::builder()
                .status(status)
                .header("cache-control", PRIVATE)
                .header("x-content-type-options", "nosniff");
            if status == 405 {
                builder = builder.header("allow", "GET, HEAD");
            }
            builder.body(Vec::new()).expect("constant headers")
        };
        if !matches!(*request.method(), Method::GET | Method::HEAD) {
            return Some(empty(405));
        }
        let Some(id) = self.paths.get(path) else {
            return Some(empty(404));
        };
        if request.uri().query().is_some() {
            return Some(empty(404));
        }
        let file = &self.by_id[id];
        let headers = request.headers();
        let private =
            credentials || headers.contains_key("authorization") || headers.contains_key("cookie");
        let builder = Response::builder()
            .header("cache-control", if private { PRIVATE } else { PUBLIC })
            .header("x-content-type-options", "nosniff")
            .header("etag", &file.etag)
            .header("vary", "Authorization, Cookie");
        let mut bytes = 0;
        let mut matched = false;
        for value in headers.get_all("if-none-match") {
            bytes += value.len();
            if bytes > 8192 {
                matched = false;
                break;
            }
            if let Ok(line) = value.to_str() {
                matched |= line.trim() == "*"
                    || line
                        .split(',')
                        .map(str::trim)
                        .any(|s| s.strip_prefix("W/").unwrap_or(s) == file.etag);
            }
        }
        if matched {
            return Some(builder.status(304).body(Vec::new()).expect("validated tag"));
        }
        let body = if request.method() == Method::HEAD {
            Vec::new()
        } else {
            file.source.bytes.clone()
        };
        Some(
            builder
                .header("content-type", &file.source.media_type)
                .header("content-length", file.source.bytes.len())
                .body(body)
                .expect("validated public media"),
        )
    }
}

fn render(
    source: &AssetAddress,
    alt: &str,
    mut candidates: BTreeMap<u32, String>,
) -> Result<String, InvalidAsset> {
    if alt.len() > 1024 || alt.bytes().any(|b| b.is_ascii_control()) {
        return Err(InvalidAsset);
    }
    let (width, height) = dimensions(&source.source)?;
    let mut tag = format!(
        r#"<img src="{}" width="{width}" height="{height}" alt="{}" loading="lazy" decoding="async""#,
        source.url,
        escape(alt)
    );
    if !candidates.is_empty() {
        candidates.insert(width, source.url.clone());
        let set = candidates
            .into_iter()
            .map(|(w, url)| format!("{} {w}w", escape(&url)))
            .collect::<Vec<_>>()
            .join(", ");
        tag.push_str(&format!(
            r#" srcset="{set}" sizes="(max-width: {width}px) 100vw, {width}px""#
        ));
    }
    tag.push('>');
    Ok(tag)
}
