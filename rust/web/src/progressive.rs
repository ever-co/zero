//! Spec 058 FR-017–018. Ordinary links and pull-based, private HTML sections.
use crate::{
    plan::{DocumentError, escape_html},
    routes::{Access, DocumentTable},
    site::{PageMetadata, valid},
};
use serde::Deserialize;
use std::collections::BTreeSet;
use std::fmt::Write;

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SiteNavigation {
    pub label: String,
    pub links: Vec<NavigationLink>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NavigationLink {
    pub path: String,
    pub title: String,
}

impl SiteNavigation {
    pub(crate) fn validate(&self, routes: &DocumentTable) -> Result<(), &'static str> {
        let mut paths = BTreeSet::new();
        if !valid(&self.label, 128)
            || !(1..=16).contains(&self.links.len())
            || self.links.iter().any(|link| {
                !valid(&link.title, 128)
                    || !paths.insert(&link.path)
                    || !routes
                        .resolve(&link.path)
                        .is_ok_and(|m| m.route.access == Access::Public)
            })
        {
            return Err("invalid navigation");
        }
        Ok(())
    }

    pub(crate) fn render(&self, current: &str) -> String {
        let mut out = format!("<nav aria-label=\"{}\">", escape_html(&self.label));
        for (i, link) in self.links.iter().enumerate() {
            if i > 0 {
                out.push_str(" · ");
            }
            let title = escape_html(&link.title);
            let title = if link.path == current {
                format!("<strong>{title}</strong>")
            } else {
                title
            };
            let active = if link.path == current {
                " aria-current=\"page\""
            } else {
                ""
            };
            write!(
                out,
                "<a href=\"{}\"{active}>{}</a>",
                escape_html(&link.path),
                title
            )
            .expect("write to string");
        }
        out.push_str("</nav>");
        out
    }
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PageSection {
    pub heading: String,
    pub paragraphs: Vec<String>,
}

impl PageSection {
    fn render(&self, budget: &mut usize) -> Option<String> {
        if !valid(&self.heading, 256) || !(1..=16).contains(&self.paragraphs.len()) {
            return None;
        }
        *budget = budget.checked_sub(self.heading.len())?;
        let mut out = format!("<section><h2>{}</h2>", escape_html(&self.heading));
        for p in &self.paragraphs {
            if !valid(p, 4096) {
                return None;
            }
            *budget = budget.checked_sub(p.len())?;
            write!(out, "<p>{}</p>", escape_html(p)).ok()?;
        }
        out.push_str("</section>");
        Some(out)
    }
}

#[cfg(feature = "stream")]
mod stream;
#[cfg(feature = "stream")]
pub use stream::SectionStream;

pub(crate) const END: &str = "</body></html>";

/// Forward each chunk on demand. Drop the body on disconnect to release the source.
pub struct SectionBody<I> {
    first: Option<String>,
    source: Option<I>,
    failure: String,
    remaining: usize,
    bytes: usize,
    finish: bool,
}

impl<I> SectionBody<I> {
    pub(crate) fn new(mut body: String, source: I, error: Option<&PageMetadata>) -> Self {
        let active = error.is_some() && body.ends_with(END);
        if active {
            body.truncate(body.len() - END.len());
        }
        Self {
            first: (!body.is_empty()).then_some(body),
            source: active.then_some(source),
            failure: error
                .map(|e| {
                    format!(
                        "<section><h2>{}</h2><p>{}</p></section>",
                        escape_html(&e.title),
                        escape_html(&e.description)
                    )
                })
                .unwrap_or_default(),
            remaining: 16,
            bytes: 65536,
            finish: active,
        }
    }
}

impl<I: Iterator<Item = Result<PageSection, DocumentError>>> Iterator for SectionBody<I> {
    type Item = String;
    fn next(&mut self) -> Option<String> {
        if let Some(first) = self.first.take() {
            return Some(first);
        }
        let result = self.source.as_mut().and_then(Iterator::next);
        self.accept(result)
    }
}

impl<I> SectionBody<I> {
    fn accept(&mut self, result: Option<Result<PageSection, DocumentError>>) -> Option<String> {
        if let Some(result) = result {
            if self.remaining > 0
                && let Some(section) = result.ok().and_then(|s| s.render(&mut self.bytes))
            {
                self.remaining -= 1;
                return Some(section);
            }
            self.source = None;
            return Some(std::mem::take(&mut self.failure));
        }
        self.source = None;
        self.end()
    }

    fn end(&mut self) -> Option<String> {
        std::mem::take(&mut self.finish).then(|| END.to_string())
    }
}
