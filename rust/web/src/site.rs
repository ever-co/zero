//! 058 FR-008. Static, host-owned copy for complete HTML documents.
use crate::plan::escape_html;
use crate::routes::{Access, DocumentMatch, DocumentTable};
use http::{Method, Request, Response, header};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PageMetadata {
    pub title: String,
    pub description: String,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Redirect {
    pub from: String,
    pub to: String,
    pub status: u16,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DocumentSite {
    pub language: String,
    pub pages: BTreeMap<String, PageMetadata>,
    pub not_found: PageMetadata,
    pub error: PageMetadata,
    #[serde(default)]
    pub redirects: Vec<Redirect>,
}

pub(crate) fn valid(value: &str, limit: usize) -> bool {
    let whitespace = |c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    value.len() <= limit
        && !value.trim_matches(whitespace).is_empty()
        && !value.bytes().any(|b| b.is_ascii_control())
}

impl DocumentSite {
    pub(crate) fn validate(&self, routes: &DocumentTable) -> Result<(), &'static str> {
        let mut parts = self.language.split('-');
        let primary = parts.next().unwrap_or_default();
        let alphabetic = |part: &str| part.bytes().all(|b| b.is_ascii_alphabetic());
        if !(2..=3).contains(&primary.len())
            || !alphabetic(primary)
            || parts
                .next()
                .is_some_and(|region| region.len() != 2 || !alphabetic(region))
            || parts.next().is_some()
        {
            return Err("invalid site language");
        }
        let patterns = routes.patterns().collect::<BTreeSet<_>>();
        if patterns.len() != self.pages.len()
            || !patterns.iter().all(|p| self.pages.contains_key(*p))
        {
            return Err("expected one metadata entry per pattern");
        }
        for page in self.pages.values().chain([&self.not_found, &self.error]) {
            if !valid(&page.title, 256) || !valid(&page.description, 1024) {
                return Err("invalid site text");
            }
        }
        let mut seen = BTreeSet::new();
        for rule in &self.redirects {
            if !matches!(rule.status, 307 | 308)
                || !seen.insert(&rule.from)
                || !matches!(routes.resolve(&rule.from), Err(404))
                || !routes
                    .resolve(&rule.to)
                    .is_ok_and(|r| r.route.access == Access::Public)
            {
                return Err("invalid site redirect");
            }
        }
        Ok(())
    }

    pub(crate) fn redirect<B>(&self, request: &Request<B>) -> Option<Response<String>> {
        let rule = self
            .redirects
            .iter()
            .find(|r| r.from == request.uri().path())?;
        let builder = Response::builder().header(header::CACHE_CONTROL, "private, no-store");
        let builder = if matches!(*request.method(), Method::GET | Method::HEAD) {
            builder
                .status(rule.status)
                .header(header::LOCATION, &rule.to)
        } else {
            builder.status(405).header(header::ALLOW, "GET, HEAD")
        };
        Some(builder.body(String::new()).expect("validated redirect"))
    }

    fn frame(&self, page: &PageMetadata, private: bool, content: &str) -> String {
        let title = escape_html(&page.title);
        let description = escape_html(&page.description);
        let robots = if private {
            r#"<meta name="robots" content="noindex">"#
        } else {
            ""
        };
        format!(
            r#"<!doctype html><html lang="{}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title><meta name="description" content="{description}">{robots}</head><body>{content}</body></html>"#,
            self.language
        )
    }

    pub(crate) fn html(&self, matched: &DocumentMatch<'_>, content: &str) -> String {
        self.frame(
            &self.pages[&matched.route.pattern],
            matched.route.access == Access::Private,
            content,
        )
    }

    pub(crate) fn fallback(&self, status: u16) -> String {
        let page = if status == 404 {
            &self.not_found
        } else {
            &self.error
        };
        let content = format!(
            "<main><h1>{}</h1><p>{}</p></main>",
            escape_html(&page.title),
            escape_html(&page.description)
        );
        self.frame(page, true, &content)
    }
}
