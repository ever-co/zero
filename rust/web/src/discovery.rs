//! 058 FR-030–032. Compile discovery documents from host-approved public facts.
use crate::{
    application::portable_path,
    routes::{Access, DocumentTable},
    site::DocumentSite,
};
use http::{Method, Request, Response, header};
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DocumentDiscovery {
    pub origin: String,
    pub title: String,
    pub description: String,
    pub pages: Vec<DiscoveryPage>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscoveryPage {
    pub path: String,
    pub title: String,
    pub description: String,
    #[serde(default, deserialize_with = "date")]
    pub modified: Option<String>,
}

fn date<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

pub(crate) struct Index {
    origin: String,
    markdown: BTreeMap<String, String>,
    links: BTreeMap<String, String>,
    pub files: BTreeMap<String, String>,
}

fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !b
            .iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
    {
        return false;
    }
    let y = s[..4].parse::<u32>().unwrap_or(0);
    let leap = y.is_multiple_of(4) && (!y.is_multiple_of(100) || y.is_multiple_of(400));
    let end = match &s[5..7] {
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => 31,
        "04" | "06" | "09" | "11" => 30,
        "02" if leap => 29,
        "02" => 28,
        _ => 0,
    };
    y > 0 && s[8..].parse::<u32>().is_ok_and(|d| d > 0 && d <= end)
}

fn origin(s: &str) -> bool {
    let Some(name) = s.strip_prefix("https://") else {
        return false;
    };
    let Some((_, tld)) = name.rsplit_once('.') else {
        return false;
    };
    name.len() <= 253
        && tld.len() >= 2
        && tld.bytes().all(|b| b.is_ascii_lowercase())
        && name.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with("xn--")
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

fn copy(s: &str, limit: usize) -> Result<String, &'static str> {
    if s.is_empty()
        || s.len() > limit
        || s.trim() != s
        || s.chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}' | '\u{feff}'))
    {
        return Err("invalid discovery metadata");
    }
    let mut plain = String::new();
    for c in s.chars() {
        if "\\[]()*_!<>#&`~|".contains(c) {
            plain.push('\\');
        }
        plain.push(c);
    }
    Ok(plain)
}

