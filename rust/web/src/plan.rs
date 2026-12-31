//! Bounded, inert subset of the HTML kit's UIPlan (specs 004 and 058).
use crate::{Representation, routes::DocumentMatch};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt::Write;

const CATALOG: &str = "ever-zero.web";
const VERSION: &str = "1.0.0";
const MAX_NODES: usize = 512;
const MAX_TEXT: usize = 64 * 1024;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum DocumentError {
    NotFound,
    Unavailable,
    InvalidPlan,
    Projection,
}

// Field order follows the kit's canonical, lexicographically sorted JSON projection.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Node {
    #[serde(default)]
    children: Vec<Node>,
    component: String,
    props: BTreeMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Plan {
    catalog_id: String,
    catalog_version: String,
    root: Node,
}

/// A validated HTML kit plan. The wire reader accepts no code, URLs, events or partial nodes.
#[derive(Debug)]
pub struct Document(Plan);

impl Document {
    /// Decode existing UIPlan JSON before it reaches any renderer.
    pub fn from_json(bytes: &[u8]) -> Result<Self, DocumentError> {
        if bytes.len() > 256 * 1024 {
            return Err(DocumentError::InvalidPlan);
        }
        let plan: Plan = serde_json::from_slice(bytes).map_err(|_| DocumentError::InvalidPlan)?;
        if plan.catalog_id != CATALOG || plan.catalog_version != VERSION {
            return Err(DocumentError::InvalidPlan);
        }
        plan.root.validate(1, &mut Budget::default())?;
        Ok(Self(plan))
    }

    /// Construct a grounded article from host text, using only the fixed catalog.
    pub fn article(title: &str, paragraphs: &[&str]) -> Result<Self, DocumentError> {
        // Check before copying potentially large host strings into the tree.
        if paragraphs.len() >= MAX_NODES
            || paragraphs
                .iter()
                .fold(title.len(), |n, s| n.saturating_add(s.len()))
                > MAX_TEXT
        {
            return Err(DocumentError::InvalidPlan);
        }
        let mut root = Node::text("Article", title);
        root.children = paragraphs
            .iter()
            .map(|text| Node::text("Paragraph", text))
            .collect();
        root.validate(1, &mut Budget::default())?;
        Ok(Self(Plan {
            catalog_id: CATALOG.into(),
            catalog_version: VERSION.into(),
            root,
        }))
    }

    pub(crate) fn compose(mut self, matched: &DocumentMatch<'_>) -> Result<Self, DocumentError> {
        self.0.root = matched.compose(self.0.root, |name, child| Node {
            children: vec![child],
            component: name.into(),
            props: BTreeMap::new(),
        });
        self.0
            .root
            .validate(1, &mut Budget::default())
            .map_err(|_| DocumentError::Projection)?;
        Ok(self)
    }

    /// Project the same complete tree to each audience, without reloading facts.
    pub fn project(&self, media: Representation) -> Result<String, DocumentError> {
        let plan = &self.0;
        match media {
            Representation::Html => {
                let mut out = format!(
                    r#"<div data-ever-root data-catalog="{CATALOG}" data-catalog-version="{VERSION}">"#
                );
                plan.root.html("0", &mut out)?;
                out.push_str("</div>");
                Ok(out)
            }
            Representation::Json => {
                serde_json::to_string_pretty(plan).map_err(|_| DocumentError::Projection)
            }
            Representation::Markdown => {
                let mut out = format!("# {CATALOG} @ {VERSION}\n");
                plan.root.markdown(0, &mut out)?;
                Ok(out)
            }
        }
    }
}

#[derive(Default)]
struct Budget {
    nodes: usize,
    bytes: usize,
}

/// The same semantic wrappers as the corresponding default templates in the HTML kit.
fn template(component: &str) -> Option<(&'static str, &'static str)> {
    Some(match component {
        "Main" => ("main", "span"),
        "List" => ("ul", "li"),
        "OrderedList" => ("ol", "li"),
        "Aside" => ("aside", "span"),
        "Footer" => ("footer", "span"),
        "Header" | "Heading" => ("header", "h2"),
        "Hero" => ("header", "h1"),
        "Article" => ("article", "h2"),
        "Section" => ("section", "h2"),
        "Panel" => ("section", "h3"),
        "Card" => ("article", "h3"),
        "Paragraph" | "Text" => ("p", "span"),
        _ => return None,
    })
}

impl Node {
    fn text(component: &str, text: &str) -> Self {
        Self {
            children: vec![],
            component: component.into(),
            props: BTreeMap::from([("text".into(), text.into())]),
        }
    }

    fn validate(&self, depth: usize, budget: &mut Budget) -> Result<(), DocumentError> {
        budget.nodes += 1;
        budget.bytes += self.props.get("text").map_or(0, String::len);
        if depth > 32
            || budget.nodes > MAX_NODES
            || budget.bytes > MAX_TEXT
            || template(&self.component).is_none()
            || self.props.keys().any(|key| key != "text")
            || matches!(self.component.as_str(), "Paragraph" | "Text") && !self.children.is_empty()
        {
            return Err(DocumentError::InvalidPlan);
        }
        for child in &self.children {
            child.validate(depth + 1, budget)?;
        }
        Ok(())
    }

    fn html(&self, path: &str, out: &mut String) -> Result<(), DocumentError> {
        let (tag, text_tag) = template(&self.component).ok_or(DocumentError::Projection)?;
        write!(
            out,
            r#"<{tag} data-ever-component="{}" data-ever-node="{path}""#,
            self.component
        )
        .expect("String writer");
        if let Some(raw) = self.props.get("text") {
            let text = escape_html(raw);
            write!(out, r#" data-prop-text="{text}">"#).expect("String writer");
            if !text.is_empty() {
                write!(out, "<{text_tag} data-ever-text>{text}</{text_tag}>")
                    .expect("String writer");
            }
        } else {
            out.push('>');
        }
        let list = matches!(tag, "ul" | "ol");
        for (i, child) in self.children.iter().enumerate() {
            if list {
                out.push_str("<li data-ever-item>");
            }
            child.html(&format!("{path}-{i}"), out)?;
            if list {
                out.push_str("</li>");
            }
        }
        write!(out, "</{tag}>").expect("String writer");
        Ok(())
    }

    fn markdown(&self, depth: usize, out: &mut String) -> Result<(), DocumentError> {
        write!(out, "\n{}- **{}**", "  ".repeat(depth), self.component).expect("String writer");
        if let Some(text) = self.props.get("text") {
            let quoted = serde_json::to_string(text).map_err(|_| DocumentError::Projection)?;
            write!(out, " (text={quoted})").expect("String writer");
        }
        for child in &self.children {
            child.markdown(depth + 1, out)?;
        }
        Ok(())
    }
}

/// Escape plain text for host-supplied HTML text or a quoted attribute.
pub fn escape_html(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}
