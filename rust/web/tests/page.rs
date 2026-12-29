//! Public page cache conformance and real cross-process exchange. Spec 058 FR-013–016.
#![cfg(feature = "page")]

use ever_zero_web::{
    Representation,
    application::{DocumentApplication, DocumentSource, LoadContext},
    page::{
        MemoryPageStore, PageAccess, PageAddress, PageEdge, PageError, PageStore, PublicPage,
        Publication,
    },
    plan::{Document, DocumentError},
    routes::{DocumentMatch, DocumentRoute, DocumentTable},
};
use http::{HeaderMap, Request, header};
use serde::Deserialize;
use std::{cell::Cell, collections::BTreeMap};

const TAG: &str = "ezp1-818a922c40529fa3a851362d8c77c6c48138747f7ca57a180dbf0cec058da34b";
const ADDRESS: PageAddress<'static> = PageAddress {
    application: "library",
    tenant: "blue",
    release: "r1",
    path: "/",
};

#[derive(Deserialize)]
struct Case {
    name: String,
    method: Option<String>,
    path: Option<String>,
    file: Option<String>,
    revision: Option<u64>,
    isolated: Option<bool>,
    media: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
}

struct Source {
    plan: Vec<u8>,
}

impl DocumentSource for Source {
    type Principal = ();
    fn load(
        &self,
        _: &DocumentMatch<'_>,
        context: LoadContext<'_, ()>,
    ) -> Result<Document, DocumentError> {
        assert!(matches!(context, LoadContext::Public));
        Document::from_json(&self.plan)
    }
}

fn app() -> DocumentApplication<Source> {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let routes: Vec<DocumentRoute> = serde_json::from_value(fixture["routes"].clone()).unwrap();
    DocumentApplication::new(
        DocumentTable::compile(routes).unwrap(),
        Source {
            plan: serde_json::to_vec(&fixture["plan"]).unwrap(),
        },
    )
}

#[derive(Default)]
struct Edge(Cell<usize>);
impl PageEdge for Edge {
    fn headers(&self, tag: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("cache-tag", tag.parse().unwrap());
        headers
    }
    fn purge(&self, tag: &str) -> Result<(), PageError> {
        assert_eq!(tag, TAG);
        let count = self.0.get();
        self.0.set(count + 1);
        if count == 0 {
            Err(PageError::Purge)
        } else {
            Ok(())
        }
    }
}

#[test]
fn admission_and_purge_retry() {
    let app = app();
    let store = MemoryPageStore::default();
    let edge = Edge::default();
    let page = PublicPage::open(&app, ADDRESS, &store, Some(&edge)).unwrap();
    assert_eq!(page.tag(), TAG);
    assert_eq!(page.refresh().unwrap(), Publication::PurgePending(1));
    page.retry_purge().unwrap();
    assert_eq!(edge.0.get(), 2);
    assert_eq!(store.read(TAG).unwrap().revision, 1);
    let files = app.export_static_files(&["/"]).unwrap();
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/pages-v1.json"
    ))
    .unwrap();
    for row in cases {
        let path = match &row.file {
            Some(ext) => format!(
                "/_ever/pages/{TAG}/{}/index.{ext}",
                row.revision.unwrap_or(1)
            ),
            None => row.path.unwrap_or_else(|| "/".to_owned()),
        };
        let mut req = Request::builder()
            .method(row.method.as_deref().unwrap_or("GET"))
            .uri(path);
        for (k, v) in row.headers {
            req = req.header(k, v);
        }
        let access = if row.isolated == Some(true) {
            PageAccess::Isolated
        } else {
            PageAccess::Public
        };
        let reply = page.serve(&req.body(()).unwrap(), access).unwrap();
        let Some(media) = row.media else {
            assert!(reply.is_none(), "{}", row.name);
            continue;
        };
        let reply = reply.unwrap_or_else(|| panic!("{}", row.name));
        assert_eq!(
            reply.headers()[header::CONTENT_TYPE],
            format!("{media}; charset=utf-8")
        );
        assert_eq!(
            reply.headers()[header::CACHE_CONTROL],
            if row.file.is_some() {
                "no-cache"
            } else {
                "private, no-store"
            }
        );
        assert_eq!(
            reply.headers().get("cache-tag").is_some(),
            row.file.is_some()
        );
        let index = match media.as_str() {
            "text/html" => "index.html",
            "application/json" => "index.json",
            _ => "index.md",
        };
        assert_eq!(
            reply.body(),
            if row.method.as_deref() == Some("HEAD") {
                ""
            } else {
                &files[index]
            }
        );
    }
}