impl Index {
    pub fn compile(
        mut settings: DocumentDiscovery,
        routes: &DocumentTable,
    ) -> Result<Self, &'static str> {
        if !origin(&settings.origin) || !(1..=1000).contains(&settings.pages.len()) {
            return Err("invalid discovery settings");
        }
        let origin = settings.origin;
        let mut robots =
            String::from("User-agent: *\nDisallow: /\nAllow: /llms.txt$\nAllow: /sitemap.xml$\n");
        let mut xml = String::from(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n",
        );
        let mut index = format!(
            "# {}\n> {}\n\n## Content\n",
            copy(&settings.title, 256)?,
            copy(&settings.description, 1024)?
        );
        let mut links = BTreeMap::new();
        let mut markdown = BTreeMap::new();
        settings.pages.sort_by(|a, b| a.path.cmp(&b.path));
        for page in settings.pages {
            let path = page.path;
            if !portable_path(&path)
                || links.contains_key(&path)
                || !routes
                    .resolve(&path)
                    .is_ok_and(|m| m.route.access == Access::Public)
            {
                return Err("invalid discovery path");
            }
            let md = format!("{}/index.md", path.trim_end_matches('/'));
            let title = copy(&page.title, 256)?;
            let description = copy(&page.description, 1024)?;
            robots.push_str(&format!("Allow: {path}$\nAllow: {md}$\n"));
            index.push_str(&format!("- [{title}]({origin}{md}): {description}\n"));
            xml.push_str(&format!("  <url><loc>{origin}{path}</loc>"));
            if let Some(value) = page.modified {
                if !valid_date(&value) {
                    return Err("invalid discovery date");
                }
                xml.push_str(&format!("<lastmod>{value}</lastmod>"));
            }
            xml.push_str("</url>\n");
            markdown.insert(md.clone(), path.clone());
            links.insert(path, md);
        }
        robots.push_str(&format!("\nSitemap: {origin}/sitemap.xml\n"));
        if robots.len() > 500 * 1024 {
            return Err("discovery file too large");
        }
        xml.push_str("</urlset>\n");
        let files = BTreeMap::from([
            ("robots.txt".to_owned(), robots),
            ("llms.txt".to_owned(), index),
            ("sitemap.xml".to_owned(), xml),
        ]);
        for p in files
            .keys()
            .map(|name| format!("/{name}"))
            .chain(markdown.keys().cloned())
        {
            if !matches!(routes.resolve(&p), Err(404)) {
                return Err("discovery route conflict");
            }
        }
        Ok(Self {
            origin,
            links,
            markdown,
            files,
        })
    }

    pub fn check_site(&self, site: &DocumentSite) -> Result<(), &'static str> {
        if site.redirects.iter().any(|r| self.claims(&r.from)) {
            return Err("discovery alias conflict");
        }
        Ok(())
    }

    fn claims(&self, path: &str) -> bool {
        self.markdown.contains_key(path)
            || path
                .strip_prefix('/')
                .is_some_and(|p| self.files.contains_key(p))
    }

    pub fn serve<B>(
        &self,
        req: &Request<B>,
        actor: bool,
        render: impl FnOnce(&Request<()>) -> Response<String>,
    ) -> Option<Response<String>> {
        let path = req.uri().path();
        if !self.claims(path) {
            return None;
        }
        let builder = Response::builder().header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
        if !matches!(*req.method(), Method::GET | Method::HEAD) || req.uri().query().is_some() {
            let builder = builder.header(header::CACHE_CONTROL, "private, no-store");
            let builder = if matches!(*req.method(), Method::GET | Method::HEAD) {
                builder.status(404)
            } else {
                builder.status(405).header(header::ALLOW, "GET, HEAD")
            };
            return Some(builder.body(String::new()).expect("static headers"));
        }
        if let Some(page) = self.markdown.get(path) {
            let mut request = Request::builder()
                .method(req.method())
                .uri(page.as_str())
                .body(())
                .expect("portable path");
            *request.headers_mut() = req.headers().clone();
            request.headers_mut().insert(
                header::ACCEPT,
                header::HeaderValue::from_static("text/markdown"),
            );
            let mut result = render(&request);
            self.relate(&mut result, page, true);
            return Some(result);
        }
        let body = &self.files[&path[1..]];
        let private = actor
            || req.headers().contains_key(header::COOKIE)
            || req.headers().contains_key(header::AUTHORIZATION);
        let media = if path == "/sitemap.xml" {
            "application/xml; charset=utf-8"
        } else {
            "text/plain; charset=utf-8"
        };
        Some(
            builder
                .header(header::CONTENT_TYPE, media)
                .header(header::CONTENT_LENGTH, body.len())
                .header(header::VARY, "Authorization, Cookie")
                .header(
                    header::CACHE_CONTROL,
                    if private {
                        "private, no-store"
                    } else {
                        "no-cache"
                    },
                )
                .body(if req.method() == Method::HEAD {
                    String::new()
                } else {
                    body.clone()
                })
                .expect("static headers"),
        )
    }

    pub fn link(&self, result: &mut Response<String>, path: &str) {
        if let Some(md) = self.links.get(path) {
            self.relate(result, md, false);
        }
    }

    fn relate(&self, result: &mut Response<String>, path: &str, canonical: bool) {
        if result.status() != 200 {
            return;
        }
        let rel = if canonical {
            "rel=\"canonical\""
        } else {
            "rel=\"alternate\"; type=\"text/markdown\""
        };
        let o = &self.origin;
        let link = format!("<{o}/llms.txt>; rel=\"describedby\", <{o}{path}>; {rel}");
        result
            .headers_mut()
            .append(header::LINK, link.parse().expect("portable address"));
    }
}
