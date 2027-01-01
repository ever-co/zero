//! Public page publication and origin lookup (§10, spec 058 FR-013–016).
use crate::{
    Representation,
    application::{DocumentApplication, DocumentSource, portable_path, request_policy, response},
    routes::Access,
};
use http::{HeaderMap, Method, Request, Response, header};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::Mutex};

#[cfg(feature = "sqlite")]
mod sqlite;
#[cfg(feature = "sqlite")]
pub use sqlite::SqlitePageStore;

#[derive(Debug, PartialEq, Eq)]
pub enum PageError {
    Address,
    NotPublic,
    Export,
    InvalidRecord,
    Storage,
    Purge,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PageRecord {
    pub revision: u64,
    pub content: Option<PageContent>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageContent {
    pub html: String,
    pub json: String,
    pub markdown: String,
}

fn validate(revision: u64, content: Option<&PageContent>) -> Result<(), PageError> {
    if revision > 9_007_199_254_740_991
        || content.is_some_and(|c| {
            revision == 0 || c.html.len() + c.json.len() + c.markdown.len() > 4 * 1024 * 1024
        })
    {
        return Err(PageError::InvalidRecord);
    }
    Ok(())
}

pub trait PageStore {
    fn read(&self, tag: &str) -> Result<PageRecord, PageError>;
    /// One conditional write. Never reset a withdrawn revision to zero.
    fn commit(
        &self,
        tag: &str,
        expected: u64,
        content: Option<PageContent>,
    ) -> Result<bool, PageError>;
}

#[derive(Default)]
pub struct MemoryPageStore(Mutex<BTreeMap<String, PageRecord>>);
impl PageStore for MemoryPageStore {
    fn read(&self, tag: &str) -> Result<PageRecord, PageError> {
        Ok(self
            .0
            .lock()
            .map_err(|_| PageError::Storage)?
            .get(tag)
            .cloned()
            .unwrap_or_default())
    }
    fn commit(
        &self,
        tag: &str,
        expected: u64,
        content: Option<PageContent>,
    ) -> Result<bool, PageError> {
        let revision = expected.saturating_add(1);
        validate(revision, content.as_ref())?;
        let mut pages = self.0.lock().map_err(|_| PageError::Storage)?;
        if pages.get(tag).map_or(0, |row| row.revision) != expected {
            return Ok(false);
        }
        pages.insert(tag.to_owned(), PageRecord { revision, content });
        Ok(true)
    }
}

/// Only versioned public files may receive deployment cache headers.
pub trait PageEdge {
    fn headers(&self, tag: &str) -> HeaderMap;
    fn purge(&self, tag: &str) -> Result<(), PageError>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum Publication {
    Conflict,
    Committed(u64),
    PurgePending(u64),
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub enum PageAccess {
    Public,
    Isolated,
}

#[derive(Copy, Clone)]
pub struct PageAddress<'a> {
    pub application: &'a str,
    pub tenant: &'a str,
    pub release: &'a str,
    pub path: &'a str,
}
impl PageAddress<'_> {
    pub fn tag(&self) -> Result<String, PageError> {
        let ids = [self.application, self.tenant, self.release];
        if !ids.iter().all(|id| {
            (1..=64).contains(&id.len())
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        }) || !portable_path(self.path)
        {
            return Err(PageError::Address);
        }
        let input = [self.application, self.tenant, self.release, self.path].join("\n");
        use std::fmt::Write;
        let mut tag = String::from("ezp1-");
        for byte in Sha256::digest(input) {
            write!(tag, "{byte:02x}").expect("writing to a string");
        }
        Ok(tag)
    }
}

pub struct PublicPage<'a, S> {
    app: &'a DocumentApplication<S>,
    path: &'a str,
    tag: String,
    store: &'a dyn PageStore,
    edge: Option<&'a dyn PageEdge>,
}

impl<'a, S: DocumentSource> PublicPage<'a, S> {
    pub fn open(
        app: &'a DocumentApplication<S>,
        address: PageAddress<'a>,
        store: &'a dyn PageStore,
        edge: Option<&'a dyn PageEdge>,
    ) -> Result<Self, PageError> {
        Ok(Self {
            app,
            path: address.path,
            tag: address.tag()?,
            store,
            edge,
        })
    }

    pub fn tag(&self) -> &str {
        &self.tag
    }

    pub fn file(&self, revision: u64, format: Representation) -> String {
        let ext = match format {
            Representation::Html => "html",
            Representation::Json => "json",
            Representation::Markdown => "md",
        };
        format!("/_ever/pages/{}/{revision}/index.{ext}", self.tag)
    }