#[test]
fn scoped_addresses_and_failed_publications() {
    for invalid in [
        PageAddress {
            tenant: "",
            ..ADDRESS
        },
        PageAddress {
            application: "a\nb",
            ..ADDRESS
        },
        PageAddress {
            path: "/con",
            ..ADDRESS
        },
    ] {
        assert_eq!(invalid.tag(), Err(PageError::Address));
    }
    let app = app();
    let store = MemoryPageStore::default();
    let page = PublicPage::open(&app, ADDRESS, &store, None).unwrap();
    assert_eq!(page.refresh().unwrap(), Publication::Committed(1));
    for path in ["/workspace/blue", "/broken", "/missing"] {
        let other = PublicPage::open(&app, PageAddress { path, ..ADDRESS }, &store, None).unwrap();
        assert_eq!(
            other.refresh(),
            Err(if path == "/broken" {
                PageError::Export
            } else {
                PageError::NotPublic
            })
        );
    }
    for addr in [
        PageAddress {
            application: "a",
            ..ADDRESS
        },
        PageAddress {
            tenant: "red",
            ..ADDRESS
        },
        PageAddress {
            release: "r2",
            ..ADDRESS
        },
    ] {
        assert_eq!(store.read(&addr.tag().unwrap()).unwrap().revision, 0);
    }
    let snapshot = store.read(TAG).unwrap();
    assert_eq!(page.withdraw().unwrap(), Publication::Committed(2));
    assert!(
        !store
            .commit(TAG, snapshot.revision, snapshot.content)
            .unwrap()
    );
    assert!(
        page.serve(
            &Request::get(page.file(1, Representation::Html))
                .body(())
                .unwrap(),
            PageAccess::Public
        )
        .unwrap()
        .is_none()
    );
}

#[cfg(feature = "sqlite")]
#[test]
#[ignore = "requires Node and the built TypeScript runtime"]
fn exchange_publications() {
    use ever_zero_web::page::SqlitePageStore;
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("pages.sqlite");
    let store = SqlitePageStore::open(&path).unwrap();
    let app = app();
    let page = PublicPage::open(&app, ADDRESS, &store, None).unwrap();
    let node = |mode: &str| {
        let result = std::process::Command::new("node")
            .args(["--import", "tsx"])
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/page-worker.mjs"
            ))
            .arg(&path)
            .arg(mode)
            .output()
            .unwrap();
        if mode == "interrupt" {
            assert_eq!(result.status.code(), Some(25));
        } else {
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
    };
    node("publish");
    for (media, body) in [
        (Representation::Html, "<b>東京</b>"),
        (Representation::Json, "\"東京\""),
        (Representation::Markdown, "# 東京"),
    ] {
        let req = Request::get("/")
            .header(header::ACCEPT, media.media_type())
            .body(())
            .unwrap();
        assert_eq!(
            page.serve(&req, PageAccess::Public)
                .unwrap()
                .unwrap()
                .body(),
            body
        );
    }
    assert_eq!(page.refresh().unwrap(), Publication::Committed(2));
    let before = store.read(TAG).unwrap();
    node("interrupt");
    assert_eq!(store.read(TAG).unwrap(), before);
    node("withdraw");
    assert!(!store.commit(TAG, before.revision, before.content).unwrap());
    assert_eq!(store.read(TAG).unwrap().revision, 3);
    assert!(store.read(TAG).unwrap().content.is_none());
}