    fn published(&self) -> bool {
        self.app
            .resolve(self.path)
            .is_ok_and(|m| m.route.access == Access::Public)
    }

    fn read(&self) -> Result<PageRecord, PageError> {
        let page = self.store.read(&self.tag)?;
        validate(page.revision, page.content.as_ref())?;
        Ok(page)
    }

    fn commit(
        &self,
        expected: u64,
        content: Option<PageContent>,
    ) -> Result<Publication, PageError> {
        let revision = expected + 1;
        validate(revision, content.as_ref())?;
        if !self.store.commit(&self.tag, expected, content)? {
            return Ok(Publication::Conflict);
        }
        Ok(if self.retry_purge().is_err() {
            Publication::PurgePending(revision)
        } else {
            Publication::Committed(revision)
        })
    }

    pub fn retry_purge(&self) -> Result<(), PageError> {
        if let Some(edge) = self.edge {
            edge.purge(&self.tag)?;
        }
        Ok(())
    }

    pub fn refresh(&self) -> Result<Publication, PageError> {
        if !self.published() {
            return Err(PageError::NotPublic);
        }
        let revision = self.read()?.revision;
        let mut files = self
            .app
            .export_static_files(&[self.path])
            .map_err(|_| PageError::Export)?;
        let prefix = self.path.trim_start_matches('/');
        let mut get = |ext: &str| {
            let path = if prefix.is_empty() {
                format!("index.{ext}")
            } else {
                format!("{prefix}/index.{ext}")
            };
            files.remove(&path).ok_or(PageError::Export)
        };
        self.commit(
            revision,
            Some(PageContent {
                html: get("html")?,
                json: get("json")?,
                markdown: get("md")?,
            }),
        )
    }

    pub fn withdraw(&self) -> Result<Publication, PageError> {
        self.commit(self.read()?.revision, None)
    }

    /// A miss returns control to the ordinary authenticated request handler.
    pub fn serve<B>(
        &self,
        req: &Request<B>,
        access: PageAccess,
    ) -> Result<Option<Response<String>>, PageError> {
        const BYPASS: &[&str] = &[
            "cookie",
            "authorization",
            "proxy-authorization",
            "x-ever-role",
            "x-ever-preview",
            "x-prerender-revalidate",
            "range",
            "if-range",
            "if-match",
            "if-none-match",
            "if-modified-since",
            "if-unmodified-since",
            "cache-control",
            "pragma",
        ];
        let path = req.uri().path();
        let direct = path == self.path;
        if access != PageAccess::Public
            || !matches!(*req.method(), Method::GET | Method::HEAD)
            || req.uri().query().is_some()
            || req
                .uri()
                .authority()
                .is_some_and(|s| s.as_str().contains('@'))
            || BYPASS.iter().any(|key| req.headers().contains_key(*key))
            || (!direct && !path.starts_with(&format!("/_ever/pages/{}/", self.tag)))
            || !self.published()
        {
            return Ok(None);
        }
        let policy = if direct {
            request_policy(req, false, true)
        } else {
            None
        };
        if direct && policy.and_then(|p| p.representation).is_none() {
            return Ok(None);
        }
        let page = self.read()?;
        let Some(content) = page.content else {
            return Ok(None);
        };
        let decision = if let Some(policy) = policy {
            policy
        } else {
            let Some(media) = [
                Representation::Html,
                Representation::Json,
                Representation::Markdown,
            ]
            .into_iter()
            .find(|media| path == self.file(page.revision, *media)) else {
                return Ok(None);
            };
            crate::WebDecision {
                status: 200,
                representation: Some(media),
                shared: true,
                send_body: req.method() == Method::GET,
            }
        };
        let mut reply = response(
            decision,
            match decision.representation {
                Some(Representation::Html) => content.html,
                Some(Representation::Json) => content.json,
                Some(Representation::Markdown) => content.markdown,
                None => return Ok(None),
            },
        );
        if direct {
            reply
                .headers_mut()
                .insert(header::VARY, header::HeaderValue::from_static("Accept"));
        } else {
            reply.headers_mut().remove(header::VARY);
            if let Some(edge) = self.edge {
                for (key, value) in edge.headers(&self.tag).iter() {
                    if !reply.headers().contains_key(key) {
                        reply.headers_mut().insert(key.clone(), value.clone());
                    }
                }
            }
        }
        Ok(Some(reply))
    }
}
